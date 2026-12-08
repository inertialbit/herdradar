import { test } from "node:test";
import assert from "node:assert/strict";
import { parseEvents, STALE_MS } from "../mods/herdradar/inbox.js";
import { workSpans, clashes, handoffs, messages, areasOf, liveTracks, liveTracksSteps } from "../mods/herdradar/tracks.js";
import { CHUNK, meter } from "../mods/herdradar/slices.js";

const MIN = 60000;
const HOUR = 60 * MIN;
let n = 0;
const work = (ts, agent, area, over = {}) => ({ v: 1, id: `w${n++}`, ts, kind: "work", agent, area, ...over });
const beat = (ts) => ({ v: 1, id: `b${n++}`, ts, kind: "beat" });
const handoff = (ts, from, to, area, over = {}) => ({ v: 1, id: `h${n++}`, ts, kind: "handoff", from, to, area, ...over });
const clash = (ts, agents, area, firstTs, lastTs) => ({ v: 1, id: `c${n++}`, ts, kind: "clash", agents, area, firstTs, lastTs });
const msg = (ts, from, to, type, over = {}) => ({ v: 1, id: `m${n++}`, ts, kind: "msg", from, to, type, ...over });
const provider = (events, over = {}) => ({ name: "tracker", priority: 50, events, ...over });
// A running provider: a beat every 5 minutes over [from, to].
const beats = (from, to) => {
  const out = [];
  for (let ts = from; ts <= to; ts += 5 * MIN) out.push(beat(ts));
  return out;
};
const span = (from, to, area) => ({ from, to, area });
const lanesOf = (map) => Object.fromEntries(map);

// ---- workSpans ----

test("a work span runs to the next work line of the same agent, which starts the next span", () => {
  const events = [work(0, "t1", "api"), work(10 * MIN, "t1", "web-app")];
  const got = workSpans([provider(events)], 0, 14 * MIN, 14 * MIN);
  assert.deepEqual(lanesOf(got), { t1: [{ sub: null, spans: [span(0, 10 * MIN, "api"), span(10 * MIN, 14 * MIN, "web-app")] }] });
});

test("a null area ends the span and starts none", () => {
  const events = [work(0, "t1", "api"), work(5 * MIN, "t1", null), ...beats(0, 30 * MIN)];
  assert.deepEqual(lanesOf(workSpans([provider(events)], 0, 30 * MIN, 30 * MIN)), { t1: [{ sub: null, spans: [span(0, 5 * MIN, "api")] }] });
});

test("silence ends open spans 15 minutes after the provider's last line, whatever its kind", () => {
  const events = [work(0, "t1", "api"), msg(10 * MIN, "t1", "t2", "request"), work(60 * MIN, "t2", "billing")];
  const got = workSpans([provider(events)], 0, 2 * HOUR, 2 * HOUR);
  assert.deepEqual(lanesOf(got), {
    t1: [{ sub: null, spans: [span(0, 10 * MIN + STALE_MS, "api")] }],
    t2: [{ sub: null, spans: [span(60 * MIN, 60 * MIN + STALE_MS, "billing")] }],
  });
});

test("a silence ends spans for good: the next line does not bring the old span back", () => {
  const events = [work(0, "t1", "api"), beat(40 * MIN)];
  assert.deepEqual(lanesOf(workSpans([provider(events)], 0, 45 * MIN, 45 * MIN)), { t1: [{ sub: null, spans: [span(0, STALE_MS, "api")] }] });
});

test("a restated span continues as one span", () => {
  const events = [work(0, "t1", "api"), work(5 * MIN, "t1", "api"), work(10 * MIN, "t1", "api")];
  assert.deepEqual(lanesOf(workSpans([provider(events)], 0, 12 * MIN, 12 * MIN)), { t1: [{ sub: null, spans: [span(0, 12 * MIN, "api")] }] });
});

