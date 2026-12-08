// History line format v1: one JSON object per line.
//   {v:1, t:"start", ts}
//   {v:1, t:"st", ts, k, space, tab, app, sub, from, to}
//   (`tab` holds the agent's label: pane name, else tab name, else program name; see model.js)
//   {v:1, t:"beat", ts}
// A re-statement is an "st" with from === to: written on the first observe of a new
// UTC day for every known agent, so one day file alone says what each agent is doing.
// It is not a change.
// Every pass over the lines is a generator that pauses as it goes (slices.js), named `...Steps`;
// the plain function beside it runs the pass at once.
// Pure module: imports only props.js and slices.js, no I/O.
import { STATUSES } from "./props.js";
import { PARSE_UNITS, finish, pauseAt, rest, worked } from "./slices.js";

export const BEAT_MS = 300000;

export const DAY_MS = 86400000;
// A UTC day as its number since the epoch, and as "YYYY-MM-DD".
const dayIndex = (ms) => Math.floor(ms / DAY_MS);
export const utcDate = (ms) => new Date(ms).toISOString().slice(0, 10);
const isRestatement = (l) => l.from !== null && l.from === l.to;
const KEYS = {
  start: ["v", "t", "ts"],
  beat: ["v", "t", "ts"],
  st: ["v", "t", "ts", "k", "space", "tab", "app", "sub", "from", "to"],
};

const stLine = (ts, it, from, to) => ({
  v: 1, t: "st", ts, k: it.key, space: it.spaceName, tab: it.tab, app: it.app, sub: it.sub, from, to,
});

const snapshot = (it) => ({
  status: it.status, key: it.key, spaceName: it.spaceName, tab: it.tab, app: it.app, sub: it.sub,
});

// state is opaque: { known: {key: item snapshot}, lastTs }. A sample more than two
// beats after the last line (the machine slept, or nothing could be written) starts
// afresh: a start line, so the time between is a gap and the waits after it unknown.
export function observe(state, items, nowMs) {
  if (state && nowMs - state.lastTs > 2 * BEAT_MS) state = null;
  const lines = [];
  const known = {};
  for (const it of items) known[it.key] = snapshot(it);

  if (!state) {
    lines.push({ v: 1, t: "start", ts: nowMs });
    for (const it of items) lines.push(stLine(nowMs, it, null, it.status));
    return { state: { known, lastTs: nowMs }, lines };
  }

  if (dayIndex(nowMs) > dayIndex(state.lastTs)) {
    for (const prev of Object.values(state.known)) lines.push(stLine(nowMs, prev, prev.status, prev.status));
  }
  for (const it of items) {
    const prev = state.known[it.key];
    if (!prev || prev.status !== it.status) lines.push(stLine(nowMs, it, prev ? prev.status : null, it.status));
  }
  for (const [key, prev] of Object.entries(state.known)) {
    if (!(key in known)) lines.push(stLine(nowMs, prev, prev.status, null));
  }
  if (lines.length === 0 && nowMs - state.lastTs >= BEAT_MS) {
    lines.push({ v: 1, t: "beat", ts: nowMs });
  }
  return { state: { known, lastTs: lines.length ? nowMs : state.lastTs }, lines };
}

// observe's state rebuilt from recorded lines, so a copy that becomes the writer goes on
// from what the files say: each key's last status (a start clears them all; a gone key
// is dropped) and the last line's ts. Null without lines.
export function* stateOfSteps(lines) {
  if (!lines.length) return null;
  let known = {};
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.t === "start") known = {};
    else if (l.t === "st" && l.to === null) delete known[l.k];
    else if (l.t === "st") known[l.k] = { status: l.to, key: l.k, spaceName: l.space, tab: l.tab, app: l.app, sub: l.sub };
    if (pauseAt(i)) yield;
  }
  rest(lines.length);
  yield;
  return { known, lastTs: lines.at(-1).ts };
}
export const stateOf = (lines) => finish(stateOfSteps(lines));

const isStatusOrNull = (x) => x === null || STATUSES.includes(x);
const isTextOrNull = (x) => x === null || typeof x === "string";

