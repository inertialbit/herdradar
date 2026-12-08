import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fakeIo, HISTORY_DIR, READ_LIMIT } from "./harness/herdr.js";
import { claim, append, load, prune, loadInbox, CLAIM_STALE_MS, CLAIM_REFRESH_MS, PART_MAX_BYTES } from "../mods/herdradar/store.js";
import { currentState, attentionProviders } from "../mods/herdradar/inbox.js";
import { workSpans } from "../mods/herdradar/tracks.js";
import { meter, PARSE_UNITS, ADMIT_UNITS } from "../mods/herdradar/slices.js";

const DAY = 86400000;
const t0 = Date.UTC(2026, 5, 10, 12, 0, 0);
const beat = (ts) => ({ v: 1, t: "beat", ts });

// Every test checks that nothing was deleted, unless it says it prunes: append never deletes.
function withIo(fn, { prunes = false } = {}) {
  return async () => {
    const io = fakeIo();
    const unlink = io.unlink;
    io.unlinked = [];
    io.unlink = (p) => {
      io.unlinked.push(p);
      return unlink(p);
    };
    try {
      await fn(io);
      if (!prunes) assert.deepEqual(io.unlinked, [], "nothing deleted");
    } finally {
      io.cleanup();
    }
  };
}

test("constants", () => {
  assert.equal(CLAIM_STALE_MS, 90000);
  assert.equal(CLAIM_REFRESH_MS, 30000);
});

test("two ids claiming at once: exactly one wins", withIo(async (io) => {
  const results = await Promise.all([claim(io, "a", t0), claim(io, "b", t0)]);
  assert.equal(results.filter(Boolean).length, 1);
}));

test("the holder keeps and refreshes its claim", withIo(async (io) => {
  assert.equal(await claim(io, "a", t0), true);
  assert.equal(await claim(io, "a", t0 + CLAIM_REFRESH_MS), true);
  assert.equal(await claim(io, "b", t0 + CLAIM_REFRESH_MS), false);
}));

test("the loser wins once the holder stops refreshing", withIo(async (io) => {
  assert.equal(await claim(io, "a", t0), true);
  assert.equal(await claim(io, "b", t0 + CLAIM_STALE_MS), false);
  assert.equal(await claim(io, "b", t0 + CLAIM_STALE_MS + 1), true);
  assert.equal(await claim(io, "a", t0 + CLAIM_STALE_MS + 2), false);
}));

test("a corrupt writer.json counts as stale", withIo(async (io) => {
  await io.mkdir(HISTORY_DIR, { recursive: true });
  await io.writeTextFile(`${HISTORY_DIR}/writer.json`, "{not json", null);
  assert.equal(await claim(io, "a", t0), true);
}));

test("a storage failure makes claim return false", withIo(async (io) => {
  io.readTextFile = async () => {
    throw new Error("disk gone");
  };
  assert.equal(await claim(io, "a", t0), false);
}));

test("losing the swap returns false, never throws", withIo(async (io) => {
  await claim(io, "a", t0);
  const write = io.writeTextFile;
  io.writeTextFile = async () => {
    throw new Error("stale snapshot");
  };
  assert.equal(await claim(io, "a", t0 + 1), false);
  io.writeTextFile = write;
}));

test("append then load round-trips across a UTC midnight", withIo(async (io) => {
  const before = Date.UTC(2026, 5, 10, 23, 59, 59);
  const after = Date.UTC(2026, 5, 11, 0, 0, 1);
  const lines = [beat(before), beat(after)];
  await append(io, lines);
  await append(io, [beat(after + 1)]);
  assert.deepEqual((await io.readdir(HISTORY_DIR)).sort(), ["2026-06-10.jsonl", "2026-06-11.jsonl"]);
  const got = await load(io, before - 1000, after + 1000);
  assert.deepEqual(got, { lines: [...lines, beat(after + 1)], bad: 0 });
  const narrow = await load(io, after, after + 5);
  assert.deepEqual(narrow.lines.map((l) => l.ts), [after, after + 1]);
}));

test("append retries when the file changes between read and write", withIo(async (io) => {
  await append(io, [beat(t0)]);
  const write = io.writeTextFile;
  let raced = false;
  io.writeTextFile = async (p, text, expected) => {
    if (!raced) {
      raced = true;
      await write(p, expected + JSON.stringify(beat(t0 + 1)) + "\n", expected);
    }
    return write(p, text, expected);
  };
  await append(io, [beat(t0 + 2)]);
  const got = await load(io, t0, t0);
  assert.deepEqual(got.lines.map((l) => l.ts), [t0, t0 + 1, t0 + 2]);
}));

test("append rejects after bounded retries", withIo(async (io) => {
  let tries = 0;
  io.writeTextFile = async () => {
    tries++;
    throw new Error("stale snapshot");
  };
  await assert.rejects(append(io, [beat(t0)]), /stale/);
  assert.ok(tries > 1 && tries <= 10);
}));

test("a torn line loads the rest with bad: 1", withIo(async (io) => {
  await io.mkdir(HISTORY_DIR, { recursive: true });
  const text = JSON.stringify(beat(t0)) + "\n" + '{"v": 1, "t": "be' + "\n" + JSON.stringify(beat(t0 + 1)) + "\n";
  await io.writeTextFile(`${HISTORY_DIR}/2026-06-10.jsonl`, text, null);
  const got = await load(io, t0, t0 + 2);
  assert.equal(got.bad, 1);
  assert.deepEqual(got.lines.map((l) => l.ts), [t0, t0 + 1]);
}));

test("load tolerates a missing folder and missing files", withIo(async (io) => {
  assert.deepEqual(await load(io, t0, t0 + 3 * DAY), { lines: [], bad: 0 });
}));