test("subs get their own lanes after the agent's own, in order of first appearance", () => {
  const events = [
    work(0, "t1", "docs-site", { sub: "s2" }),
    work(MIN, "t1", "api", { sub: "s1" }),
    work(2 * MIN, "t1", "api"),
    work(3 * MIN, "t1", null, { sub: "s2" }),
  ];
  const got = workSpans([provider(events)], 0, 4 * MIN, 4 * MIN);
  assert.deepEqual(got.get("t1"), [
    { sub: null, spans: [span(2 * MIN, 4 * MIN, "api")] },
    { sub: "s2", spans: [span(0, 3 * MIN, "docs-site")] },
    { sub: "s1", spans: [span(MIN, 4 * MIN, "api")] },
  ]);
});

test("sub lanes keep the order of their first work line, however the window clips them", () => {
  const events = [work(0, "t1", "api", { sub: "s2" }), work(MIN, "t1", "api", { sub: "s1" })];
  const got = workSpans([provider(events)], 5 * MIN, 10 * MIN, 10 * MIN);
  assert.deepEqual(got.get("t1").map((l) => [l.sub, l.spans[0].from]), [["s2", 5 * MIN], ["s1", 5 * MIN]]);
  // The same first moment: by sub id.
  const tied = workSpans([provider([work(0, "t1", "api", { sub: "s2" }), work(0, "t1", "api", { sub: "s1" })])], 0, MIN, MIN);
  assert.deepEqual(tied.get("t1").map((l) => l.sub), ["s1", "s2"]);
});

test("spans are clipped to the window; a span that ended before it is dropped", () => {
  const events = [work(0, "t1", "api"), work(10 * MIN, "t2", "web-app"), work(12 * MIN, "t1", "billing"), work(20 * MIN, "t2", null)];
  const got = workSpans([provider(events)], 11 * MIN, 15 * MIN, 25 * MIN);
  assert.deepEqual(lanesOf(got), {
    t1: [{ sub: null, spans: [span(11 * MIN, 12 * MIN, "api"), span(12 * MIN, 15 * MIN, "billing")] }],
    t2: [{ sub: null, spans: [span(11 * MIN, 15 * MIN, "web-app")] }],
  });
  assert.deepEqual(lanesOf(workSpans([provider([work(0, "t1", "api"), work(MIN, "t1", null)])], 5 * MIN, 9 * MIN, 9 * MIN)), {});
});

test("work lines dated after now are ignored and keep nothing fresh", () => {
  const events = [work(0, "t1", "api"), work(30 * MIN, "t1", "billing")];
  assert.deepEqual(lanesOf(workSpans([provider(events)], 0, 20 * MIN, 20 * MIN)), { t1: [{ sub: null, spans: [span(0, STALE_MS, "api")] }] });
});

test("between providers each lane goes to the strongest that speaks for it in the window", () => {
  // Strong: t1's own lane in the window; s1 ended before it; t2 in a span that began before it.
  const strong = provider([work(0, "t1", "web-app", { sub: "s1" }), work(3 * MIN, "t1", null, { sub: "s1" }), work(MIN, "t2", "api"), work(10 * MIN, "t1", "api")], { name: "tracks", priority: 80 });
  const weak = provider([work(0, "t1", "billing"), work(0, "t1", "docs-site", { sub: "s1" }), work(6 * MIN, "t2", "billing"), work(0, "t3", "billing")], { name: "tracker", priority: 10 });
  const got = workSpans([weak, strong], 5 * MIN, 12 * MIN, 12 * MIN);
  assert.deepEqual(lanesOf(got), {
    t1: [{ sub: null, spans: [span(10 * MIN, 12 * MIN, "api")] }, { sub: "s1", spans: [span(5 * MIN, 12 * MIN, "docs-site")] }],
    t2: [{ sub: null, spans: [span(5 * MIN, 12 * MIN, "api")] }],
    t3: [{ sub: null, spans: [span(5 * MIN, 12 * MIN, "billing")] }],
  });
});