function validLine(o) {
  if (!o || typeof o !== "object" || Array.isArray(o) || o.v !== 1) return false;
  const keys = KEYS[o.t];
  if (!keys || !Number.isFinite(o.ts)) return false;
  const own = Object.keys(o);
  if (own.length !== keys.length || !keys.every((k) => k in o)) return false;
  if (o.t !== "st") return true;
  return typeof o.k === "string" && isTextOrNull(o.space) && isTextOrNull(o.tab) && isTextOrNull(o.app)
    && typeof o.sub === "boolean" && isStatusOrNull(o.from) && isStatusOrNull(o.to);
}

export function* parseLinesSteps(text) {
  const lines = [];
  let bad = 0;
  const raws = String(text ?? "").split("\n");
  for (let i = 0; i < raws.length; i++) {
    const raw = raws[i];
    if (pauseAt(i, PARSE_UNITS)) yield;
    if (raw.trim() === "") continue;
    let o;
    try { o = JSON.parse(raw); } catch { bad++; continue; }
    if (validLine(o)) lines.push(o); else bad++;
  }
  rest(raws.length, PARSE_UNITS);
  yield;
  return { lines, bad };
}
export const parseLines = (text) => finish(parseLinesSteps(text));

export const segments = (lines, fromMs, toMs, nowMs) => finish(segmentsSteps(lines, fromMs, toMs, nowMs));
export function* segmentsSteps(lines, fromMs, toMs, nowMs) {
  const out = new Map();
  const open = new Map(); // key -> {status, since}
  let lastTs = null;

  const push = (key, from, to, status) => {
    const a = Math.max(from, fromMs);
    const b = Math.min(to, toMs);
    if (b <= a) return;
    if (!out.has(key)) out.set(key, []);
    out.get(key).push({ from: a, to: b, status });
  };

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (pauseAt(i)) yield;
    if (l.t === "start") {
      if (lastTs !== null) {
        for (const [key, o] of open) {
          push(key, o.since, lastTs, o.status);
          push(key, lastTs, l.ts, "gap");
        }
      }
      open.clear();
    } else if (l.t === "st") {
      const o = open.get(l.k);
      if (isRestatement(l) && o?.status === l.to) {
        lastTs = l.ts;
        continue;
      }
      if (o) push(l.k, o.since, l.ts, o.status);
      if (l.to === null) open.delete(l.k);
      else open.set(l.k, { status: l.to, since: l.ts });
    }
    lastTs = l.ts;
  }
  rest(lines.length);
  yield;
  for (const [key, o] of open) push(key, o.since, nowMs, o.status);
  return out;
}

// Per agent, its last recorded status and when that status began: Map<key, {status, since}>.
// `since` is the ts of the newest real change into the status, null when the agent was first
// seen in it at a start; with only re-statements of the status loaded, the oldest of that run
// (a lower bound). A gone agent has no entry. One pass over the lines.
export const statusSince = (lines) => finish(statusSinceSteps(lines));
export function* statusSinceSteps(lines) {
  const out = new Map();
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (pauseAt(i)) yield;
    if (l.t !== "st") continue;
    if (l.to === null) out.delete(l.k);
    else if (!isRestatement(l)) out.set(l.k, { status: l.to, since: l.from === null ? null : l.ts });
    else if (out.get(l.k)?.status !== l.to) out.set(l.k, { status: l.to, since: l.ts });
  }
  rest(lines.length);
  yield;
  return out;
}

// A name someone gave: not empty and not the program's name (several agents share that).
const givenName = (tab, app) => typeof tab === "string" && tab !== "" && tab !== app;
// Whether a key whose last line is `l` had ended by `t`: a gone line at `t` itself counts; any
// other last line means the key was still there at its ts.
const endedBy = (l, t) => (l.to === null ? l.ts <= t : l.ts < t);

