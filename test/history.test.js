import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BEAT_MS, observe, stateOf, parseLines, segments, statusSince, recent, staleFiles, dayFiles, predecessors,
  awayChanges, awayStep, readAway, AWAY_MS, AWAY_SHOWN_MS, QUIET_MS,
} from "../mods/herdradar/history.js";

const item = (over = {}) => ({
  key: "a1", space: "sp1", spaceName: "atlas", tab: "api", app: "claude-code",
  status: "working", sub: false, parent: null, ...over,
});
const st = (ts, k, from, to, over = {}) => ({
  v: 1, t: "st", ts, k, space: "atlas", tab: "api", app: "claude-code", sub: false, from, to, ...over,
});

test("first observe emits start then one st per item with from null", () => {
  const { lines } = observe(undefined, [item(), item({ key: "b2", tab: "web" })], 1000);
  assert.deepEqual(lines.map((l) => l.t), ["start", "st", "st"]);
  assert.deepEqual(lines[0], { v: 1, t: "start", ts: 1000 });
  assert.deepEqual(lines[1], st(1000, "a1", null, "working"));
  assert.equal(lines[2].from, null);
  assert.equal(lines[2].space, "atlas");
  assert.equal("parent" in lines[1], false);
});

test("change emits one st, same items emit nothing, then a beat after BEAT_MS", () => {
  let r = observe(null, [item()], 0);
  r = observe(r.state, [item({ status: "blocked" })], 1000);
  assert.deepEqual(r.lines, [st(1000, "a1", "working", "blocked")]);
  const same = observe(r.state, [item({ status: "blocked" })], 2000);
  assert.deepEqual(same.lines, []);
  const early = observe(same.state, [item({ status: "blocked" })], 1000 + BEAT_MS - 1);
  assert.deepEqual(early.lines, []);
  const beat = observe(early.state, [item({ status: "blocked" })], 1000 + BEAT_MS);
  assert.deepEqual(beat.lines, [{ v: 1, t: "beat", ts: 1000 + BEAT_MS }]);
  const after = observe(beat.state, [item({ status: "blocked" })], 1000 + BEAT_MS + 1);
  assert.deepEqual(after.lines, []);
});

test("a vanished item emits st with to null and no beat alongside other lines", () => {
  const r = observe(null, [item(), item({ key: "b2" })], 0);
  const next = observe(r.state, [item()], BEAT_MS * 2);
  assert.deepEqual(next.lines, [st(BEAT_MS * 2, "b2", "working", null)]);
});

test("a sample more than two beats after the last line starts afresh: a gap, then unknown waits", () => {
  const first = observe(null, [item()], 0);
  const change = observe(first.state, [item({ status: "blocked" })], 60000);
  const later = 60000 + 8 * 3600000; // the machine slept
  const next = observe(change.state, [item({ status: "blocked" })], later);
  assert.deepEqual(next.lines, [{ v: 1, t: "start", ts: later }, st(later, "a1", null, "blocked")]);
  const lines = [...first.lines, ...change.lines, ...next.lines];
  assert.deepEqual(segments(lines, 0, later + 1000, later + 1000).get("a1"), [
    { from: 0, to: 60000, status: "working" },
    { from: 60000, to: later, status: "gap" },
    { from: later, to: later + 1000, status: "blocked" },
  ]);
  assert.deepEqual(statusSince(lines).get("a1"), { status: "blocked", since: null });
});

test("a sample 9 minutes after the last line does not restart", () => {
  const r = observe(null, [item()], 0);
  const next = observe(r.state, [item({ status: "blocked" })], 9 * 60000);
  assert.deepEqual(next.lines, [st(9 * 60000, "a1", "working", "blocked")]);
});

test("observe does not mutate its input state", () => {
  const r = observe(null, [item()], 0);
  const snapshot = JSON.stringify(r.state);
  observe(r.state, [item({ status: "idle" })], 10);
  assert.equal(JSON.stringify(r.state), snapshot);
});

test("statusSince gives the change ts, null when first seen at a start, no entry when gone", () => {
  const lines = [
    st(0, "a1", null, "working"),
    st(500, "a1", "working", "blocked"),
    st(0, "b2", null, "idle"),
    st(600, "c3", "idle", null),
  ];
  const got = statusSince(lines);
  assert.deepEqual(got.get("a1"), { status: "blocked", since: 500 });
  assert.deepEqual(got.get("b2"), { status: "idle", since: null });
  assert.equal(got.has("c3"), false);
  assert.equal(got.has("nope"), false);
});

test("recent returns the last n transitions, newest last", () => {
  const lines = [
    st(1, "a1", null, "idle"), st(2, "a1", "idle", "working"),
    st(3, "b2", null, "idle"), st(4, "a1", "working", "done"),
  ];
  assert.deepEqual(recent(lines, "a1", 2), [
    { ts: 2, from: "idle", to: "working" },
    { ts: 4, from: "working", to: "done" },
  ]);
  assert.deepEqual(recent(lines, "zz", 3), []);
});

test("segments close at the last line before a start and show a gap", () => {
  const lines = [
    st(0, "a1", null, "working"),
    { v: 1, t: "beat", ts: 600000 },
    { v: 1, t: "start", ts: 2400000 },
    st(2400000, "a1", null, "working"),
  ];
  const segs = segments(lines, 0, 5000000, 3000000).get("a1");
  assert.deepEqual(segs, [
    { from: 0, to: 600000, status: "working" },
    { from: 600000, to: 2400000, status: "gap" },
    { from: 2400000, to: 3000000, status: "working" },
  ]);
});