test("a strongest provider whose only word in the window is null keeps the lane empty", () => {
  const strong = provider([work(6 * MIN, "t1", null)], { name: "tracks", priority: 80 });
  const weak = provider([work(0, "t1", "billing")], { priority: 10 });
  assert.deepEqual(lanesOf(workSpans([weak, strong], 5 * MIN, 12 * MIN, 12 * MIN)), {});
  // Before its line the strong provider says nothing, and the weak one shows.
  assert.deepEqual(lanesOf(workSpans([weak, strong], 0, 5 * MIN, 12 * MIN)), { t1: [{ sub: null, spans: [span(0, 5 * MIN, "billing")] }] });
});

test("equal priorities: the name that sorts first wins the lane", () => {
  const a = provider([work(0, "t1", "api")], { name: "tracker" });
  const b = provider([work(0, "t1", "billing")], { name: "tracks" });
  for (const order of [[a, b], [b, a]]) {
    assert.deepEqual(workSpans(order, 0, MIN, MIN).get("t1"), [{ sub: null, spans: [span(0, MIN, "api")] }]);
  }
});

test("parsed through the reader: the 65th area and the 17th sub never reach a lane", () => {
  const lines = [];
  for (let i = 0; i < 65; i++) lines.push(work(i * MIN, "t1", `area-${i}`));
  for (let i = 0; i < 17; i++) lines.push(work(65 * MIN + i, "t2", "area-0", { sub: `s${i}` }));
  const { events, bad } = parseEvents(lines.map((e) => JSON.stringify(e)).join("\n"), ["activity"]);
  assert.equal(bad, 2);
  const got = workSpans([provider(events)], 0, 70 * MIN, 70 * MIN);
  assert.ok(!got.get("t1")[0].spans.some((s) => s.area === "area-64"));
  assert.deepEqual(got.get("t1")[0].spans.at(-1), span(63 * MIN, 70 * MIN, "area-63"));
  assert.deepEqual(got.get("t2").map((l) => l.sub), Array.from({ length: 16 }, (_, i) => `s${i}`));
});

test("workSpans stays linear: two thousand lines a day for four days and sixteen subs", () => {
  const events = [];
  for (let i = 0; i < 8000; i++) events.push(work(i * 43000, `t${i % 20}`, `area-${i % 50}`, i % 3 ? { sub: `s${i % 16}` } : {}));
  const t = performance.now();
  workSpans([provider(events)], 0, 8000 * 43000, 8000 * 43000);
  assert.ok(performance.now() - t < 500);
});

// ---- clashes, handoffs, messages ----

test("clashes of the same pair and area, in either order, merge while their spans overlap or touch", () => {
  const events = [
    clash(10 * MIN, ["t1", "t2"], "api", 2 * MIN, 10 * MIN),
    clash(14 * MIN, ["t2", "t1"], "api", 10 * MIN, 14 * MIN), // touches: merged
    clash(16 * MIN, ["t1", "t2"], "api", 2 * MIN, 16 * MIN), // the same start, later: extends
    clash(30 * MIN, ["t2", "t1"], "api", 20 * MIN, 30 * MIN), // a gap: its own entry
    clash(12 * MIN, ["t2", "t1"], "billing", 11 * MIN, 12 * MIN),
    clash(5 * MIN, ["t1", "t3"], "api", MIN, 5 * MIN),
  ];
  assert.deepEqual(clashes([provider(events)], 0, HOUR), [
    { agents: ["t1", "t3"], area: "api", from: MIN, to: 5 * MIN },
    { agents: ["t1", "t2"], area: "api", from: 2 * MIN, to: 16 * MIN },
    { agents: ["t1", "t2"], area: "billing", from: 11 * MIN, to: 12 * MIN },
    { agents: ["t1", "t2"], area: "api", from: 20 * MIN, to: 30 * MIN },
  ]);
});