// The terminals a live agent was restarted from, read from the lines alone: Map<live key,
// recorded keys, oldest first>. A recorded key P precedes the live item L when P is gone (not
// live, its last st line a gone line or older than L's first line), its last line names the same
// space (`space` holds the space's name, so L's `spaceName`), the same label and the same program
// as L, that label is a name someone gave (not the program's), and P had ended by L's first line
// (when L has none yet, P's last line must be a gone line). L must be the only live item with
// that space, label and program. The chain goes back from L through such keys, each ending by the
// next one's first line; it stops at a key that overlaps another with the same name, the live one
// included (neither of the two is taken, nor anything older). Sub-agents are
// left out on both sides: they carry their parent's label, not one of their own. No time limit
// between P's end and L's start. One pass over the lines, then work per key.
// With `closed`, a gone key can head a chain too, by the same rule: per name, after the live
// item's chain (unchanged), the newest gone key not taken heads one, and so on down; the map then
// also holds each such head that took an earlier key (the timeline's closed rows).
// `open`: more keys still there though not among the items (terminals whose agent exited while the
// terminal stays open): like the items' keys, they are not gone, so they join no chain.
export const predecessors = (lines, items, options) => finish(predecessorsSteps(lines, items, options));
export function* predecessorsSteps(lines, items, { closed = false, open = [] } = {}) {
  const first = new Map(), last = new Map();
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (pauseAt(i)) yield;
    if (l.t !== "st") continue;
    if (!first.has(l.k)) first.set(l.k, l.ts);
    last.set(l.k, l);
  }
  rest(lines.length);
  worked(last.size);
  yield;
  const idOf = (space, tab, app) => JSON.stringify([space, tab, app]);
  const liveKeys = new Set([...items.map((it) => it.key), ...open]);
  // Per name, the one live item with it, or null when more than one has it.
  const live = new Map();
  for (const it of items) {
    if (it.sub || !givenName(it.tab, it.app)) continue;
    const id = idOf(it.spaceName, it.tab, it.app);
    live.set(id, live.has(id) ? null : it);
  }
  const gone = new Map();
  for (const [key, l] of last) {
    if (liveKeys.has(key) || l.sub || !givenName(l.tab, l.app)) continue;
    const id = idOf(l.space, l.tab, l.app);
    if (!closed && !live.get(id)) continue;
    if (!gone.has(id)) gone.set(id, []);
    gone.get(id).push({ key, first: first.get(key), last: l });
  }
  const out = new Map();
  for (const [id, keys] of gone) {
    const it = live.get(id);
    keys.sort((a, b) => a.first - b.first || a.last.ts - b.last.ts);
    // ends[i]: the latest last line among keys[0..i-1] (at a tie, the one still there at its ts).
    const ends = [null];
    for (const p of keys) {
      const e = ends.at(-1);
      ends.push(!e || p.last.ts > e.ts || (p.last.ts === e.ts && p.last.to !== null) ? p.last : e);
    }
    // The head of the chain being built (none: the next key heads one) and the keys it took.
    let head = it ? it.key : null;
    let chain = [];
    // With no line for L there is nothing to be older than: only a gone line says P ended.
    let next = it ? first.get(it.key) ?? null : null;
    for (let i = keys.length - 1; i >= 0; i--) {
      const p = keys[i];
      const joins = head !== null && (next === null ? p.last.to === null : endedBy(p.last, next))
        && !(ends[i] && !endedBy(ends[i], p.first));
      if (!joins) {
        if (!closed) break;
        if (chain.length) out.set(head, chain);
        head = p.key;
        chain = [];
      } else chain.unshift(p.key);
      next = p.first;
    }
    if (chain.length) out.set(head, chain);
  }
  return out;
}

export const recent = (lines, key, n) => finish(recentSteps(lines, key, n));
export function* recentSteps(lines, key, n) {
  if (n <= 0) return [];
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (pauseAt(i)) yield;
    if (l.t === "st" && l.k === key && !isRestatement(l)) out.push({ ts: l.ts, from: l.from, to: l.to });
  }
  rest(lines.length);
  yield;
  return out.slice(-n);
}