test("segments clip to the window and an agent that went away ends", () => {
  const lines = [
    st(0, "a1", null, "idle"),
    st(100, "a1", "idle", "working"),
    st(300, "a1", "working", null),
  ];
  const segs = segments(lines, 50, 200, 1000).get("a1");
  assert.deepEqual(segs, [
    { from: 50, to: 100, status: "idle" },
    { from: 100, to: 200, status: "working" },
  ]);
  const all = segments(lines, 0, 1000, 1000).get("a1");
  assert.equal(all.at(-1).to, 300);
});

test("parseLines counts torn, unknown version and unknown key lines as bad", () => {
  const good = JSON.stringify({ v: 1, t: "beat", ts: 5 });
  const text = [
    '{"v":1,"t":"st"',
    '{"v":2,"t":"beat","ts":1}',
    '{"v":1,"t":"st","title":"x","ts":1,"k":"a","space":"s","tab":"t","app":"c","sub":false,"from":null,"to":"idle"}',
  ].join("\n");
  const out = parseLines(text);
  assert.equal(out.bad, 3);
  assert.deepEqual(out.lines, []);
  const mixed = parseLines(`${good}\n\n${text}\n`);
  assert.equal(mixed.bad, 3);
  assert.deepEqual(mixed.lines, [{ v: 1, t: "beat", ts: 5 }]);
});

test("parseLines rejects bad ts, bad statuses, missing keys and non-objects", () => {
  const base = { v: 1, t: "st", ts: 1, k: "a", space: "s", tab: "t", app: "c", sub: false, from: null, to: "idle" };
  const bad = [
    { ...base, ts: "1" }, { ...base, to: "sleeping" }, { ...base, from: "x" },
    { v: 1, t: "st", ts: 1 }, { v: 1, t: "beat", ts: 1, extra: 1 }, [1], 7, null,
  ];
  const out = parseLines(bad.map((b) => JSON.stringify(b)).join("\n"));
  assert.equal(out.bad, bad.length);
  assert.equal(out.lines.length, 0);
  assert.equal(parseLines(JSON.stringify(base)).lines.length, 1);
});

test("staleFiles returns only old day files", () => {
  const names = ["2026-11-01.jsonl", "2026-11-30.jsonl", "writer.json"];
  assert.deepEqual(staleFiles(names, "2026-12-01", 30), ["2026-11-01.jsonl"]);
});

test("staleFiles with 0 or \"forever\" returns nothing: neither ever deletes", () => {
  const names = ["2026-01-01.jsonl", "2026-01-01.2.jsonl", "2026-11-30.jsonl"];
  assert.deepEqual(staleFiles(names, "2026-12-01", 0), []);
  assert.deepEqual(staleFiles(names, "2026-12-01", "forever"), []);
});

test("staleFiles: every part of a stale day is stale, and only day files and their parts are returned", () => {
  const names = [
    "2026-10-20.jsonl", "2026-10-20.2.jsonl", "2026-10-20.10.jsonl", "2026-11-30.jsonl", "2026-11-30.2.jsonl",
    "2026-10-20.1.jsonl", "2026-10-20.02.jsonl", "2026-10-20.x.jsonl", "2026-10-20.jsonl.tmp", "writer.json", "notes.jsonl",
  ];
  assert.deepEqual(staleFiles(names, "2026-12-01", 30).sort(), ["2026-10-20.10.jsonl", "2026-10-20.2.jsonl", "2026-10-20.jsonl"]);
});

test("dayFiles: day files and their parts, by day, then part in numeric order", () => {
  const names = ["2026-12-02.jsonl", "2026-12-01.10.jsonl", "writer.json", "2026-12-01.2.jsonl", "2026-12-01.jsonl", "2026-12-01.1.jsonl"];
  assert.deepEqual(dayFiles(names), [
    { name: "2026-12-01.jsonl", day: "2026-12-01", part: 1 },
    { name: "2026-12-01.2.jsonl", day: "2026-12-01", part: 2 },
    { name: "2026-12-01.10.jsonl", day: "2026-12-01", part: 10 },
    { name: "2026-12-02.jsonl", day: "2026-12-02", part: 1 },
  ]);
});

// Re-statements: on the first observe of a new UTC day, each known agent's status
// is written again (from === to), so a day file alone says what every agent is doing.
const D1 = Date.UTC(2026, 5, 10, 20, 0, 0);
const D2 = Date.UTC(2026, 5, 11, 0, 0, 5);

test("crossing a UTC midnight emits one re-statement per agent, none again that day", () => {
  const before = D2 - 5 * 60000; // a few minutes before midnight, so no restart
  let r = observe(null, [item(), item({ key: "b2", status: "blocked" })], before);
  r = observe(r.state, [item(), item({ key: "b2", status: "blocked" })], before + 1000);
  assert.deepEqual(r.lines, []);
  r = observe(r.state, [item(), item({ key: "b2", status: "done" })], D2);
  assert.deepEqual(r.lines, [
    st(D2, "a1", "working", "working"),
    st(D2, "b2", "blocked", "blocked"),
    st(D2, "b2", "blocked", "done"),
  ]);
  const later = observe(r.state, [item(), item({ key: "b2", status: "done" })], D2 + 60000);
  assert.deepEqual(later.lines, []);
});