test("two clashes days apart stay two entries, whatever order they were written in", () => {
  const DAY = 24 * HOUR;
  const events = [clash(5 * DAY + MIN, ["t1", "t2"], "api", 5 * DAY, 5 * DAY + MIN), clash(MIN, ["t2", "t1"], "api", 0, MIN)];
  assert.deepEqual(clashes([provider(events)], 0, 6 * DAY), [
    { agents: ["t1", "t2"], area: "api", from: 0, to: MIN },
    { agents: ["t1", "t2"], area: "api", from: 5 * DAY, to: 5 * DAY + MIN },
  ]);
});

test("no zero-length clash comes out of clipping; a moment's clash inside the window is kept", () => {
  const events = [clash(5 * MIN, ["t1", "t2"], "api", 0, 5 * MIN), clash(7 * MIN, ["t3", "t4"], "api", 7 * MIN, 7 * MIN)];
  assert.deepEqual(clashes([provider(events)], 5 * MIN, 10 * MIN), [{ agents: ["t3", "t4"], area: "api", from: 7 * MIN, to: 7 * MIN }]);
});

test("clashes are clipped to the window; one dated after now is ignored", () => {
  const events = [clash(10 * MIN, ["t1", "t2"], "api", 0, 10 * MIN), clash(50 * MIN, ["t1", "t2"], "api", 0, 50 * MIN), clash(MIN, ["t3", "t4"], "api", 0, MIN)];
  assert.deepEqual(clashes([provider(events)], 5 * MIN, 20 * MIN), [{ agents: ["t1", "t2"], area: "api", from: 5 * MIN, to: 10 * MIN }]);
});

test("handoffs: windowed, sorted by time, subs null when not given; later than now ignored", () => {
  const a = provider([handoff(3 * MIN, "t1", "t2", "api", { fromSub: "s1", toSub: "s2" }), handoff(MIN, "t2", "t3", "web-app"), handoff(30 * MIN, "t1", "t3", "api")]);
  const b = provider([handoff(2 * MIN, "t3", "t1", "billing"), handoff(0, "t3", "t1", "billing")], { name: "tracks" });
  assert.deepEqual(handoffs([a, b], MIN, 10 * MIN), [
    { ts: MIN, from: "t2", to: "t3", area: "web-app", fromSub: null, toSub: null },
    { ts: 2 * MIN, from: "t3", to: "t1", area: "billing", fromSub: null, toSub: null },
    { ts: 3 * MIN, from: "t1", to: "t2", area: "api", fromSub: "s1", toSub: "s2" },
  ]);
});

test("messages: windowed, sorted by time, with type and subs; later than now ignored", () => {
  const p = provider([msg(4 * MIN, "t2", "t1", "reply", { re: "m-1" }), msg(2 * MIN, "t1", "t2", "request", { fromSub: "s1" }), msg(0, "t1", "t3", "relay"), msg(11 * MIN, "t1", "t3", "relay")]);
  assert.deepEqual(messages([p], MIN, 10 * MIN), [
    { ts: 2 * MIN, from: "t1", to: "t2", type: "request", fromSub: "s1", toSub: null },
    { ts: 4 * MIN, from: "t2", to: "t1", type: "reply", fromSub: null, toSub: null },
  ]);
});

test("the track functions skip attention lines and change nothing they were given", () => {
  const events = [{ v: 1, id: "s1", ts: 0, kind: "state", agent: "t1", to: "working" }, work(0, "t1", "api"), msg(MIN, "t1", "t2", "request")];
  const before = JSON.stringify(events);
  workSpans([provider(events)], 0, 2 * MIN, 2 * MIN);
  clashes([provider(events)], 0, 2 * MIN);
  handoffs([provider(events)], 0, 2 * MIN);
  assert.equal(messages([provider(events)], 0, 2 * MIN).length, 1);
  assert.equal(JSON.stringify(events), before);
});

// ---- areasOf, liveTracks ----

