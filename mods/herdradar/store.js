// History store and single writer.
//
// Approach: compare-and-swap through Herdr's `writeTextFile(path, text, expected)`.
// Every change reads the file, then writes only if it still equals what was read,
// so two copies of the mod cannot both win a claim or overwrite each other's lines.
//
// The injected `io` object (nothing here imports `herdr` or `fs/promises`):
//   dir                          history folder path, as the mod passes it
//   readTextFile(path)           Herdr's readTextFile: string, or null if absent; rejects
//                                for a file over 1 MiB
//   writeTextFile(path, text, expected)
//                                Herdr's writeTextFile: writes only if the file still
//                                equals `expected` (null creates); rejects otherwise
//   readdir(path)                fs/promises readdir: names in a folder; rejects if the
//                                folder is missing (Herdr's error carries no `code`, so
//                                a missing folder is told by readTextFile below)
//   unlink(path)                 fs/promises unlink: deletes a file (prune only)
//   mkdir(path, {recursive})     fs/promises mkdir: creates a folder
//   inboxDir                     the provider inbox folder (docs/contract.md); only
//                                readTextFile and readdir are ever used under it
//
// `load` and `loadInbox` take `pace`: given a generator that pauses as it goes (slices.js),
// it runs it to its end, returning to the host between slices. The View passes one, so a
// large file is parsed in slices; without one a file is parsed at once.
// They also take `cache`, an object the caller keeps between loads (`{}` at first): what each
// file gave is kept under its signature (`sigOf`), and a file read again with the same
// signature is not parsed again; a load that found every file as before gives the very result
// of the load before. Every file is still read: Herdr has no way to ask a file's length. What
// is kept is what the files in reach gave: a file gone, or out of reach, is dropped.

import { parseLinesSteps, staleFiles, dayFiles, dayStart, partName, utcDate, DAY_MS } from "./history.js";
import { parseManifest, validProviderName, readEventsSteps, admitEventsSteps, MAX_PROVIDERS } from "./inbox.js";
import { finish, pauseAt, rest } from "./slices.js";

const atOnce = async (steps) => finish(steps);

// What tells one reading of a file from another without going through it: its length and its
// end (day files grow at their end). Taken before the file is parsed, so a file read again
// with the same signature is not parsed again. It does not see a change that keeps the length
// and the last SIG_TAIL characters.
const SIG_TAIL = 256;
const sigOf = (text) => `${text.length}:${text.slice(-SIG_TAIL)}`;

// Several lists as one, a chunk at a time.
function* joined(lists) {
  const out = [];
  for (const list of lists) {
    for (let i = 0; i < list.length; i++) {
      if (pauseAt(i)) yield;
      out.push(list[i]);
    }
    rest(list.length);
    yield;
  }
  return out;
}

export const CLAIM_STALE_MS = 90000;
export const CLAIM_REFRESH_MS = 30000;
// A day file part is never written past this many UTF-8 bytes: Herdr's readTextFile
// rejects a file over 1 MiB, so the next line goes to a new part instead.
export const PART_MAX_BYTES = 900000;

const APPEND_TRIES = 5;

const writerPath = (io) => `${io.dir}/writer.json`;
const partPath = (io, day, part) => `${io.dir}/${partName(day, part)}`;