test("parseLines accepts a re-statement", () => {
  const out = parseLines(JSON.stringify(st(D2, "a1", "working", "working")));
  assert.equal(out.bad, 0);
  assert.equal(out.lines.length, 1);
});

test("with only the second day's lines, the re-statement opens the status and bounds the wait", () => {
  const day2 = [st(D2, "a1", "blocked", "blocked"), { v: 1, t: "beat", ts: D2 + BEAT_MS }];
  const segs = segments(day2, D2 - 3600000, D2 + 3600000, D2 + 3600000).get("a1");
  assert.deepEqual(segs, [{ from: D2, to: D2 + 3600000, status: "blocked" }]);
  assert.deepEqual(statusSince(day2).get("a1"), { status: "blocked", since: D2 });
  assert.deepEqual(recent(day2, "a1", 3), []);
});

test("with both days, the wait is the original change and the bar is not split", () => {
  const lines = [
    st(D1 - 1000, "a1", null, "working"),
    st(D1, "a1", "working", "blocked"),
    st(D2, "a1", "blocked", "blocked"),
    st(D2 + 5000, "a1", "blocked", "blocked"),
  ];
  assert.deepEqual(statusSince(lines).get("a1"), { status: "blocked", since: D1 });
  const segs = segments(lines, D1 - 1000, D2 + 10000, D2 + 10000).get("a1");
  assert.deepEqual(segs, [
    { from: D1 - 1000, to: D1, status: "working" },
    { from: D1, to: D2 + 10000, status: "blocked" },
  ]);
  assert.deepEqual(recent(lines, "a1", 5), [
    { ts: D1 - 1000, from: null, to: "working" },
    { ts: D1, from: "working", to: "blocked" },
  ]);
});

test("a wait first seen at a start stays unknown across re-statements", () => {
  const lines = [st(D1, "a1", null, "blocked"), st(D2, "a1", "blocked", "blocked")];
  assert.deepEqual(statusSince(lines).get("a1"), { status: "blocked", since: null });
});

test("statusSince: a re-statement of another status starts a run; a key that comes back after gone starts afresh", () => {
  const lines = [
    st(D1, "a1", "working", "blocked"), st(D2, "a1", "done", "done"), st(D2 + 5000, "a1", "done", "done"),
    st(D1, "b2", "idle", null), st(D2, "b2", "working", "working"),
  ];
  const got = statusSince(lines);
  assert.deepEqual(got.get("a1"), { status: "done", since: D2 });
  assert.deepEqual(got.get("b2"), { status: "working", since: D2 });
});

// ---- stateOf: the recorder's state rebuilt from recorded lines ----

test("stateOf of no lines is null, so observe starts", () => {
  assert.equal(stateOf([]), null);
  assert.equal(observe(stateOf([]), [item()], 1000).lines[0].t, "start");
});

test("stateOf after a start and st lines equals observe's own state", () => {
  const first = observe(null, [item(), item({ key: "b2", tab: "web", status: "blocked" })], 1000);
  const change = observe(first.state, [item({ status: "done" }), item({ key: "b2", tab: "web", status: "blocked" })], 2000);
  assert.deepEqual(stateOf([...first.lines, ...change.lines]), change.state);
});

test("stateOf follows a re-statement, drops a vanished key and takes the last line's ts", () => {
  const lines = [
    { v: 1, t: "start", ts: 0 },
    st(0, "a1", null, "working"), st(0, "b2", null, "idle"),
    st(100, "b2", "idle", null),
    st(D2, "a1", "working", "working"),
    { v: 1, t: "beat", ts: D2 + 500 },
  ];
  const s = stateOf(lines);
  assert.deepEqual(Object.keys(s.known), ["a1"]);
  assert.equal(s.known.a1.status, "working");
  assert.equal(s.lastTs, D2 + 500);
});

test("stateOf over two days keeps the newest status and a start clears what came before", () => {
  const lines = [
    { v: 1, t: "start", ts: D1 }, st(D1, "a1", null, "working"), st(D1, "b2", null, "idle"),
    st(D1 + 1000, "a1", "working", "blocked"),
    { v: 1, t: "start", ts: D2 }, st(D2, "a1", null, "blocked"),
  ];
  const s = stateOf(lines);
  assert.deepEqual(Object.keys(s.known), ["a1"]);
  assert.equal(s.known.a1.status, "blocked");
  assert.equal(s.lastTs, D2);
});

test("observe from stateOf emits exactly the differences against the file", () => {
  const lines = [{ v: 1, t: "start", ts: 0 }, st(0, "a1", null, "blocked"), st(0, "b2", null, "working")];
  const now = 60000;
  const got = observe(stateOf(lines), [item({ status: "done" }), item({ key: "c3", status: "idle" })], now);
  assert.deepEqual(got.lines, [
    st(now, "a1", "blocked", "done"),
    st(now, "c3", null, "idle"),
    st(now, "b2", "working", null),
  ]);
  assert.deepEqual(observe(stateOf(lines), [item({ status: "blocked" }), item({ key: "b2" })], now).lines, []);
});

// ---- duplicated lines (a batch across a UTC midnight written again after a partial failure) ----