test("prune removes only stale day files, never writer.json", withIo(async (io) => {
  await claim(io, "a", t0);
  const today = "2026-06-10";
  const old = t0 - 31 * DAY;
  const recent = t0 - 29 * DAY;
  await append(io, [beat(old), beat(recent), beat(t0)]);
  assert.equal(await prune(io, today, 30), 1);
  assert.deepEqual((await io.readdir(HISTORY_DIR)).sort(), ["2026-05-12.jsonl", "2026-06-10.jsonl", "writer.json"]);
}, { prunes: true }));

// ---- day files in parts ----

const lineOf = (l) => JSON.stringify(l) + "\n";
const partFile = (io, name) => path.join(io.root, HISTORY_DIR, name);
const linesIn = (io, name) => fs.readFileSync(partFile(io, name), "utf8").trim().split("\n").map((l) => JSON.parse(l));

// Writes a part straight to disk: beat lines at `ts` until another line of their size would
// pass the limit, less `room` lines.
function nearlyFull(io, name, ts, room = 0) {
  const one = lineOf(beat(ts));
  const n = Math.floor(PART_MAX_BYTES / one.length) - room;
  fs.mkdirSync(path.join(io.root, HISTORY_DIR), { recursive: true });
  fs.writeFileSync(partFile(io, name), one.repeat(n));
  return n;
}
const dayNames = async (io) => (await io.readdir(HISTORY_DIR)).filter((n) => n.endsWith(".jsonl")).sort();

test("a part holds at most 900000 bytes, under the 1 MiB Herdr will read", () => {
  assert.equal(PART_MAX_BYTES, 900000);
  assert.ok(PART_MAX_BYTES < READ_LIMIT);
});

test("appending past the limit starts part 2, and a later append goes to part 2", withIo(async (io) => {
  const n = nearlyFull(io, "2026-06-10.jsonl", t0);
  const before = fs.readFileSync(partFile(io, "2026-06-10.jsonl"), "utf8");
  await append(io, [beat(t0 + 1)]);
  assert.deepEqual(await dayNames(io), ["2026-06-10.2.jsonl", "2026-06-10.jsonl"]);
  assert.equal(fs.readFileSync(partFile(io, "2026-06-10.jsonl"), "utf8"), before, "part 1 untouched");
  await append(io, [beat(t0 + 2)]);
  assert.deepEqual(linesIn(io, "2026-06-10.2.jsonl"), [beat(t0 + 1), beat(t0 + 2)]);
  assert.equal(linesIn(io, "2026-06-10.jsonl").length, n);
}));

test("a batch that does not fit in what is left of a part goes whole to the next part, in one write", withIo(async (io) => {
  nearlyFull(io, "2026-06-10.jsonl", t0, 2);
  const before = fs.readFileSync(partFile(io, "2026-06-10.jsonl"), "utf8");
  const batch = [beat(t0 + 1), beat(t0 + 2), beat(t0 + 3)];
  const write = io.writeTextFile;
  let writes = 0;
  io.writeTextFile = (p, text, expected) => (writes++, write(p, text, expected));
  await append(io, batch);
  assert.equal(writes, 1);
  assert.equal(fs.readFileSync(partFile(io, "2026-06-10.jsonl"), "utf8"), before, "part 1 untouched, though two lines would fit");
  assert.deepEqual(linesIn(io, "2026-06-10.2.jsonl"), batch);
}));

test("a batch larger than a part on its own goes whole into one new part, in one write, and nothing is shortened", withIo(async (io) => {
  await append(io, [beat(t0 - 2), beat(t0 - 1)]);
  const before = fs.readFileSync(partFile(io, "2026-06-10.jsonl"), "utf8");
  const batch = Array.from({ length: Math.ceil((1.2 * PART_MAX_BYTES) / lineOf(beat(t0)).length) }, (_, i) => beat(t0 + i));
  const write = io.writeTextFile;
  let writes = 0;
  io.writeTextFile = (p, text, expected) => (writes++, write(p, text, expected));
  await append(io, batch);
  assert.equal(writes, 1);
  assert.deepEqual(await dayNames(io), ["2026-06-10.2.jsonl", "2026-06-10.jsonl"]);
  assert.equal(fs.readFileSync(partFile(io, "2026-06-10.jsonl"), "utf8"), before, "part 1 untouched");
  assert.deepEqual(linesIn(io, "2026-06-10.2.jsonl"), batch);
  assert.ok(fs.statSync(partFile(io, "2026-06-10.2.jsonl")).size > PART_MAX_BYTES, "the batch is not split");
}));

// Makes every write to a path ending in `suffix` reject, until `heal()` is called.
function failing(io, suffix) {
  const write = io.writeTextFile;
  let broken = true;
  io.writeTextFile = (p, text, expected) => (broken && p.endsWith(suffix) ? Promise.reject(new Error("disk full")) : write(p, text, expected));
  return () => (broken = false);
}

test("when the next part cannot be created, append rejects with none of the batch on disk; a retry writes it once", withIo(async (io) => {
  const n = nearlyFull(io, "2026-06-10.jsonl", t0, 2);
  const before = fs.readFileSync(partFile(io, "2026-06-10.jsonl"), "utf8");
  const heal = failing(io, ".2.jsonl");
  const batch = [beat(t0 + 1), beat(t0 + 2), beat(t0 + 3)];
  await assert.rejects(append(io, batch), /disk full/);
  assert.deepEqual(await dayNames(io), ["2026-06-10.jsonl"]);
  assert.equal(fs.readFileSync(partFile(io, "2026-06-10.jsonl"), "utf8"), before);
  heal();
  await append(io, batch);
  const got = await load(io, t0, t0 + 1000);
  assert.equal(got.lines.length, n + 3);
  assert.deepEqual(got.lines.slice(n), batch);
}));