test("areasOf: the distinct areas of lanes, clashes and handoffs, sorted", () => {
  const lanes = new Map([["t1", [{ sub: null, spans: [span(0, 1, "web-app"), span(1, 2, "api")] }, { sub: "s1", spans: [span(0, 1, "api")] }]]]);
  const clashList = [{ agents: ["t1", "t2"], area: "docs-site", from: 0, to: 1 }];
  const handoffList = [{ ts: 0, from: "t1", to: "t2", area: "billing", fromSub: null, toSub: null }, { ts: 1, from: "t1", to: "t2", area: "api", fromSub: null, toSub: null }];
  assert.deepEqual(areasOf(lanes, clashList, handoffList), ["api", "billing", "docs-site", "web-app"]);
  assert.deepEqual(areasOf(new Map(), [], []), []);
});

test("liveTracks keeps only live agents: a pair is kept only when both are live", () => {
  const p = provider([
    work(0, "t1", "api"), work(0, "t9", "billing"),
    clash(MIN, ["t1", "t2"], "api", 0, MIN), clash(MIN, ["t1", "t9"], "docs-site", 0, MIN),
    handoff(MIN, "t1", "t2", "api"), handoff(2 * MIN, "t9", "t1", "web-app"),
    msg(MIN, "t2", "t1", "request"), msg(2 * MIN, "t1", "t9", "reply"),
  ]);
  const got = liveTracks([p], new Set(["t1", "t2"]), 0, 3 * MIN);
  assert.deepEqual(lanesOf(got.lanes), { t1: [{ sub: null, spans: [span(0, 3 * MIN, "api")] }] });
  assert.deepEqual(got.clashList, [{ agents: ["t1", "t2"], area: "api", from: 0, to: MIN }]);
  assert.deepEqual(got.handoffList, [{ ts: MIN, from: "t1", to: "t2", area: "api", fromSub: null, toSub: null }]);
  assert.deepEqual(got.msgList, [{ ts: MIN, from: "t2", to: "t1", type: "request", fromSub: null, toSub: null }]);
  assert.deepEqual(got.areas, ["api"]);
});

test("a busy provider's tracks are worked out a chunk of events at a time, and give what the whole pass gives", () => {
  const now = 1800000000000, from = now - 24 * HOUR;
  const keys = Array.from({ length: 12 }, (_, i) => `t${i}`);
  const areas = ["api", "web", "docs", "deploy", "infra", "notes", "lint", "scheduler"];
  let seed = 31;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const one = (list) => list[Math.floor(rnd() * list.length)];
  const two = () => {
    const a = Math.floor(rnd() * 12);
    return [keys[a], keys[(a + 1 + Math.floor(rnd() * 11)) % 12]];
  };
  const events = [];
  for (let i = 0; i < 30000; i++) {
    // Not quite in time order, as two writers leave a file.
    const ts = from + i * 2880 + (i % 7 === 0 ? -9000 : 0);
    const r = rnd();
    if (r < 0.5) events.push(work(ts, one(keys), one(areas), rnd() < 0.5 ? { sub: `s${Math.floor(rnd() * 4)}` } : {}));
    else if (r < 0.65) events.push(clash(ts, two(), one(areas), ts - Math.floor(rnd() * 600000), ts));
    else if (r < 0.85) events.push(handoff(ts, ...two(), one(areas)));
    else events.push(msg(ts, ...two(), "request"));
  }
  const providers = [provider(events)];
  const live = new Set(keys.slice(0, 10));
  const steps = liveTracksSteps(providers, live, from, now);
  let most = 0, n = 0, r;
  do {
    meter.spent = 0;
    r = steps.next();
    most = Math.max(most, meter.spent);
    n++;
  } while (!r.done);
  assert.ok(most <= 2 * CHUNK, `${most} units in one step`);
  assert.ok(n > 100, `${n} steps`);
  assert.deepEqual(r.value, liveTracks(providers, live, from, now));
  assert.ok(r.value.lanes.size === 10 && r.value.clashList.length > 100 && r.value.handoffList.length > 1000 && r.value.msgList.length > 1000);
  assert.deepEqual(r.value.handoffList.map((h) => h.ts), r.value.handoffList.map((h) => h.ts).sort((a, b) => a - b));
});