test("a duplicated start, change or re-statement gives the same segments, waits and state", () => {
  const T0 = Date.UTC(2026, 5, 10, 22, 0), T1 = T0 + 30 * 60000, T2 = Date.UTC(2026, 5, 11, 0, 0, 5), now = T2 + 60000;
  const begin = [{ v: 1, t: "start", ts: T0 }, st(T0, "a1", null, "working"), st(T0, "a2", null, "blocked")];
  const change = st(T1, "a1", "working", "blocked");
  const restated = [st(T2, "a1", "blocked", "blocked"), st(T2, "a2", "blocked", "blocked")];
  const plain = [...begin, change, ...restated];
  const doubled = [...begin, ...begin, change, change, ...restated, ...restated];
  const view = (lines) => ({
    segments: [...segments(lines, T0 - 60000, now, now)],
    waits: [...statusSince(lines)],
    state: stateOf(lines),
  });
  assert.deepEqual(view(doubled), view(plain));
});

test("a changed label with the same status writes no line; the gone line carries the new label", () => {
  const first = observe(null, [item()], 0);
  const renamed = observe(first.state, [item({ tab: "search" })], 1000);
  assert.deepEqual(renamed.lines, []);
  const gone = observe(renamed.state, [], 2000);
  assert.deepEqual(gone.lines, [st(2000, "a1", "working", null, { tab: "search" })]);
});

// A restarted agent: a gone terminal and a live one with the same space, given name and program.
const MIN = 60000;
const ran = (k, from, to, over = {}) => [st(from, k, null, "working", over), st(to, k, "working", null, over)];
const live = (key, over = {}) => item({ key, ...over });

test("predecessors: a gone key with the same space, given name and program is the live key's", () => {
  const lines = [...ran("old", 0, 10 * MIN), st(10 * MIN, "new", null, "working")];
  assert.deepEqual([...predecessors(lines, [live("new")])], [["new", ["old"]]]);
});

test("predecessors: a live key with no line yet still takes its predecessor", () => {
  assert.deepEqual([...predecessors(ran("old", 0, MIN), [live("new")])], [["new", ["old"]]]);
});

test("predecessors: a chain of three restarts, oldest first; each key once", () => {
  const lines = [...ran("k1", 0, MIN), ...ran("k2", 2 * MIN, 3 * MIN), ...ran("k3", 3 * MIN, 5 * MIN), st(6 * MIN, "k4", null, "idle")];
  assert.deepEqual([...predecessors(lines, [live("k4")])], [["k4", ["k1", "k2", "k3"]]]);
});

test("predecessors: no stitching when the name is the program's, or space, program or sub differ", () => {
  const cases = [
    [{ tab: "claude-code" }, { tab: "claude-code" }],
    [{ space: "other" }, {}],
    [{}, { spaceName: "other" }],
    [{ app: "codex" }, {}],
    [{ sub: true }, {}],
    [{}, { sub: true }],
    [{ tab: "web" }, {}],
  ];
  for (const [was, now] of cases) {
    const lines = [...ran("old", 0, MIN, was), st(2 * MIN, "new", null, "working")];
    assert.equal(predecessors(lines, [live("new", now)]).size, 0, JSON.stringify([was, now]));
  }
});

test("predecessors: two live agents with the same name take nothing", () => {
  const lines = ran("old", 0, MIN);
  assert.equal(predecessors(lines, [live("n1"), live("n2", { space: "sp2" })]).size, 0);
  assert.equal(predecessors(lines, [live("n1"), live("n2", { spaceName: "other" })]).get("n1")?.[0], "old");
});

test("predecessors: the old key still live is no predecessor", () => {
  const lines = [st(0, "old", null, "working"), st(MIN, "new", null, "working")];
  assert.equal(predecessors(lines, [live("old", { space: "sp2", spaceName: "other" }), live("new")]).size, 0);
  // Gone by its last line, yet live again: still no predecessor.
  assert.equal(predecessors(ran("old", 0, MIN), [live("old", { spaceName: "other" }), live("new")]).size, 0);
});

test("predecessors: overlapping times are never stitched", () => {
  // The old key ends after the live one's first line.
  assert.equal(predecessors([st(0, "old", null, "working"), st(MIN, "new", null, "working"), st(2 * MIN, "old", "working", null)], [live("new")]).size, 0);
  // The old key's last line is no gone line and is as late as the live one's first.
  assert.equal(predecessors([st(0, "old", null, "working"), st(MIN, "old", "working", "idle"), st(MIN, "new", null, "working")], [live("new")]).size, 0);
  // Two gone keys with the same name overlap each other: neither, and nothing before them.
  const lines = [...ran("k0", 0, MIN), st(2 * MIN, "a", null, "working"), st(3 * MIN, "b", null, "idle"),
    st(4 * MIN, "a", "working", null), st(5 * MIN, "b", "idle", null), st(6 * MIN, "new", null, "working")];
  assert.equal(predecessors(lines, [live("new")]).size, 0);
});

test("predecessors: a key not gone by a line, older than the live one's first, counts as gone", () => {
  const lines = [st(0, "old", null, "working"), { v: 1, t: "start", ts: 5 * MIN }, st(5 * MIN, "new", null, "idle")];
  assert.deepEqual([...predecessors(lines, [live("new")])], [["new", ["old"]]]);
});

test("predecessors: a name changed before the key ended counts by its last recorded label", () => {
  const renamed = [st(0, "old", null, "working", { tab: "web" }), st(MIN, "old", "working", null, { tab: "api" }), st(2 * MIN, "new", null, "idle")];
  assert.deepEqual([...predecessors(renamed, [live("new")])], [["new", ["old"]]]);
  const away = [st(0, "old", null, "working"), st(MIN, "old", "working", null, { tab: "web" }), st(2 * MIN, "new", null, "idle")];
  assert.equal(predecessors(away, [live("new")]).size, 0);
});