test("a part is measured in UTF-8 bytes, not characters", withIo(async (io) => {
  // Each line is about half as long in characters as in bytes.
  const wide = (ts) => ({ v: 1, t: "st", ts, k: "t1", space: "é".repeat(400), tab: "x", app: null, sub: false, from: null, to: "idle" });
  const line = lineOf(wide(t0));
  const bytes = Buffer.byteLength(line);
  assert.ok(bytes > 1.5 * line.length);
  const fit = Math.floor(PART_MAX_BYTES / bytes);
  await append(io, Array.from({ length: fit }, (_, i) => wide(t0 + i)));
  // Counted in characters, part 1 would have room for about as many lines again.
  await append(io, [wide(t0 + fit)]);
  assert.deepEqual(await dayNames(io), ["2026-06-10.2.jsonl", "2026-06-10.jsonl"]);
  assert.equal(linesIn(io, "2026-06-10.jsonl").length, fit);
  assert.ok(fs.statSync(partFile(io, "2026-06-10.jsonl")).size <= PART_MAX_BYTES);
}));

test("load reads each day's parts in numeric order, across a UTC midnight", withIo(async (io) => {
  const late = Date.UTC(2026, 5, 10, 23, 59), early = Date.UTC(2026, 5, 11, 0, 1);
  fs.mkdirSync(path.join(io.root, HISTORY_DIR), { recursive: true });
  const put = (name, ...ts) => fs.writeFileSync(partFile(io, name), ts.map((x) => lineOf(beat(x))).join(""));
  put("2026-06-10.jsonl", late, late + 1);
  put("2026-06-10.2.jsonl", late + 2);
  put("2026-06-10.10.jsonl", late + 10);
  put("2026-06-10.3.jsonl", late + 3);
  put("2026-06-11.jsonl", early);
  put("2026-06-11.2.jsonl", early + 1);
  const got = await load(io, late - DAY, early + 1000);
  assert.deepEqual(got.lines.map((l) => l.ts), [late, late + 1, late + 2, late + 3, late + 10, early, early + 1]);
  assert.equal(got.bad, 0);
}));

test("a part that cannot be read fails the load", withIo(async (io) => {
  nearlyFull(io, "2026-06-10.jsonl", t0);
  await append(io, [beat(t0 + 1)]);
  const read = io.readTextFile;
  io.readTextFile = async (p) => (p.endsWith(".2.jsonl") ? Promise.reject(new Error("too large")) : read(p));
  await assert.rejects(load(io, t0, t0 + 1000));
}));

test("two writers racing to start part 2 lose no line and duplicate none", withIo(async (io) => {
  const n = nearlyFull(io, "2026-06-10.jsonl", t0);
  const write = io.writeTextFile;
  let lost = 0;
  io.writeTextFile = (p, text, expected) => write(p, text, expected).catch((e) => {
    lost++;
    throw e;
  });
  await Promise.all([append(io, [beat(t0 + 1)]), append(io, [beat(t0 + 2)])]);
  assert.ok(lost >= 1, "the two creates raced");
  assert.deepEqual(await dayNames(io), ["2026-06-10.2.jsonl", "2026-06-10.jsonl"]);
  assert.deepEqual(linesIn(io, "2026-06-10.2.jsonl").map((l) => l.ts).sort(), [t0 + 1, t0 + 2]);
  assert.equal(linesIn(io, "2026-06-10.jsonl").length, n);
}));

test("pruning a 40-day-old day removes all its parts and nothing else", withIo(async (io) => {
  await claim(io, "a", t0);
  const old = "2026-05-01", recent = "2026-06-09";
  fs.mkdirSync(path.join(io.root, HISTORY_DIR), { recursive: true });
  const names = [`${old}.jsonl`, `${old}.2.jsonl`, `${old}.3.jsonl`, `${recent}.jsonl`, `${recent}.2.jsonl`, "2026-06-10.jsonl", `${old}.notes`];
  for (const name of names) fs.writeFileSync(partFile(io, name), "");
  assert.equal(await prune(io, "2026-06-10", 30), 3);
  assert.deepEqual((await io.readdir(HISTORY_DIR)).sort(), [`${old}.notes`, `${recent}.2.jsonl`, `${recent}.jsonl`, "2026-06-10.jsonl", "writer.json"].sort());
}, { prunes: true }));

test("prune with 0 or \"forever\" deletes nothing", withIo(async (io) => {
  await append(io, [beat(t0 - 400 * DAY), beat(t0)]);
  const before = await io.readdir(HISTORY_DIR);
  assert.equal(await prune(io, "2026-06-10", 0), 0);
  assert.equal(await prune(io, "2026-06-10", "forever"), 0);
  assert.deepEqual(await io.readdir(HISTORY_DIR), before);
}));

test("prune tolerates a missing folder", withIo(async (io) => {
  assert.equal(await prune(io, "2026-06-10", 30), 0);
}));

test("every path the io saw is inside the history folder", withIo(async (io) => {
  await claim(io, "a", t0);
  nearlyFull(io, "2026-06-10.jsonl", t0);
  await append(io, [beat(t0 - 40 * DAY), beat(t0)]);
  assert.ok(fs.existsSync(partFile(io, "2026-06-10.2.jsonl")));
  await load(io, t0 - DAY, t0);
  await prune(io, "2026-06-10", 30);
  assert.ok(io.seen.length > 0);
  for (const p of io.seen) assert.ok(p === HISTORY_DIR || p.startsWith(`${HISTORY_DIR}/`), p);
}, { prunes: true }));

// ---- the provider inbox ----