// A UTC day's lines are kept in one or more parts: `YYYY-MM-DD.jsonl` is part 1, then
// `YYYY-MM-DD.2.jsonl`, `YYYY-MM-DD.3.jsonl`, ... (store.js starts the next part when one is full).
const DAY_PART = /^(\d{4}-\d{2}-\d{2})(?:\.([1-9]\d*))?\.jsonl$/;
export const partName = (day, part) => `${day}${part === 1 ? "" : `.${part}`}.jsonl`;
export const dayStart = (day) => Date.parse(`${day}T00:00:00Z`);

// The day files and parts among `names`, as {name, day, part}: by day, then part in
// numeric order. Every other name is left out.
export function dayFiles(names) {
  const out = [];
  for (const name of names) {
    const m = DAY_PART.exec(name);
    const part = m?.[2] === undefined ? 1 : Number(m[2]);
    if (m && (m[2] === undefined || (part >= 2 && Number.isSafeInteger(part))) && Number.isFinite(dayStart(m[1]))) {
      out.push({ name, day: m[1], part });
    }
  }
  return out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.part - b.part));
}

// Day files (every part) at least `historyDays` days old. With 0 (nothing is written) or
// "forever", none: nothing is ever deleted then.
export function staleFiles(names, todayUtc, historyDays) {
  if (!Number.isInteger(historyDays) || historyDays < 1) return [];
  const today = dayStart(todayUtc);
  return dayFiles(names).filter((f) => (today - dayStart(f.day)) / DAY_MS >= historyDays).map((f) => f.name);
}

// ---- after you were away ----

// A stretch this long in which this copy saw no sample with Herdr in front is an away: the
// recorder's own absence, two beats.
export const AWAY_MS = 2 * BEAT_MS;
// A stretch this long with Herdr in front but no sign of the person is a quiet one: weaker than
// an away, for the person may have been there all along (typing in a terminal, reading).
export const QUIET_MS = 30 * 60000;
// How long after the return an away's line stays.
export const AWAY_SHOWN_MS = 15 * 60000;

// Each agent's status at `t` (Map<key, status>), replayed from the lines up to it, with no
// sub-agent; the label each key last had up to it goes into `labels`.
function* statusAt(lines, t, labels) {
  let out = new Map();
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (pauseAt(i)) yield;
    if (l.ts > t) break;
    if (l.t === "start") out = new Map();
    if (l.t !== "st" || l.sub) continue;
    labels.set(l.k, { tab: l.tab, spaceName: l.space });
    if (l.to === null) out.delete(l.k);
    else out.set(l.k, l.to);
  }
  return out;
}

// What changed for the agents between `left` and `back`, comparing each agent's status at the
// two times; a status that ended where it began is no change. Returns {blocked, done, working,
// idle, appeared, gone, restarted} (arrays of keys, each by its last change up to `back`,
// oldest first) and `labels` (Map<key, {tab, spaceName}>: each key's last recorded label).
// Each agent is counted once. A restart (born in the stretch, its earlier terminal, by
// `predecessors`, there at `left` or ended after it) counts as blocked or done when it is so at
// back (it needs you), else as restarted, never as gone and new; then appeared or gone, then
// its status at back. When `left` is before the first line, the earliest loaded state stands for it.
// Sub-agents are left out. Lines after `back` are not read. `chains`: `predecessors(lines,
// items)`, or the same with `closed` (only live items' chains are read).
export const awayChanges = (lines, items, left, back, chains) => finish(awayChangesSteps(lines, items, left, back, chains));
export function* awayChangesSteps(lines, items, left, back, chains) {
  chains ??= yield* predecessorsSteps(lines, items);
  const labels = new Map();
  const from = lines.length && lines[0].ts > left ? lines[0].ts : left;
  const before = yield* statusAt(lines, from, new Map());
  const after = yield* statusAt(lines, back, labels);
  const changed = new Map(), lastTs = new Map();
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (pauseAt(i)) yield;
    if (l.ts > back) break;
    if (l.t !== "st" || l.sub) continue;
    lastTs.set(l.k, l.ts);
    if (!isRestatement(l)) changed.set(l.k, l.ts);
  }
  const out = { blocked: [], done: [], working: [], idle: [], appeared: [], gone: [], restarted: [], labels };
  const liveKeys = new Set(items.map((it) => it.key));
  const taken = new Set();
  for (const [key, status] of after) {
    if (before.has(key)) {
      if (before.get(key) !== status) out[status].push(key);
      continue;
    }
    const chain = (liveKeys.has(key) && chains.get(key)) || [];
    const p = chain.at(-1);
    if (p !== undefined && (before.has(p) || (lastTs.get(p) ?? -Infinity) > from)) {
      // One that needs you counts by its status; the others as restarted.
      out[status === "blocked" || status === "done" ? status : "restarted"].push(key);
      for (const k of chain) taken.add(k);
    } else out.appeared.push(key);
  }
  for (const key of before.keys()) if (!after.has(key) && !taken.has(key)) out.gone.push(key);
  const when = (k) => changed.get(k) ?? lastTs.get(k) ?? 0;
  for (const name of ["blocked", "done", "working", "idle", "appeared", "gone", "restarted"]) {
    out[name].sort((a, b) => when(a) - when(b) || (a < b ? -1 : a > b ? 1 : 0));
  }
  return out;
}