test("predecessors: a day's re-statement as a first line is a first line like any other", () => {
  const lines = [st(0, "old", "working", "working"), st(MIN, "old", "working", null), st(2 * MIN, "new", "idle", "idle")];
  assert.deepEqual([...predecessors(lines, [live("new")])], [["new", ["old"]]]);
});

test("predecessors: the live agent's wait ignores its predecessor", () => {
  const lines = [...ran("old", 0, MIN, {}), st(2 * MIN, "new", null, "idle")];
  assert.equal(predecessors(lines, [live("new")]).get("new")[0], "old");
  assert.deepEqual(statusSince(lines).get("new"), { status: "idle", since: null });
  assert.equal(statusSince(lines).has("old"), false);
});

test("predecessors: 7 days, 60k lines, read in one pass", () => {
  const lines = [];
  for (let i = 0; i < 60000; i++) {
    const k = `k${i % 40}`;
    lines.push(st(i * 10000, k, "idle", "working", { tab: `name${i % 40}` }));
  }
  lines.push(st(600000000, "k0", "working", null, { tab: "name0" }));
  let reads = 0;
  const counted = new Proxy(lines, {
    get(target, prop, receiver) {
      if (typeof prop === "string" && /^\d+$/.test(prop)) reads++;
      return Reflect.get(target, prop, receiver);
    },
  });
  const got = predecessors(counted, [live("fresh", { tab: "name0" })]);
  assert.deepEqual(got.get("fresh"), ["k0"]);
  assert.equal(reads, lines.length, "each line read once");
});

test("predecessors: with no line for the live key, only a terminal whose last line says it went is taken", () => {
  // The old terminal's last line is a status, and no start followed: it may still have been there.
  assert.equal(predecessors([st(0, "old", null, "working")], [live("new")]).size, 0);
  assert.equal(predecessors([st(0, "old", null, "working"), st(MIN, "old", "working", "idle")], [live("new")]).size, 0);
  assert.deepEqual([...predecessors(ran("old", 0, MIN), [live("new")])], [["new", ["old"]]]);
});

test("predecessors with closed: a chain of closed terminals is headed by its newest, oldest first", () => {
  const lines = [...ran("k1", 0, MIN), ...ran("k2", 2 * MIN, 3 * MIN), ...ran("k3", 3 * MIN, 5 * MIN)];
  assert.deepEqual([...predecessors(lines, [], { closed: true })], [["k3", ["k1", "k2"]]]);
  assert.equal(predecessors(lines, []).size, 0, "without closed, only live agents head a chain");
});

test("predecessors with closed: the live chains are unchanged; what a live chain stops at heads its own", () => {
  // a and b overlap: the live chain takes nothing; b, then a, head chains of their own, k0 joins a.
  const lines = [...ran("k0", 0, MIN), st(2 * MIN, "a", null, "working"), st(3 * MIN, "b", null, "idle"),
    st(4 * MIN, "a", "working", null), st(5 * MIN, "b", "idle", null), st(6 * MIN, "new", null, "working")];
  assert.equal(predecessors(lines, [live("new")]).size, 0);
  assert.deepEqual([...predecessors(lines, [live("new")], { closed: true })], [["a", ["k0"]]]);
  // A live chain is the same with or without closed.
  const chain = [...ran("k1", 0, MIN), ...ran("k2", 2 * MIN, 3 * MIN), st(6 * MIN, "k4", null, "idle")];
  assert.deepEqual([...predecessors(chain, [live("k4")], { closed: true })], [...predecessors(chain, [live("k4")])]);
});

test("predecessors with closed: sub-agents, the program's name and other names never join", () => {
  for (const over of [{ sub: true }, { tab: "claude-code" }]) {
    const lines = [...ran("k1", 0, MIN, over), ...ran("k2", 2 * MIN, 3 * MIN, over)];
    assert.equal(predecessors(lines, [], { closed: true }).size, 0, JSON.stringify(over));
  }
  const lines = [...ran("k1", 0, MIN), ...ran("k2", 2 * MIN, 3 * MIN, { tab: "web" })];
  assert.equal(predecessors(lines, [], { closed: true }).size, 0);
});

// ---- after you were away ----

// Left at 10 min, back at 70 min. Each agent has its own name so the restart rule leaves it alone.
const LEFT = 10 * MIN, BACK = 70 * MIN;
const named = (k) => ({ tab: k });
const at = (ts, k, from, to) => st(ts, k, from, to, named(k));
const only = (c) => Object.fromEntries(["blocked", "done", "working", "idle", "appeared", "gone", "restarted"]
  .map((w) => [w, c[w]]).filter(([, keys]) => keys.length));

test("awayChanges: each agent by its status at left and at back", () => {
  const lines = [
    { v: 1, t: "start", ts: 0 },
    at(0, "api", null, "working"), at(0, "web", null, "working"), at(0, "docs", null, "done"),
    at(0, "lint", null, "working"), at(0, "ops", null, "blocked"), at(0, "db", null, "working"),
    at(20 * MIN, "api", "working", "blocked"),
    at(30 * MIN, "web", "working", "done"),
    at(40 * MIN, "lint", "working", "idle"),
    at(45 * MIN, "ops", "blocked", "working"),
    at(50 * MIN, "db", "working", null),
    at(55 * MIN, "ui", null, "working"),
    at(80 * MIN, "docs", "done", "idle"),
  ];
  const items = ["api", "web", "docs", "lint", "ops", "ui"].map((k) => live(k, named(k)));
  assert.deepEqual(only(awayChanges(lines, items, LEFT, BACK)), {
    blocked: ["api"], done: ["web"], working: ["ops"], idle: ["lint"], appeared: ["ui"], gone: ["db"],
  });
});