const INBOX = "mods/herdradar/.inbox";
const MIN = 60000;
const NONE = { providers: 0, files: 0, lines: 0 };
const dayStart = Date.UTC(2026, 5, 9); // the window: from the start of 2026-06-09 to t0
const state = (ts, agent, to, over = {}) => ({ v: 1, id: `s${ts}-${agent}`, ts, kind: "state", agent, to, ...over });
const jsonl = (...events) => events.map((e) => JSON.stringify(e)).join("\n") + "\n";
const manifestOf = (name, over = {}) => JSON.stringify({ version: 1, name, roles: ["attention"], priority: 50, ...over });

function inboxIo() {
  const io = fakeIo();
  io.inboxDir = INBOX;
  io.writes = [];
  for (const name of ["writeTextFile", "unlink", "mkdir"]) {
    const real = io[name];
    io[name] = async (p, ...rest) => {
      io.writes.push([name, p]);
      return real(p, ...rest);
    };
  }
  return io;
}

// Lays out files under the inbox directly on disk (not through the io, so its log stays clean).
function put(io, files) {
  for (const [rel, text] of Object.entries(files)) {
    const abs = path.join(io.root, INBOX, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  }
}

function withInbox(fn) {
  return async () => {
    const io = inboxIo();
    try {
      await fn(io);
    } finally {
      io.cleanup();
    }
  };
}

test("a provider's day files across a UTC midnight load in order", withInbox(async (io) => {
  const late = Date.UTC(2026, 5, 9, 23, 58), early = Date.UTC(2026, 5, 10, 0, 2);
  put(io, {
    "tracker/provider.json": manifestOf("tracker", { priority: 7 }),
    "tracker/2026-06-09.jsonl": jsonl(state(late, "t1", "working")),
    "tracker/2026-06-10.jsonl": jsonl(state(early, "t1", "blocked", { importance: 0.5 })),
  });
  const got = await loadInbox(io, dayStart, t0);
  assert.deepEqual(got.skipped, NONE);
  assert.equal(got.providers.length, 1);
  const [p] = got.providers;
  assert.equal(p.name, "tracker");
  assert.equal(p.priority, 7);
  assert.deepEqual(p.events.map((e) => [e.ts, e.to]), [[late, "working"], [early, "blocked"]]);
}));

test("a provider's day in two parts loads both, in order, parsed as one", withInbox(async (io) => {
  const a = state(Date.UTC(2026, 5, 10, 9), "t1", "working"), b = state(Date.UTC(2026, 5, 10, 10), "t1", "blocked");
  put(io, {
    "tracker/provider.json": manifestOf("tracker"),
    "tracker/2026-06-10.2.jsonl": jsonl(b, a),
    "tracker/2026-06-10.jsonl": jsonl(a),
    "tracker/2026-06-10.1.jsonl": jsonl(state(Date.UTC(2026, 5, 10, 11), "t1", "idle")),
  });
  const got = await loadInbox(io, dayStart, t0);
  // `a` again in part 2 is a repeated id, not a bad line: the parts were joined before parsing.
  assert.deepEqual(got.providers[0].events.map((e) => e.to), ["working", "blocked"]);
  assert.deepEqual(got.skipped, NONE);
  assert.ok(!io.seen.some((p) => p.endsWith(".1.jsonl")), "a name that is no part is never read");
  for (const p of io.seen) assert.ok(p === INBOX || p.startsWith(`${INBOX}/`), p);
}));

test("day files outside the window are not read", withInbox(async (io) => {
  put(io, {
    "tracker/provider.json": manifestOf("tracker"),
    "tracker/2026-06-01.jsonl": jsonl(state(Date.UTC(2026, 5, 1, 9), "t1", "done")),
    "tracker/2026-06-10.jsonl": jsonl(state(t0 - MIN, "t1", "working")),
    "tracker/notes.txt": "not a day file",
  });
  const got = await loadInbox(io, dayStart, t0);
  assert.deepEqual(got.providers[0].events.map((e) => e.to), ["working"]);
  assert.deepEqual(got.skipped, NONE);
  assert.ok(!io.seen.some((p) => p.endsWith("2026-06-01.jsonl") || p.endsWith("notes.txt")));
}));

test("a mismatched name and a torn or missing manifest are counted; a bad folder name is ignored", withInbox(async (io) => {
  const day = jsonl(state(t0 - MIN, "t1", "blocked"));
  put(io, {
    "Bad_Name/provider.json": manifestOf("tracker"),
    "Bad_Name/2026-06-10.jsonl": day,
    "other/provider.json": manifestOf("tracker"),
    "other/2026-06-10.jsonl": day,
    "comms-only/provider.json": manifestOf("comms-only", { roles: ["comms"] }),
    "comms-only/2026-06-10.jsonl": day,
    "torn/provider.json": '{"version":1,"name":"to',
    "torn/2026-06-10.jsonl": day,
    "no-manifest/2026-06-10.jsonl": day,
    "tracker/provider.json": manifestOf("tracker"),
    "tracker/2026-06-10.jsonl": day,
  });
  const got = await loadInbox(io, dayStart, t0);
  // A comms-only provider is kept (contract 1.1); its state line is of a role it did not declare.
  assert.deepEqual(got.providers.map((p) => p.name), ["comms-only", "tracker"]);
  assert.deepEqual(got.skipped, { providers: 3, files: 0, lines: 1 });
  assert.ok(!io.seen.some((p) => p.includes("Bad_Name")), "an invalid folder name is never opened");
}));

test("at most 16 providers load: the first 16 by name", withInbox(async (io) => {
  const files = {};
  const names = Array.from({ length: 17 }, (_, i) => `p${String(i).padStart(2, "0")}`);
  for (const name of [...names].reverse()) {
    files[`${name}/provider.json`] = manifestOf(name);
    files[`${name}/2026-06-10.jsonl`] = jsonl(state(t0 - MIN, "t1", "working"));
  }
  put(io, files);
  const got = await loadInbox(io, dayStart, t0);
  assert.deepEqual(got.providers.map((p) => p.name), names.slice(0, 16));
  assert.equal(got.skipped.providers, 1);
}));

test("a file over 1 MiB, which Herdr will not read, is skipped and counted; the provider's other file still loads", withInbox(async (io) => {
  const big = jsonl(state(Date.UTC(2026, 5, 9, 8), "t1", "done"));
  put(io, {
    "tracker/provider.json": manifestOf("tracker"),
    "tracker/2026-06-09.jsonl": big + " ".repeat(READ_LIMIT - big.length + 1),
    "tracker/2026-06-10.jsonl": jsonl(state(t0 - MIN, "t1", "working")),
  });
  const got = await loadInbox(io, dayStart, t0);
  assert.deepEqual(got.providers[0].events.map((e) => e.to), ["working"]);
  assert.deepEqual(got.skipped, { providers: 0, files: 1, lines: 0 });
}));

test("a file read that returns null or rejects is skipped, not the provider", withInbox(async (io) => {
  put(io, {
    "tracker/provider.json": manifestOf("tracker"),
    "tracker/2026-06-09.jsonl": jsonl(state(Date.UTC(2026, 5, 9, 8), "t1", "done")),
    "tracker/2026-06-10.jsonl": jsonl(state(t0 - MIN, "t1", "working")),
  });
  const read = io.readTextFile;
  for (const answer of [async () => null, async () => { throw new Error("too large"); }]) {
    io.readTextFile = async (p) => (p.endsWith("2026-06-09.jsonl") ? answer() : read(p));
    const got = await loadInbox(io, dayStart, t0);
    assert.deepEqual(got.providers[0].events.map((e) => e.to), ["working"]);
    assert.deepEqual(got.skipped, { providers: 0, files: 1, lines: 0 });
  }
}));

test("a manifest read that rejects skips that provider only", withInbox(async (io) => {
  put(io, {
    "alpha/provider.json": manifestOf("alpha"),
    "alpha/2026-06-10.jsonl": jsonl(state(t0 - MIN, "t1", "working")),
    "tracker/provider.json": manifestOf("tracker"),
    "tracker/2026-06-10.jsonl": jsonl(state(t0 - MIN, "t1", "working")),
  });
  const read = io.readTextFile;
  io.readTextFile = async (p) => {
    if (p.includes("/alpha/")) throw new Error("disk gone");
    return read(p);
  };
  const got = await loadInbox(io, dayStart, t0);
  assert.deepEqual(got.providers.map((p) => p.name), ["tracker"]);
  assert.equal(got.skipped.providers, 1);
}));

test("a torn line is counted; a repeated id across day files is kept once and not counted", withInbox(async (io) => {
  const first = state(Date.UTC(2026, 5, 9, 22), "t1", "blocked");
  put(io, {
    "tracker/provider.json": manifestOf("tracker"),
    "tracker/2026-06-09.jsonl": jsonl(first) + '{"v":1,"id":"x","ts":\n',
    "tracker/2026-06-10.jsonl": jsonl({ ...first, ts: t0 - MIN, to: "idle" }, state(t0 - 30000, "t2", "done")),
  });
  const got = await loadInbox(io, dayStart, t0);
  assert.deepEqual(got.providers[0].events.map((e) => [e.agent, e.to]), [["t1", "blocked"], ["t2", "done"]]);
  assert.deepEqual(got.skipped, { providers: 0, files: 0, lines: 1 });
}));

test("a file without a final newline does not swallow the next file's first line", withInbox(async (io) => {
  put(io, {
    "tracker/provider.json": manifestOf("tracker"),
    "tracker/2026-06-09.jsonl": JSON.stringify(state(Date.UTC(2026, 5, 9, 22), "t1", "blocked")),
    "tracker/2026-06-10.jsonl": "﻿" + jsonl(state(t0 - MIN, "t1", "working")),
  });
  const got = await loadInbox(io, dayStart, t0);
  assert.deepEqual(got.providers[0].events.map((e) => e.to), ["blocked", "working"]);
  assert.deepEqual(got.skipped, NONE);
}));

test("a missing inbox gives an empty result and creates nothing", withInbox(async (io) => {
  assert.deepEqual(await loadInbox(io, dayStart, t0), { providers: [], skipped: NONE, sig: "[]", next: null });
  assert.equal(fs.existsSync(path.join(io.root, INBOX)), false);
  assert.deepEqual(io.writes, []);
}));

test("a load's signature is short, the same for the same files, and moves when a file grows, a manifest changes or a file is added", withInbox(async (io) => {
  const lines = Array.from({ length: 400 }, (_, i) => state(Date.UTC(2026, 5, 10, 9) + i * 1000, "t1", i % 2 ? "working" : "blocked"));
  put(io, { "tracker/provider.json": manifestOf("tracker"), "tracker/2026-06-10.jsonl": jsonl(...lines) });
  const first = await loadInbox(io, dayStart, t0);
  assert.equal(first.providers[0].events.length, 400);
  assert.ok(first.sig.length < 1000, "it does not grow with the events");
  assert.equal((await loadInbox(io, dayStart, t0)).sig, first.sig);
  put(io, { "tracker/2026-06-10.jsonl": jsonl(...lines, state(Date.UTC(2026, 5, 10, 10), "t1", "idle")) });
  const grown = await loadInbox(io, dayStart, t0);
  assert.notEqual(grown.sig, first.sig);
  put(io, { "tracker/provider.json": manifestOf("tracker", { priority: 9 }) });
  const moved = await loadInbox(io, dayStart, t0);
  assert.notEqual(moved.sig, grown.sig);
  put(io, { "tracker/2026-06-10.2.jsonl": jsonl(state(Date.UTC(2026, 5, 10, 11), "t1", "done")) });
  assert.notEqual((await loadInbox(io, dayStart, t0)).sig, moved.sig);
}));

test("the inbox reader stays inside the inbox and writes nothing", withInbox(async (io) => {
  put(io, {
    "tracker/provider.json": manifestOf("tracker"),
    "tracker/2026-06-10.jsonl": jsonl(state(t0 - MIN, "t1", "working")) + "torn\n",
    "other/provider.json": manifestOf("tracker"),
    "Bad_Name/provider.json": manifestOf("tracker"),
    "stray.txt": "a file, not a provider folder",
  });
  await loadInbox(io, dayStart, t0);
  assert.ok(io.seen.length > 0);
  for (const p of io.seen) assert.ok(p === INBOX || p.startsWith(`${INBOX}/`), p);
  assert.deepEqual(io.writes, []);
}));

test("an inbox path that is a file, not a folder, rejects (a real failure, not a missing inbox)", withInbox(async (io) => {
  fs.mkdirSync(path.join(io.root, "mods/herdradar"), { recursive: true });
  fs.writeFileSync(path.join(io.root, INBOX), "x");
  await assert.rejects(loadInbox(io, dayStart, t0));
}));

test("stray entries in the inbox are ignored, not counted as refused providers", withInbox(async (io) => {
  put(io, {
    "README.md": "notes",
    ".DS_Store": "x",
    "stray.txt": "x",
    "Not_A_Provider/provider.json": manifestOf("tracker"),
    "tracker/provider.json": manifestOf("tracker"),
    "tracker/2026-06-10.jsonl": jsonl(state(t0 - MIN, "t1", "working")),
  });
  const got = await loadInbox(io, dayStart, t0);
  assert.deepEqual(got.providers.map((p) => p.name), ["tracker"]);
  assert.deepEqual(got.skipped, NONE);
}));

test("only the last two UTC days are read: a state never restated since is not applied", withInbox(async (io) => {
  // "blocked" two days back, then a beat every 5 minutes up to now.
  const said = Date.UTC(2026, 5, 8, 22, 0);
  const lines = new Map();
  const add = (e) => {
    const day = new Date(e.ts).toISOString().slice(0, 10);
    lines.set(day, (lines.get(day) ?? "") + JSON.stringify(e) + "\n");
  };
  add(state(said, "t1", "blocked"));
  for (let ts = said + 5 * MIN; ts <= t0; ts += 5 * MIN) add({ v: 1, id: `b${ts}`, ts, kind: "beat" });
  const files = { "tracker/provider.json": manifestOf("tracker") };
  for (const [day, text] of lines) files[`tracker/${day}.jsonl`] = text;
  put(io, files);
  let got = await loadInbox(io, dayStart, t0);
  assert.equal(currentState(got.providers, "t1", t0), null);
  // The same state restated today (a new id) is applied.
  const restated = Date.UTC(2026, 5, 10, 0, 1);
  put(io, { "tracker/2026-06-10.jsonl": lines.get("2026-06-10") + JSON.stringify(state(restated, "t1", "blocked")) + "\n" });
  got = await loadInbox(io, dayStart, t0);
  assert.equal(currentState(got.providers, "t1", t0)?.status, "blocked");
}));

// ---- contract 1.1: roles and the wider windows ----

test("load reads every UTC day a 7 d window overlaps: eight days", withIo(async (io) => {
  await append(io, Array.from({ length: 10 }, (_, i) => beat(Date.UTC(2026, 5, 1 + i, 9))));
  const got = await load(io, t0 - 7 * DAY, t0);
  assert.deepEqual(got.lines.map((l) => new Date(l.ts).getUTCDate()), [3, 4, 5, 6, 7, 8, 9, 10]);
}));

// ---- files read again unchanged are not parsed again ----

// Runs a load and gives it with the lines it parsed, as counted (slices.js): a line parsed
// counts PARSE_UNITS, a line only put in place again one unit.
async function counted(run) {
  meter.spent = 0;
  const got = await run();
  return { got, parsed: Math.round(meter.spent / PARSE_UNITS) };
}

test("a history load parses only the files that changed since the load before, and gives what a full load gives", withIo(async (io) => {
  await append(io, Array.from({ length: 6 }, (_, i) => Array.from({ length: 50 }, (_, k) => beat(Date.UTC(2026, 5, 5 + i, 9) + k * 1000))).flat());
  const kept = {};
  const from = t0 - 7 * DAY;
  const first = await counted(() => load(io, from, t0, undefined, kept));
  assert.equal(first.got.lines.length, 300);
  assert.ok(first.parsed >= 300, `${first.parsed} lines parsed`);
  // Nothing changed: nothing parsed, and the very result of the load before.
  const again = await counted(() => load(io, from, t0, undefined, kept));
  assert.deepEqual([again.parsed, again.got === first.got], [0, true]);
  // One line more in the last day's file: only that file is parsed.
  await append(io, [beat(Date.UTC(2026, 5, 10, 9, 30))]);
  const grown = await counted(() => load(io, from, t0, undefined, kept));
  assert.ok(grown.parsed >= 51 && grown.parsed < 55 + 301 / PARSE_UNITS, `${grown.parsed} lines parsed: the last day's 51`);
  assert.equal(grown.got.lines.length, 301);
  assert.deepEqual(grown.got, await load(io, from, t0));
  // A file cut short, and a file gone.
  const file = (d) => path.join(io.root, HISTORY_DIR, `2026-06-${String(d).padStart(2, "0")}.jsonl`);
  fs.writeFileSync(file(7), fs.readFileSync(file(7), "utf8").split("\n").slice(0, 10).join("\n") + "\n");
  fs.rmSync(file(8));
  const cut = await counted(() => load(io, from, t0, undefined, kept));
  assert.ok(cut.parsed >= 10 && cut.parsed < 15 + 211 / PARSE_UNITS, `${cut.parsed} lines parsed: the ten left of the file cut`);
  assert.equal(cut.got.lines.length, 301 - 40 - 50);
  assert.deepEqual(cut.got, await load(io, from, t0));
  assert.deepEqual([...kept.files.keys()].map((n) => n.slice(8, 10)), ["05", "06", "07", "09", "10"], "what is kept is what is in reach");
  // A narrower reach drops the days before it.
  const near = await counted(() => load(io, t0 - DAY, t0, undefined, kept));
  assert.ok(near.parsed < 10, "no file parsed again: the lines left are only put in place");
  assert.deepEqual(near.got, await load(io, t0 - DAY, t0));
  assert.deepEqual([...kept.files.keys()].map((n) => n.slice(8, 10)), ["09", "10"]);
}));

test("an inbox load parses only the provider files that changed, and gives what a full load gives", withInbox(async (io) => {
  const day = (d, n, agent = "t1") => jsonl(...Array.from({ length: n }, (_, k) => state(Date.UTC(2026, 5, d, 8) + k * 60000, agent, k % 2 ? "working" : "blocked")));
  put(io, {
    "tracker/provider.json": manifestOf("tracker", { roles: ["attention", "activity"] }),
    "tracker/2026-06-08.jsonl": day(8, 40), "tracker/2026-06-09.jsonl": day(9, 40), "tracker/2026-06-10.jsonl": day(10, 40),
    "other/provider.json": manifestOf("other"), "other/2026-06-10.jsonl": day(10, 30, "t2"),
  });
  const kept = {};
  const from = t0 - 3 * DAY;
  const strip = (got) => JSON.parse(JSON.stringify(got));
  const first = await counted(() => loadInbox(io, from, t0, undefined, kept));
  assert.deepEqual(first.got.providers.map((p) => p.events.length), [30, 120]);
  assert.ok(first.parsed >= 150);
  const again = await counted(() => loadInbox(io, from, t0, undefined, kept));
  assert.equal(again.parsed, 0, "nothing parsed, no event gone through");
  assert.deepEqual([again.got.sig === first.got.sig, again.got.providers[0] === first.got.providers[0], again.got.providers[1] === first.got.providers[1]], [true, true, true]);
  // One provider's current file grows: that file alone is parsed; the other provider is the same object.
  put(io, { "tracker/2026-06-10.jsonl": day(10, 41) });
  const grown = await counted(() => loadInbox(io, from, t0, undefined, kept));
  assert.ok(grown.parsed >= 41 && grown.parsed < 45 + (121 * ADMIT_UNITS) / PARSE_UNITS, `${grown.parsed} lines parsed`);
  assert.equal(grown.got.providers[0], first.got.providers[0]);
  assert.equal(grown.got.providers[1].events.length, 121);
  assert.notEqual(grown.got.sig, first.got.sig);
  assert.deepEqual(strip(grown.got), strip(await loadInbox(io, from, t0)));
  // A file cut short, a file gone, a provider gone.
  put(io, { "tracker/2026-06-09.jsonl": day(9, 5) });
  fs.rmSync(path.join(io.root, INBOX, "tracker/2026-06-08.jsonl"));
  fs.rmSync(path.join(io.root, INBOX, "other"), { recursive: true });
  const cut = await counted(() => loadInbox(io, from, t0, undefined, kept));
  assert.deepEqual(cut.got.providers.map((p) => [p.name, p.events.length]), [["tracker", 46]]);
  assert.deepEqual(strip(cut.got), strip(await loadInbox(io, from, t0)));
  assert.deepEqual([...kept.providers.keys()], ["tracker"]);
  assert.deepEqual([...kept.providers.get("tracker").files.keys()], ["2026-06-09.jsonl", "2026-06-10.jsonl"]);
  // A manifest that changes the roles reads the files again.
  put(io, { "tracker/provider.json": manifestOf("tracker", { roles: ["attention"] }) });
  const roles = await counted(() => loadInbox(io, from, t0, undefined, kept));
  assert.ok(roles.parsed >= 46);
  assert.deepEqual(strip(roles.got), strip(await loadInbox(io, from, t0)));
}));

test("a provider with a line dated ahead is the same until that time, then admitted again without parsing, so the line counts once its time has come", withInbox(async (io) => {
  const ahead = t0 + 60000;
  put(io, {
    "tracker/provider.json": manifestOf("tracker", { roles: ["attention", "activity"] }),
    "tracker/2026-06-10.jsonl": jsonl(work(t0 - 60000, "t1", "api"), work(ahead, "t1", "web")),
  });
  const kept = {};
  const first = await loadInbox(io, dayStart, t0, undefined, kept);
  assert.equal(first.next, ahead);
  const before = await counted(() => loadInbox(io, dayStart, ahead - 1, undefined, kept));
  assert.deepEqual([before.parsed, before.got.providers[0] === first.providers[0], before.got.next], [0, true, ahead]);
  const later = await counted(() => loadInbox(io, dayStart, ahead + 1, undefined, kept));
  assert.ok(later.parsed < 2, "no file parsed again: its two lines are only admitted");
  assert.equal(later.got.next, null);
  assert.notEqual(later.got.providers[0], first.providers[0]);
  assert.deepEqual(JSON.parse(JSON.stringify(later.got)), JSON.parse(JSON.stringify(await loadInbox(io, dayStart, ahead + 1))));
}));

const work = (ts, agent, area) => ({ v: 1, id: `w${ts}-${agent}`, ts, kind: "work", agent, area });
// One line per UTC day from 2026-06-01 to 2026-06-10, at 09:00, each in its day's file.
function daily(io, name, roles, make) {
  const files = { [`${name}/provider.json`]: manifestOf(name, { roles }) };
  for (let d = 1; d <= 10; d++) {
    const ts = Date.UTC(2026, 5, d, 9);
    files[`${name}/2026-06-${String(d).padStart(2, "0")}.jsonl`] = jsonl(...make(ts));
  }
  put(io, files);
}
const daysOf = (events, kind) => events.filter((e) => e.kind === kind).map((e) => new Date(e.ts).getUTCDate());

test("providers carry their roles; activity and comms are read for every day of the window asked", withInbox(async (io) => {
  daily(io, "tracker", ["attention"], (ts) => [state(ts, "t1", "working")]);
  daily(io, "tracks", ["activity", "comms"], (ts) => [work(ts, "t1", "api")]);
  const narrow = await loadInbox(io, dayStart, t0);
  assert.deepEqual(narrow.providers.map((p) => [p.name, p.roles]), [["tracker", ["attention"]], ["tracks", ["activity", "comms"]]]);
  assert.deepEqual(daysOf(narrow.providers[1].events, "work"), [9, 10]);
  for (const [from, days] of [[t0 - 72 * 3600000, [7, 8, 9, 10]], [t0 - 7 * DAY, [3, 4, 5, 6, 7, 8, 9, 10]]]) {
    io.seen.length = 0;
    const wide = await loadInbox(io, from, t0);
    assert.deepEqual(daysOf(wide.providers[1].events, "work"), days);
    // Attention keeps its two UTC days: the same events as before, and no older file opened.
    assert.deepEqual(wide.providers[0].events, narrow.providers[0].events);
    assert.ok(!io.seen.some((p) => p.startsWith(`${INBOX}/tracker/`) && !/2026-06-(09|10)\.jsonl$|provider\.json$/.test(p)), "tracker read only its two days");
    assert.deepEqual(wide.skipped, NONE);
  }
}));

test("a provider of attention and activity: every event for activity, the last two UTC days for attention", withInbox(async (io) => {
  daily(io, "tracker", ["attention", "activity"], (ts) => [state(ts, "t1", "blocked"), work(ts + 1, "t1", "api")]);
  const got = await loadInbox(io, t0 - 72 * 3600000, t0);
  assert.deepEqual(daysOf(got.providers[0].events, "work"), [7, 8, 9, 10]);
  assert.deepEqual(daysOf(got.providers[0].events, "state"), [7, 8, 9, 10]);
  assert.deepEqual(attentionProviders(got.providers).map((p) => p.name), ["tracker"]);
  assert.deepEqual(daysOf(attentionProviders(got.providers)[0].events, "state"), [9, 10]);
  // Attention reads exactly what it read with the window of the last two days.
  const narrow = await loadInbox(io, dayStart, t0);
  assert.deepEqual(attentionProviders(got.providers), attentionProviders(narrow.providers));
  assert.deepEqual(got.skipped, NONE);
}));

test("a mixed provider's old state lines keep its work span open; attention is as it was", withInbox(async (io) => {
  // Three days back: a work line, then only state lines every 5 minutes for an hour.
  const at = Date.UTC(2026, 5, 7, 14);
  const lines = [work(at, "t1", "api")];
  for (let ts = at + 5 * MIN; ts <= at + 60 * MIN; ts += 5 * MIN) lines.push(state(ts, "t2", "working"));
  put(io, {
    "tracker/provider.json": manifestOf("tracker", { roles: ["attention", "activity"] }),
    "tracker/2026-06-07.jsonl": jsonl(...lines),
    "tracker/2026-06-10.jsonl": jsonl(state(t0 - MIN, "t1", "blocked")),
  });
  const got = await loadInbox(io, t0 - 72 * 3600000, t0);
  assert.deepEqual(workSpans(got.providers, t0 - 72 * 3600000, t0, t0).get("t1"), [{ sub: null, spans: [{ from: at, to: at + 75 * MIN, area: "api" }] }]);
  assert.deepEqual(attentionProviders(got.providers)[0].events, [state(t0 - MIN, "t1", "blocked")]);
  assert.equal(currentState(attentionProviders(got.providers), "t1", t0).status, "blocked");
}));

test("attentionProviders keeps attention providers only, each as {name, priority, events}", withInbox(async (io) => {
  daily(io, "tracker", ["attention"], (ts) => [state(ts, "t1", "working")]);
  daily(io, "tracks", ["activity", "comms"], (ts) => [work(ts, "t1", "api")]);
  const got = await loadInbox(io, dayStart, t0);
  assert.deepEqual(attentionProviders(got.providers), [{ name: "tracker", priority: 50, events: got.providers[0].events }]);
  assert.equal(attentionProviders(got.providers)[0].events, got.providers[0].events, "an attention-only provider shares its events array");
}));

test("lines dated after the load's end take no limit slot", withInbox(async (io) => {
  const later = Array.from({ length: 64 }, (_, i) => ({ ...work(t0 + MIN + i, "t1", `later-${i}`) }));
  put(io, {
    "tracks/provider.json": manifestOf("tracks", { roles: ["activity"] }),
    "tracks/2026-06-10.jsonl": jsonl(...later, work(t0 - MIN, "t1", "api")),
  });
  const got = await loadInbox(io, dayStart, t0);
  assert.deepEqual(got.skipped, NONE);
}));

test("an activity-only provider is kept and its attention lines are counted bad", withInbox(async (io) => {
  put(io, {
    "tracks/provider.json": manifestOf("tracks", { roles: ["activity"] }),
    "tracks/2026-06-10.jsonl": jsonl(work(t0 - MIN, "t1", "api"), state(t0 - MIN, "t1", "working")),
  });
  const got = await loadInbox(io, dayStart, t0);
  assert.deepEqual(got.providers.map((p) => [p.name, p.roles, p.events.map((e) => e.kind)]), [["tracks", ["activity"], ["work"]]]);
  assert.deepEqual(got.skipped, { providers: 0, files: 0, lines: 1 });
}));