function utf8Bytes(text) {
  let n = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

function readClaim(text) {
  try {
    const c = JSON.parse(text);
    return c && typeof c.id === "string" && Number.isFinite(c.ts) ? c : null;
  } catch {
    return null;
  }
}

// True when this copy holds the writer claim. Never throws.
export async function claim(io, id, nowMs) {
  const path = writerPath(io);
  try {
    await io.mkdir(io.dir, { recursive: true });
    const text = await io.readTextFile(path);
    if (text !== null) {
      const current = readClaim(text); // null (corrupt) counts as stale
      const fresh = current && nowMs - current.ts <= CLAIM_STALE_MS;
      if (fresh && current.id !== id) return false;
    }
    await io.writeTextFile(path, JSON.stringify({ id, ts: nowMs }), text);
    return true;
  } catch {
    return false; // lost the swap, or storage failed
  }
}

// Appends lines to the last part of their UTC day, retrying if a file changed under us.
// A day's lines are always one write: into the last part when they fit in what is left of
// it, else whole into a new part (compare-and-swap with null, so of two copies creating it
// one wins and the other tries again on what it finds). Appending never deletes or shortens
// a file. (One sample would need thousands of status lines to pass PART_MAX_BYTES alone.)
export async function append(io, lines) {
  const byDay = new Map();
  for (const line of lines) {
    const day = utcDate(line.ts);
    byDay.set(day, (byDay.get(day) ?? "") + JSON.stringify(line) + "\n");
  }
  if (byDay.size === 0) return;
  await io.mkdir(io.dir, { recursive: true });
  for (const [day, text] of byDay) {
    for (let failures = 0; ;) {
      try {
        const last = dayFiles(await io.readdir(io.dir)).filter((f) => f.day === day).at(-1)?.part ?? 1;
        const current = await io.readTextFile(partPath(io, day, last));
        if (current !== null && utf8Bytes(current) + utf8Bytes(text) <= PART_MAX_BYTES) {
          await io.writeTextFile(partPath(io, day, last), current + text, current);
        } else {
          await io.writeTextFile(partPath(io, day, current === null ? last : last + 1), text, null);
        }
        break;
      } catch (e) {
        if (++failures >= APPEND_TRIES) throw e;
      }
    }
  }
}

// Herdr's readTextFile gives null for a missing path and rejects for a folder, so null
// tells a missing folder apart from one that exists but cannot be listed.
const missing = async (io, dir) => (await io.readTextFile(dir).catch(() => "")) === null;

// Lines from the day files overlapping [fromMs, toMs]: by day, each day's parts in order.
export async function load(io, fromMs, toMs, pace = atOnce, cache = {}) {
  // What is kept is changed only after `cache.out`, the result made of it, is dropped: a load
  // cut short on the way leaves nothing that a later load could take for the whole.
  if (await missing(io, io.dir)) {
    cache.out = null;
    cache.files = null;
    return { lines: [], bad: 0 };
  }
  const firstDay = Math.floor(fromMs / DAY_MS) * DAY_MS;
  const files = cache.files ??= new Map();
  const read = new Set();
  for (const f of dayFiles(await io.readdir(io.dir))) {
    const day = dayStart(f.day);
    if (day < firstDay || day > toMs) continue;
    const text = await io.readTextFile(`${io.dir}/${f.name}`);
    if (text === null) continue;
    const sig = sigOf(text);
    read.add(f.name);
    if (files.get(f.name)?.sig === sig) continue;
    cache.out = null;
    files.set(f.name, { sig, ...(await pace(parseLinesSteps(text))) });
  }
  for (const name of [...files.keys()]) {
    if (read.has(name)) continue;
    cache.out = null;
    files.delete(name);
  }
  // Every file as the load before found it: its result, the same object.
  if (cache.out) return cache.out;
  // In the order read (a file read anew may be kept after one read later).
  const parts = [...read].map((name) => files.get(name));
  const out = { lines: await pace(joined(parts.map((p) => p.lines))), bad: parts.reduce((n, p) => n + p.bad, 0) };
  cache.out = out;
  return out;
}

// Deletes stale day files (every part of a stale day); returns how many.
export async function prune(io, todayUtc, historyDays) {
  if (await missing(io, io.dir)) return 0;
  const names = await io.readdir(io.dir);
  const stale = staleFiles(names, todayUtc, historyDays);
  for (const name of stale) await io.unlink(`${io.dir}/${name}`);
  return stale.length;
}

// ---- the provider inbox (read only: nothing here writes or creates under it) ----

// Herdr's readTextFile rejects a file over 1 MiB (measured in Herdr), so a file that
// cannot be read whole is skipped; so is one gone since it was listed (null).
async function readDayFile(io, path) {
  try {
    const text = await io.readTextFile(path);
    return typeof text === "string" ? text.replace(/^\uFEFF/, "") : null;
  } catch {
    return null;
  }
}

// The names of a provider's day files whose UTC day overlaps [fromMs, toMs], by day, each
// day's parts in order (a provider may split a day the way the history does).
function dayFilesIn(names, fromMs, toMs) {
  return dayFiles(names).filter((f) => dayStart(f.day) <= toMs && dayStart(f.day) + DAY_MS > fromMs).map((f) => f.name);
}

// One provider folder: {name, priority, roles, events, attention, files, lines, sig, next}
// or null when it is refused. A rejecting manifest or folder read refuses the provider; a day
// file that cannot be read whole is skipped and counted, and the provider's other files still load.
// Attention reaches back to `attentionFrom` only: a provider of attention alone is read from
// there; for one with other roles too, `attention` is its events from then on (`events` keeps
// them all, for activity and comms).
// `kept` is what the load before kept for this folder ({files, whole}, or undefined): a file
// with the signature it had then is not parsed again, and when the manifest and every file are
// as they were, and the time has not reached a line that was dated ahead (`next`), the
// provider is the same object. What is returned is whole: nothing kept is changed here.
async function loadProvider(io, folder, fromMs, toMs, attentionFrom, pace, kept) {
  const dir = `${io.inboxDir}/${folder}`;
  let parsed, names;
  try {
    parsed = parseManifest(await io.readTextFile(`${dir}/provider.json`));
    if (!parsed.ok || parsed.manifest.name !== folder) return null;
    names = await io.readdir(dir);
  } catch {
    return null;
  }
  const { roles, priority } = parsed.manifest;
  const attentionOnly = roles.length === 1 && roles[0] === "attention";
  const rolesKey = roles.join(" ");
  const files = new Map();
  const read = [];
  let skipped = 0;
  for (const name of dayFilesIn(names, attentionOnly ? attentionFrom : fromMs, toMs)) {
    const text = await readDayFile(io, `${dir}/${name}`);
    if (text === null) {
      skipped++;
      read.push([name]);
      continue;
    }
    const sig = sigOf(text);
    let file = kept?.files.get(name);
    if (file?.sig !== sig || file.roles !== rolesKey) file = { sig, roles: rolesKey, ...(await pace(readEventsSteps(text, roles))) };
    files.set(name, file);
    read.push([name, sig]);
  }
  const key = JSON.stringify([folder, priority, roles, read, attentionFrom]);
  const was = kept?.whole;
  if (was?.key === key && toMs >= was.at && (was.next === null || toMs < was.next)) return { files, whole: was };
  // Admitted together, in the order read, so an id repeated in another day file is still seen
  // as repeated.
  const parts = [...files.values()];
  const { events, bad, next } = await pace(admitEventsSteps(parts.map((f) => f.valid), toMs));
  const lines = parts.reduce((n, f) => n + f.bad, bad);
  const attention = attentionOnly ? events : events.filter((e) => e.ts >= attentionFrom);
  return {
    files,
    whole: { key, next, at: toMs, name: folder, priority, roles, events, attention, files: skipped, lines, sig: [key, events.length, attention.length, lines] },
  };
}

// The providers in the inbox with their events for the window, and what was skipped:
// validly named providers refused, day files skipped and bad lines. A missing inbox is empty (and quiet).
// Each provider is {name, priority, roles, events, attention}, its events parsed for the roles
// it declares (lines dated after toMs take no limit slot). `events` are every UTC day
// overlapping [fromMs, toMs], for activity and comms; `attention` the last two UTC days at most
// (the contract's reach), however wide the window: one array per provider and load.
// `sig` is the load's signature, a short text: the same for two loads that read the same files
// (each provider's manifest, and each day file's name, length and end, with how many events
// came of them), so a caller can tell an unchanged inbox without comparing the events.
// `next` is when the first line dated after toMs falls (null when there is none): until then
// the same files give the same providers, the same objects; from then on they are worked out
// again, though no file changed.
// What is kept changes one whole provider at a time, so a load cut short leaves it sound.
// Rejects only when an inbox that exists cannot be listed; a provider's content never makes it throw.
export async function loadInbox(io, fromMs, toMs, pace = atOnce, cache = {}) {
  const out = { providers: [], skipped: { providers: 0, files: 0, lines: 0 }, sig: "[]", next: null };
  const sigs = [];
  const kept = cache.providers ??= new Map();
  const read = new Set();
  if (await missing(io, io.inboxDir)) {
    kept.clear();
    return out;
  }
  const attentionFrom = Math.max(Math.floor(fromMs / DAY_MS), Math.floor(toMs / DAY_MS) - 1) * DAY_MS;
  const folders = await io.readdir(io.inboxDir);
  // An entry whose name no provider may have (a README, a hidden file) is not a provider:
  // it is ignored, not counted.
  for (const folder of folders.filter(validProviderName).sort()) {
    const loaded = out.providers.length < MAX_PROVIDERS ? await loadProvider(io, folder, fromMs, toMs, attentionFrom, pace, kept.get(folder)) : null;
    if (!loaded) {
      out.skipped.providers++;
      continue;
    }
    kept.set(folder, loaded);
    read.add(folder);
    const p = loaded.whole;
    if (p.next !== null && (out.next === null || p.next < out.next)) out.next = p.next;
    out.skipped.files += p.files;
    out.skipped.lines += p.lines;
    // The same provider as the load before found it is the same object.
    p.shown ??= { name: p.name, priority: p.priority, roles: p.roles, events: p.events, attention: p.attention };
    out.providers.push(p.shown);
    sigs.push(p.sig);
  }
  for (const folder of [...kept.keys()]) if (!read.has(folder)) kept.delete(folder);
  out.sig = JSON.stringify(sigs);
  return out;
}