test("awayChanges: done before leaving and still done is no change; done while away and still done is", () => {
  const lines = [at(0, "api", null, "done"), at(0, "web", null, "working"), at(30 * MIN, "web", "working", "done")];
  assert.deepEqual(awayChanges(lines, [], LEFT, BACK).done, ["web"]);
});

test("awayChanges: a status that ended where it began is no change", () => {
  const lines = [at(0, "api", null, "working"), at(20 * MIN, "api", "working", "blocked"), at(30 * MIN, "api", "blocked", "working")];
  assert.deepEqual(only(awayChanges(lines, [live("api", named("api"))], LEFT, BACK)), {});
});

test("awayChanges: a start inside the stretch re-introduces nobody; who is missing after it is gone", () => {
  const lines = [
    { v: 1, t: "start", ts: 0 }, at(0, "api", null, "working"), at(0, "web", null, "working"), at(0, "db", null, "idle"),
    { v: 1, t: "start", ts: 60 * MIN }, at(60 * MIN, "api", null, "working"), at(60 * MIN, "web", null, "blocked"),
  ];
  const items = [live("api", named("api")), live("web", named("web"))];
  assert.deepEqual(only(awayChanges(lines, items, LEFT, BACK)), { blocked: ["web"], gone: ["db"] });
});

test("awayChanges: a restart while away counts once: blocked or done by its status, else restarted; never a gone and a new", () => {
  const lines = [at(0, "old", null, "working"), at(20 * MIN, "old", "working", null), at(30 * MIN, "new", null, "blocked")];
  const lines2 = lines.map((l) => ({ ...l, tab: "api" }));
  // Blocked at the return: it needs you, so it counts as blocked and not as restarted.
  assert.deepEqual(only(awayChanges(lines2, [live("new")], LEFT, BACK)), { blocked: ["new"] });
  const working = lines2.map((l) => (l.k === "new" ? { ...l, to: "working" } : l));
  assert.deepEqual(only(awayChanges(working, [live("new")], LEFT, BACK)), { restarted: ["new"] });
  const done = [...lines2, { ...lines2[2], ts: 40 * MIN, from: "blocked", to: "done" }];
  assert.deepEqual(only(awayChanges(done, [live("new")], LEFT, BACK)), { done: ["new"] });
  // Its earlier terminal ended before you left: the new one is new.
  const early = [st(0, "old", null, "working"), st(5 * MIN, "old", "working", null), st(30 * MIN, "new", null, "working")];
  assert.deepEqual(only(awayChanges(early, [live("new")], LEFT, BACK)), { appeared: ["new"] });
});

test("awayChanges: sub-agents are not counted", () => {
  const lines = [at(0, "api", null, "working"), st(20 * MIN, "s1", null, "blocked", { sub: true }), at(30 * MIN, "api", "working", "done")];
  assert.deepEqual(only(awayChanges(lines, [live("api", named("api")), live("s1", { sub: true })], LEFT, BACK)), { done: ["api"] });
});

test("awayChanges: lines after back are not read; each kind oldest change first; gone agents keep their last label", () => {
  const lines = [
    at(0, "api", null, "working"), at(0, "web", null, "working"), at(0, "db", null, "working"),
    at(40 * MIN, "web", "working", "blocked"), at(50 * MIN, "api", "working", "blocked"),
    st(55 * MIN, "db", "working", null, { tab: "store", space: "data" }),
    at(75 * MIN, "web", "blocked", "working"),
  ];
  const got = awayChanges(lines, [live("api", named("api")), live("web", named("web"))], LEFT, BACK);
  assert.deepEqual(got.blocked, ["web", "api"]);
  assert.deepEqual(got.gone, ["db"]);
  assert.deepEqual(got.labels.get("db"), { tab: "store", spaceName: "data" });
});

test("awayChanges: a stretch older than the loaded lines reads from the earliest loaded state", () => {
  const lines = [at(30 * MIN, "api", "working", "working"), at(30 * MIN, "web", "idle", "idle"), at(40 * MIN, "api", "working", "blocked")];
  assert.deepEqual(only(awayChanges(lines, [], LEFT, BACK)), { blocked: ["api"] });
  assert.deepEqual(only(awayChanges([], [], LEFT, BACK)), {});
});

// The step's state: {seen, sign}, the last sample with Herdr in front and the last sign of the person.
const S = (seen, sign = seen) => ({ seen, sign });

test("awayStep: a stretch of 10 minutes without an active sample is an away; shorter is not", () => {
  assert.equal(AWAY_MS, 10 * MIN);
  assert.deepEqual(awayStep(null, null, true, null, 1000), { state: S(1000), strip: null, found: false });
  assert.deepEqual(awayStep(S(0), null, false, null, 30 * MIN), { state: S(0), strip: null, found: false }, "inactive: nothing yet");
  assert.deepEqual(awayStep(S(0), null, true, null, 9 * MIN), { state: S(9 * MIN, 0), strip: null, found: false });
  assert.deepEqual(awayStep(S(0), null, true, null, 10 * MIN), { state: S(10 * MIN), strip: { left: 0, back: 10 * MIN }, found: true });
});