// One sample's step. state: {seen, sign} or null at first: `seen` the last sample with Herdr in
// front, `sign` the last sign of the person (a move of Herdr's focus, or the pointer on herdradar)
// with Herdr in front. active: true, false or null (unknown: then only a gap between samples
// makes an away). sign: the time of the newest sign since the last sample, or null.
// - Not in front (active false): nothing moves and a sign is ignored.
// - An away: AWAY_MS or more since `seen`. It ends at this sample, which is also a sign. It runs
//   from `seen`, or from the last sign when Herdr had been in front and quiet QUIET_MS or more
//   before it (then it is one stretch, an away).
// - A quiet stretch: a sign QUIET_MS or more after the last one, with no away between. It runs
//   from the last sign to this one and is marked `quiet`.
// The first sample, and one after the clock went back (a kept time in the future), make no
// stretch and count as a sign. A strip {left, back} (with `quiet: true` for a quiet one) lasts
// AWAY_SHOWN_MS after back, or longer while `hold` is true (the timeline shows it); a newer
// stretch replaces it. Returns {state, strip, found}, found true when this sample ended a stretch.
export function awayStep(state, strip, active, sign, now, hold = false) {
  const kept = strip && strip.back <= now && (hold || now - strip.back < AWAY_SHOWN_MS) ? strip : null;
  const seen = state?.seen ?? null, last = state?.sign ?? null;
  if (active === false) return { state: { seen, sign: last }, strip: kept, found: false };
  const known = (t) => Number.isFinite(t) && t <= now;
  if (!known(seen) || !known(last)) return { state: { seen: now, sign: now }, strip: kept, found: false };
  if (now - seen >= AWAY_MS) {
    const left = last <= seen && seen - last >= QUIET_MS ? last : seen;
    return { state: { seen: now, sign: now }, strip: { left, back: now }, found: true };
  }
  const at = Number.isFinite(sign) ? Math.min(sign, now) : null;
  if (at !== null && at - last >= QUIET_MS) {
    return { state: { seen: now, sign: at }, strip: { left: last, back: at, quiet: true }, found: true };
  }
  return { state: { seen: now, sign: at !== null && at > last ? at : last }, strip: kept, found: false };
}

// A kept strip read back: {left, back} (an away) or {left, back, quiet: true} when whole, at
// least AWAY_MS long (QUIET_MS for a quiet one) and back under AWAY_SHOWN_MS before now;
// anything else is null.
export function readAway(text, now) {
  let o;
  try {
    o = JSON.parse(text);
  } catch {
    return null;
  }
  if (!o || typeof o !== "object" || !Number.isFinite(o.left) || !Number.isFinite(o.back)) return null;
  if (o.quiet !== undefined && o.quiet !== true) return null;
  const quiet = o.quiet === true;
  if (o.back - o.left < (quiet ? QUIET_MS : AWAY_MS) || o.back > now || now - o.back >= AWAY_SHOWN_MS) return null;
  return quiet ? { left: o.left, back: o.back, quiet } : { left: o.left, back: o.back };
}