test("awayStep: with active unknown only a gap between samples is an away", () => {
  assert.deepEqual(awayStep(S(0), null, null, null, 5000), { state: S(5000, 0), strip: null, found: false });
  assert.deepEqual(awayStep(S(0), null, null, null, 12 * MIN).strip, { left: 0, back: 12 * MIN });
});

test("awayStep: the strip lasts 15 minutes after back; a newer away replaces it", () => {
  assert.equal(AWAY_SHOWN_MS, 15 * MIN);
  const strip = { left: 0, back: 20 * MIN };
  assert.deepEqual(awayStep(S(20 * MIN), strip, false, null, 34 * MIN).strip, strip);
  assert.equal(awayStep(S(34 * MIN), strip, true, null, 35 * MIN).strip, null);
  assert.deepEqual(awayStep(S(20 * MIN), strip, true, null, 31 * MIN).strip, { left: 20 * MIN, back: 31 * MIN });
  // A clock that went back: what was seen is in the future, so it starts over.
  assert.deepEqual(awayStep(S(50 * MIN), null, true, null, 40 * MIN), { state: S(40 * MIN), strip: null, found: false });
});

test("awayStep: a strip held (shown on the timeline) outlives its 15 minutes; once let go it ends at the next step", () => {
  const strip = { left: 0, back: 20 * MIN };
  assert.deepEqual(awayStep(S(34 * MIN), strip, true, null, 35 * MIN, true).strip, strip);
  assert.deepEqual(awayStep(S(80 * MIN), strip, true, null, 80 * MIN + 5000, true).strip, strip);
  assert.deepEqual(awayStep(S(80 * MIN), strip, false, null, 81 * MIN, true).strip, strip, "not in front: still held");
  assert.equal(awayStep(S(80 * MIN), strip, true, null, 80 * MIN + 5000, false).strip, null);
  // A newer stretch still replaces a held one.
  assert.deepEqual(awayStep(S(40 * MIN), strip, true, null, 52 * MIN, true).strip, { left: 40 * MIN, back: 52 * MIN });
  // A strip from the future is never held.
  assert.equal(awayStep(S(10 * MIN), strip, true, null, 10 * MIN + 5000, true).strip, null);
});

test("awayStep: in front with signs of the person, nothing; no sign for 29 minutes, nothing", () => {
  assert.equal(QUIET_MS, 30 * MIN);
  let state = S(0);
  for (let t = 1; t <= 60; t++) {
    const step = awayStep(state, null, true, t * MIN - 1000, t * MIN);
    assert.equal(step.found, false);
    state = step.state;
  }
  assert.deepEqual(state, S(60 * MIN, 60 * MIN - 1000));
  state = S(0);
  for (let t = 1; t <= 29; t++) state = awayStep(state, null, true, null, t * MIN).state;
  assert.deepEqual(state, S(29 * MIN, 0), "the last sign stays");
  const step = awayStep(state, null, true, 29 * MIN, 29 * MIN);
  assert.deepEqual(step, { state: S(29 * MIN), strip: null, found: false }, "a sign under 30 minutes after the last ends nothing");
});

test("awayStep: in front 30 minutes or more without a sign, then a sign: a quiet stretch from the last sign to it", () => {
  let state = S(0, 0);
  for (let t = 1; t <= 45; t++) state = awayStep(state, null, true, null, t * MIN).state;
  const sign = 45 * MIN + 2000;
  const step = awayStep(state, null, true, sign, 45 * MIN + 5000);
  assert.deepEqual(step, { state: S(45 * MIN + 5000, sign), strip: { left: 0, back: sign, quiet: true }, found: true });
  // Exactly 30 minutes is quiet.
  assert.deepEqual(awayStep(S(30 * MIN, 0), null, true, 30 * MIN, 30 * MIN).strip, { left: 0, back: 30 * MIN, quiet: true });
  // A newer quiet stretch replaces a shown away.
  const shown = { left: 0, back: 20 * MIN };
  assert.deepEqual(awayStep(S(30 * MIN, 0), shown, true, 30 * MIN, 30 * MIN).strip, { left: 0, back: 30 * MIN, quiet: true });
});

test("awayStep: not in front 10 minutes is an away as before, and the return is a sign", () => {
  let state = S(0, 0);
  for (let t = 1; t <= 5; t++) state = awayStep(state, null, true, t * MIN, t * MIN).state;
  for (let t = 6; t <= 20; t++) state = awayStep(state, null, false, null, t * MIN).state;
  const step = awayStep(state, null, true, null, 21 * MIN);
  assert.deepEqual(step, { state: S(21 * MIN), strip: { left: 5 * MIN, back: 21 * MIN }, found: true });
});

test("awayStep: quiet 30 minutes or more, then not in front 10: one away from the last sign; quiet less, from the last sample in front", () => {
  let state = S(0, 0);
  for (let t = 1; t <= 40; t++) state = awayStep(state, null, true, null, t * MIN).state;
  for (let t = 41; t <= 55; t++) state = awayStep(state, null, false, null, t * MIN).state;
  assert.deepEqual(awayStep(state, null, true, 56 * MIN, 56 * MIN).strip, { left: 0, back: 56 * MIN }, "away, not quiet");
  state = S(0, 0);
  for (let t = 1; t <= 20; t++) state = awayStep(state, null, true, null, t * MIN).state;
  for (let t = 21; t <= 35; t++) state = awayStep(state, null, false, null, t * MIN).state;
  assert.deepEqual(awayStep(state, null, true, null, 36 * MIN).strip, { left: 20 * MIN, back: 36 * MIN });
  // Quiet 30 minutes, then not in front under 10, then a sign: still quiet, from the last sign.
  state = S(0, 0);
  for (let t = 1; t <= 30; t++) state = awayStep(state, null, true, null, t * MIN).state;
  for (let t = 31; t <= 35; t++) state = awayStep(state, null, false, null, t * MIN).state;
  assert.deepEqual(awayStep(state, null, true, 36 * MIN, 36 * MIN).strip, { left: 0, back: 36 * MIN, quiet: true });
});

test("awayStep: a sign while not in front is ignored", () => {
  let state = S(0, 0);
  for (let t = 1; t <= 31; t++) state = awayStep(state, null, true, null, t * MIN).state;
  const step = awayStep(state, null, false, 32 * MIN, 32 * MIN);
  assert.deepEqual(step, { state: S(31 * MIN, 0), strip: null, found: false });
});

test("awayStep: a clock that went back makes no stretch; a sign in the future counts as now", () => {
  assert.deepEqual(awayStep(S(50 * MIN, 50 * MIN), null, true, 40 * MIN, 40 * MIN), { state: S(40 * MIN), strip: null, found: false });
  assert.deepEqual(awayStep(S(50 * MIN, 50 * MIN), null, true, null, 40 * MIN), { state: S(40 * MIN), strip: null, found: false });
  assert.deepEqual(awayStep(S(40 * MIN, 0), null, true, 99 * MIN, 41 * MIN).strip, { left: 0, back: 41 * MIN, quiet: true });
  // A sign older than the last one ends nothing and moves nothing back.
  assert.deepEqual(awayStep(S(40 * MIN, 39 * MIN), null, true, 2 * MIN, 41 * MIN), { state: S(41 * MIN, 39 * MIN), strip: null, found: false });
});

test("awayStep: the first sample ever makes no stretch, whatever sign it brings, and is the first sign", () => {
  assert.deepEqual(awayStep(null, null, true, 5000, 90 * MIN), { state: S(90 * MIN), strip: null, found: false });
  assert.deepEqual(awayStep(null, null, true, null, 90 * MIN), { state: S(90 * MIN), strip: null, found: false });
  assert.deepEqual(awayStep({ seen: null, sign: null }, null, null, null, 90 * MIN).found, false);
  assert.deepEqual(awayStep(null, null, false, null, 90 * MIN), { state: S(null), strip: null, found: false });
});

test("awayStep: a reload mid-stretch goes on from the state kept", () => {
  // Kept 20 minutes into a quiet stretch; the copy starts again 2 minutes later.
  const kept = S(20 * MIN, 0);
  let state = awayStep(kept, null, true, null, 22 * MIN).state;
  assert.deepEqual(state, S(22 * MIN, 0));
  for (let t = 23; t <= 34; t++) state = awayStep(state, null, true, null, t * MIN).state;
  assert.deepEqual(awayStep(state, null, true, 34 * MIN, 34 * MIN).strip, { left: 0, back: 34 * MIN, quiet: true });
});

test("readAway: a kept stretch is read back only when whole, at least 10 minutes and shown under 15 minutes ago", () => {
  const now = 100 * MIN;
  assert.deepEqual(readAway(JSON.stringify({ left: 50 * MIN, back: 90 * MIN }), now), { left: 50 * MIN, back: 90 * MIN });
  for (const bad of [null, "", "x", "[]", "{}", JSON.stringify({ left: 85 * MIN, back: 90 * MIN }),
    JSON.stringify({ left: 50 * MIN, back: 85 * MIN }), JSON.stringify({ left: 50 * MIN, back: 101 * MIN }),
    JSON.stringify({ left: "1", back: 90 * MIN })]) {
    assert.equal(readAway(bad, now), null, String(bad));
  }
});

test("readAway: a quiet stretch is read back with its mark, only when 30 minutes or more", () => {
  const now = 100 * MIN;
  assert.deepEqual(readAway(JSON.stringify({ left: 50 * MIN, back: 90 * MIN, quiet: true }), now), { left: 50 * MIN, back: 90 * MIN, quiet: true });
  for (const bad of [{ left: 70 * MIN, back: 90 * MIN, quiet: true }, { left: 50 * MIN, back: 90 * MIN, quiet: "yes" },
    { left: 50 * MIN, back: 90 * MIN, quiet: false }]) {
    assert.equal(readAway(JSON.stringify(bad), now), null, JSON.stringify(bad));
  }
});

test("awayChanges given the timeline's chains (predecessors with closed) counts as with its own", () => {
  const lines = [st(0, "old", null, "working"), st(20 * MIN, "old", "working", null), st(30 * MIN, "new", null, "working"),
    st(0, "c1", null, "working", { tab: "web" }), st(15 * MIN, "c1", "working", null, { tab: "web" }),
    st(35 * MIN, "c2", null, "blocked", { tab: "web" })];
  const items = [live("new")];
  const chains = predecessors(lines, items, { closed: true });
  assert.ok(chains.has("c2"), "a closed head is in the map");
  assert.deepEqual(awayChanges(lines, items, LEFT, BACK, chains), awayChanges(lines, items, LEFT, BACK));
});
