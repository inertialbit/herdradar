import { test } from "node:test";
import assert from "node:assert/strict";
import {
  layoutTimeline, layoutTimelineSteps, drawUnits, COARSE_STEP, groupEdges, statusTally, runsFromTally, areaColors, readCollapsedGroups, toggleCollapsedGroup, loadReach, windowStart, MAX_LANES, LEGEND_MAX, MAX_COLLAPSED_GROUPS, spaceNumbers, spaceMarks, spaceLetter, markFill, assignColors, MARK_PALETTE,
} from "../mods/herdradar/timeline.js";
import { duration } from "../mods/herdradar/words.js";
import { predecessors } from "../mods/herdradar/history.js";
import { advance, finish, meter, CHUNK } from "../mods/herdradar/slices.js";
import { RANK } from "../mods/herdradar/model.js";

const MIN = 60000;
const at = (h, m = 0, d = 10) => new Date(2026, 5, d, h, m).getTime();
const item = (over = {}) => ({
  key: "a1", space: "sp1", spaceName: "atlas", tab: "api", app: "claude-code",
  status: "working", sub: false, parent: null, ...over,
});
const st = (ts, k, from, to) => ({
  v: 1, t: "st", ts, k, space: "atlas", tab: "api", app: "claude-code", sub: false, from, to,
});
const start = (ts) => ({ v: 1, t: "start", ts });
const rows = (r) => r.groups.flatMap((g) => g.rows);

test("1h window runs 13:30 to 14:30 with quarter-hour ticks", () => {
  const r = layoutTimeline([], [], { window: "1h", groupBy: "space" }, at(14, 30));
  assert.equal(r.from, at(13, 30));
  assert.equal(r.to, at(14, 30));
  assert.deepEqual(r.ticks.map((t) => t.label), ["13:30", "13:45", "14:00", "14:15", "14:30"]);
  assert.deepEqual(r.ticks.map((t) => t.ts), [at(13, 30), at(13, 45), at(14), at(14, 15), at(14, 30)]);
});

test("today starts at local midnight with 2-hour ticks", () => {
  const r = layoutTimeline([], [], { window: "today", groupBy: "space" }, at(5, 10));
  assert.equal(r.from, at(0));
  assert.deepEqual(r.ticks.map((t) => t.label), ["00:00", "02:00", "04:00"]);
});

test("24h window has 6-hour ticks on the local clock", () => {
  const r = layoutTimeline([], [], { window: "24h", groupBy: "space" }, at(14, 30));
  assert.equal(r.from, at(14, 30, 9));
  assert.deepEqual(r.ticks.map((t) => t.ts), [at(18, 0, 9), at(0), at(6), at(12)]);
  assert.deepEqual(r.ticks.map((t) => t.label), ["18:00", "00:00", "06:00", "12:00"]);
});

test("time before the first line is a gap bar", () => {
  const lines = [start(at(13, 45)), st(at(13, 45), "a1", null, "working")];
  const r = layoutTimeline(lines, [item()], { window: "1h", groupBy: "space" }, at(14, 30));
  assert.deepEqual(rows(r)[0].bars, [
    { x0: 0, x1: 0.25, status: "gap", ms: 15 * MIN },
    { x0: 0.25, x1: 1, status: "working", ms: 45 * MIN },
  ]);
});

test("24h with history starting 6 hours ago gives a gap 0..0.75", () => {
  const lines = [start(at(8, 30)), st(at(8, 30), "a1", null, "working")];
  const r = layoutTimeline(lines, [item()], { window: "24h", groupBy: "space" }, at(14, 30));
  assert.deepEqual(rows(r)[0].bars, [
    { x0: 0, x1: 0.75, status: "gap", ms: 18 * 60 * MIN },
    { x0: 0.75, x1: 1, status: "working", ms: 6 * 60 * MIN },
  ]);
});

test("status changes split bars, a vanished agent leaves a trailing gap", () => {
  const lines = [
    start(at(13, 30)),
    st(at(13, 30), "a1", null, "working"),
    st(at(14, 0), "a1", "working", "blocked"),
    st(at(14, 15), "a1", "blocked", null),
  ];
  const r = layoutTimeline(lines, [item()], { window: "1h", groupBy: "space" }, at(14, 30));
  assert.deepEqual(rows(r)[0].bars, [
    { x0: 0, x1: 0.5, status: "working", ms: 30 * MIN },
    { x0: 0.5, x1: 0.75, status: "blocked", ms: 15 * MIN },
    { x0: 0.75, x1: 1, status: "gap", ms: 15 * MIN },
  ]);
});

test("adjacent same-status bars merge", () => {
  const lines = [
    start(at(13, 30)),
    st(at(13, 30), "a1", null, "working"),
    st(at(14, 0), "a1", "working", "working"),
  ];
  const r = layoutTimeline(lines, [item()], { window: "1h", groupBy: "space" }, at(14, 30));
  assert.deepEqual(rows(r)[0].bars, [{ x0: 0, x1: 1, status: "working", ms: 60 * MIN }]);
});

test("an item with no history gets one gap bar", () => {
  const r = layoutTimeline([], [item()], { window: "1h", groupBy: "space" }, at(14, 30));
  assert.deepEqual(rows(r)[0].bars, [{ x0: 0, x1: 1, status: "gap", ms: 60 * MIN }]);
});

test("groups follow first appearance of spaces; sub-agents follow their parent", () => {
  const items = [
    item({ key: "p1", tab: "one" }),
    item({ key: "q1", space: "sp2", spaceName: "borealis", tab: "two" }),
    item({ key: "p2", tab: "three" }),
    item({ key: "s1", tab: "one", sub: true, parent: "p1" }),
    item({ key: "s1a", tab: "one", sub: true, parent: "s1" }),
    item({ key: "s2", tab: "one", sub: true, parent: "p1" }),
  ];
  const r = layoutTimeline([], items, { window: "1h", groupBy: "space" }, at(14, 30));
  assert.deepEqual(r.groups.map((g) => [g.space, g.name]), [["sp1", "atlas"], ["sp2", "borealis"]]);
  assert.deepEqual(r.groups[0].rows.map((x) => x.key), ["p1", "s1", "s1a", "s2", "p2"]);
  assert.deepEqual(r.groups[0].rows.map((x) => x.sub), [false, true, true, true, false]);
  assert.equal(r.groups[0].rows[0].tab, "one");
});

test("groupBy none gives one group and space / tab text", () => {
  const items = [item(), item({ key: "q1", space: "sp2", spaceName: "borealis", tab: "two" })];
  const r = layoutTimeline([], items, { window: "1h", groupBy: "none" }, at(14, 30));
  assert.equal(r.groups.length, 1);
  assert.equal(r.groups[0].space, "");
  assert.equal(r.groups[0].name, "");
  assert.deepEqual(r.groups[0].rows.map((x) => x.tab), ["atlas / api", "borealis / two"]);
});

test("an optional merge lays other segments over the recorded ones before bars are built", () => {
  const lines = [start(at(13, 30)), st(at(13, 30), "a1", null, "working")];
  let asked = null;
  const merge = (segs, from, to) => {
    asked = { recorded: segs.get("a1"), from, to };
    return new Map([["a1", [...segs.get("a1").map((s) => ({ ...s, to: at(14) })), { from: at(14), to: at(14, 30), status: "blocked" }]]]);
  };
  const r = layoutTimeline(lines, [item()], { window: "1h", groupBy: "space" }, at(14, 30), { merge });
  assert.deepEqual(asked, { recorded: [{ from: at(13, 30), to: at(14, 30), status: "working" }], from: at(13, 30), to: at(14, 30) });
  assert.deepEqual(rows(r)[0].bars, [{ x0: 0, x1: 0.5, status: "working", ms: 30 * MIN }, { x0: 0.5, x1: 1, status: "blocked", ms: 30 * MIN }]);
});

// ---- tick labels ----

import { placeTickLabels, TICK_LABEL_W } from "../mods/herdradar/timeline.js";
import { textPx } from "../mods/herdradar/labels.js";

// The track of a 360 px column with a short name column.
const TRACK_W = 286;
const placed = (window, now) => {
  const m = layoutTimeline([], [], { window, groupBy: "space" }, now);
  return { m, kept: placeTickLabels(m.ticks, m.from, m.to, TRACK_W, (s) => textPx(s, 9)) };
};
// The drawn text's span: centred in its TICK_LABEL_W box.
const span = (k) => {
  const w = textPx(k.label, 9);
  return [k.x + TICK_LABEL_W / 2 - w / 2, k.x + TICK_LABEL_W / 2 + w / 2];
};
const noOverlap = (kept) => {
  for (let i = 1; i < kept.length; i++) assert.ok(span(kept[i - 1])[1] < span(kept[i])[0], `${kept[i - 1].label} meets ${kept[i].label}`);
};

test("today at 13:47: no two tick labels meet; the first is kept", () => {
  const { m, kept } = placed("today", at(13, 47));
  assert.equal(m.ticks.length, 7, "every tick mark stays in the model");
  noOverlap(kept);
  assert.equal(kept[0].label, "00:00");
  assert.ok(!kept.some((k) => k.label === "02:00"), "the label crowding the first one goes");
  assert.equal(kept.at(-1).label, "12:00");
  for (const k of kept) assert.ok(k.x >= 0 && k.x + TICK_LABEL_W <= TRACK_W);
});

test("today at 23:30: crowded labels thin out, the first and the last (now's side) kept", () => {
  const { m, kept } = placed("today", at(23, 30));
  assert.equal(m.ticks.length, 12);
  noOverlap(kept);
  assert.equal(kept[0].label, "00:00");
  assert.equal(kept.at(-1).label, "22:00");
  assert.ok(kept.length < 12 && kept.length >= 5);
});

test("1h and 24h labels that already fit are all kept, where they were", () => {
  for (const [window, now] of [["1h", at(14, 30)], ["24h", at(14, 30)]]) {
    const { m, kept } = placed(window, now);
    assert.deepEqual(kept.map((k) => k.label), m.ticks.map((k) => k.label), window);
    const xs = m.ticks.map((k) => Math.max(0, Math.min(TRACK_W - TICK_LABEL_W, ((k.ts - m.from) / (m.to - m.from)) * TRACK_W - TICK_LABEL_W / 2)));
    assert.deepEqual(kept.map((k) => k.x), xs, window);
  }
});

// ---- the 72 h and 7 d windows ----

test("72h window starts 72 hours back with a tick at each local midnight, labelled with its day; a clock time that would come twice is left out", () => {
  const r = layoutTimeline([], [], { window: "72h", groupBy: "space" }, at(14, 30));
  assert.equal(r.from, at(14, 30) - 72 * 3600000);
  assert.deepEqual(r.ticks.map((t) => t.ts), [at(0, 0, 8), at(0, 0, 9), at(0)]);
  assert.deepEqual(r.ticks.map((t) => t.label), ["Mon 8", "Tue 9", "Wed 10"]);
});

test("no two tick labels on one axis read the same, whatever the hour, on 24h, 72h and 7d", () => {
  for (const window of ["24h", "72h", "7d", "today", "1h"]) {
    for (let h = 0; h < 48; h++) {
      const now = at(0, 0, 9) + h * 3600000 + (h % 3) * 15 * MIN;
      const labels = layoutTimeline([], [], { window, groupBy: "space" }, now).ticks.map((t) => t.label);
      assert.equal(new Set(labels).size, labels.length, `${window} at +${h}h: ${labels.join(" ")}`);
    }
  }
  // A window of exactly a day whose ends both fall on a tick: both read with their day.
  const r = layoutTimeline([], [], { window: "24h", groupBy: "space" }, at(18));
  assert.deepEqual(r.ticks.map((t) => t.label), ["Tue 9 18:00", "Wed 10 00:00", "Wed 10 06:00", "Wed 10 12:00", "Wed 10 18:00"]);
});

test("7d window starts 7 days back with a tick at each local midnight, labelled weekday and day", () => {
  const r = layoutTimeline([], [], { window: "7d", groupBy: "space" }, at(14, 30));
  assert.equal(r.from, at(14, 30) - 7 * 24 * 3600000);
  assert.deepEqual(r.ticks.map((t) => t.ts), [4, 5, 6, 7, 8, 9, 10].map((d) => at(0, 0, d)));
  assert.deepEqual(r.ticks.map((t) => t.label), ["Thu 4", "Fri 5", "Sat 6", "Sun 7", "Mon 8", "Tue 9", "Wed 10"]);
});

test("7d ticks stay on local midnights across a month end", () => {
  const now = new Date(2026, 6, 2, 9, 0).getTime();
  const r = layoutTimeline([], [], { window: "7d", groupBy: "space" }, now);
  assert.deepEqual(r.ticks.map((t) => t.label), ["Fri 26", "Sat 27", "Sun 28", "Mon 29", "Tue 30", "Wed 1", "Thu 2"]);
  for (const t of r.ticks) assert.equal(new Date(t.ts).getHours(), 0);
});

test("72h and 7d labels in a 360 px column never meet, the first one kept unless pushed in from the edge", () => {
  for (const window of ["72h", "7d"]) {
    for (const now of [at(14, 30), at(0, 5), at(23, 55)]) {
      const { m, kept } = placed(window, now);
      noOverlap(kept);
      const pushed = ((m.ticks[0].ts - m.from) / (m.to - m.from)) * TRACK_W < TICK_LABEL_W / 2;
      assert.ok(kept[0].label === m.ticks[0].label || (pushed && kept[0].label === m.ticks[1].label), window);
      for (const k of kept) assert.ok(k.x >= 0 && k.x + TICK_LABEL_W <= TRACK_W);
    }
  }
  // The rule still drops labels that would collide: seven day labels on a narrow track.
  const m = layoutTimeline([], [], { window: "7d", groupBy: "space" }, at(14, 30));
  const kept = placeTickLabels(m.ticks, m.from, m.to, 120, (s) => textPx(s, 9));
  assert.ok(kept.length < m.ticks.length);
  noOverlap(kept);
});

// ---- across a daylight-saving change ----
// The zone is fixed in a child process (TZ), so this runs the same on every machine.

import { spawnSync } from "node:child_process";

const ticksIn = (tz, window, now) => {
  const url = new URL("../mods/herdradar/timeline.js", import.meta.url).href;
  const script = `import { layoutTimeline } from ${JSON.stringify(url)};
    const m = layoutTimeline([], [], { window: ${JSON.stringify(window)}, groupBy: "space" }, ${now});
    console.log(JSON.stringify(m.ticks.map((t) => { const d = new Date(t.ts); return [d.getDate(), d.getHours(), d.getMinutes(), t.label]; })));`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, TZ: tz }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

test("72h ticks stay on local midnights across a daylight-saving change, both ways", () => {
  // Europe/Berlin moves to summer time on 2026-03-29 and back on 2026-10-25.
  assert.deepEqual(ticksIn("Europe/Berlin", "72h", Date.UTC(2026, 2, 30, 12, 30)), [
    [28, 0, 0, "Sat 28"], [29, 0, 0, "Sun 29"], [30, 0, 0, "Mon 30"],
  ]);
  assert.deepEqual(ticksIn("Europe/Berlin", "72h", Date.UTC(2026, 9, 26, 13, 30)), [
    [24, 0, 0, "Sat 24"], [25, 0, 0, "Sun 25"], [26, 0, 0, "Mon 26"],
  ]);
});

test("7d ticks stay on local midnights across a daylight-saving change", () => {
  assert.deepEqual(ticksIn("America/New_York", "7d", Date.UTC(2026, 2, 12, 15)), [
    [6, 0, 0, "Fri 6"], [7, 0, 0, "Sat 7"], [8, 0, 0, "Sun 8"], [9, 0, 0, "Mon 9"], [10, 0, 0, "Tue 10"], [11, 0, 0, "Wed 11"], [12, 0, 0, "Thu 12"],
  ]);
});

// Activity and comms on the rows (contract 1.1). The 1h window at(13, 30)..at(14, 30): a
// minute is 1/60 of the track.
const W = { window: "1h", groupBy: "space" };
const NOW14 = at(14, 30);
const xAt = (h, m) => (at(h, m) - at(13, 30)) / (at(14, 30) - at(13, 30));
const near = (a, b) => Math.abs(a - b) < 1e-9;
const tracks = (over = {}) => ({ lanes: new Map(), clashList: [], handoffList: [], msgList: [], areas: [], ...over });
const two = [item({ key: "a1", tab: "api" }), item({ key: "a2", tab: "docs" })];
const rowOf = (r, key) => rows(r).find((x) => x.key === key);

test("without activity a row has no lanes, clashes, handoffs or messages, and there is no legend", () => {
  for (const t of [undefined, tracks()]) {
    const r = layoutTimeline([], two, W, NOW14, { tracks: t });
    for (const row of rows(r)) {
      assert.deepEqual([row.lanes, row.moreLanes, row.clashes, row.handoffs, row.messages], [[], 0, [], [], []]);
    }
    assert.deepEqual(r.legend, { areas: [], more: 0 });
  }
});

test("lane spans are clipped to the window, x from 0 to 1 like bars", () => {
  const lanes = new Map([["a1", [
    { sub: null, spans: [{ from: at(13, 0), to: at(13, 45), area: "api" }, { from: at(14, 0), to: at(14, 30), area: "billing" }] },
    { sub: "s1", spans: [{ from: at(14, 15), to: at(15, 0), area: "web-app" }, { from: at(12, 0), to: at(13, 0), area: "docs-site" }] },
  ]]]);
  const r = layoutTimeline([], two, W, NOW14, { tracks: tracks({ lanes }) });
  const got = rowOf(r, "a1").lanes;
  assert.equal(got.length, 2);
  assert.equal(got[0].sub, null);
  assert.deepEqual(got[0].spans.map((s) => s.area), ["api", "billing"]);
  assert.ok(near(got[0].spans[0].x0, 0) && near(got[0].spans[0].x1, xAt(13, 45)));
  assert.ok(near(got[0].spans[1].x0, xAt(14, 0)) && near(got[0].spans[1].x1, 1));
  // A span wholly before the window is dropped; one past now ends at the right edge.
  assert.equal(got[1].sub, "s1");
  assert.deepEqual(got[1].spans.map((s) => [s.area, near(s.x0, xAt(14, 15)), s.x1]), [["web-app", true, 1]]);
  assert.deepEqual(rowOf(r, "a2").lanes, []);
});

test("at most four lanes per row, the agent's own first; the rest are counted", () => {
  const span = (area) => [{ from: at(14, 0), to: at(14, 10), area }];
  const lanes = new Map([["a1", [
    { sub: null, spans: span("api") }, ...["s1", "s2", "s3", "s4", "s5"].map((sub) => ({ sub, spans: span("web-app") })),
  ]]]);
  const row = rowOf(layoutTimeline([], two, W, NOW14, { tracks: tracks({ lanes }) }), "a1");
  assert.equal(MAX_LANES, 4);
  assert.deepEqual(row.lanes.map((l) => l.sub), [null, "s1", "s2", "s3"]);
  assert.equal(row.moreLanes, 2);
});

test("a lane with nothing left in the window is not drawn and not counted", () => {
  const lanes = new Map([["a1", [{ sub: null, spans: [{ from: at(12, 0), to: at(13, 0), area: "api" }] }]]]);
  const row = rowOf(layoutTimeline([], two, W, NOW14, { tracks: tracks({ lanes }) }), "a1");
  assert.deepEqual([row.lanes, row.moreLanes], [[], 0]);
});

test("a clash is placed on both agents' rows, each naming the other's row", () => {
  const clashList = [{ agents: ["a1", "a2"], area: "api", from: at(13, 0), to: at(14, 0) }];
  const r = layoutTimeline([], two, W, NOW14, { tracks: tracks({ clashList }) });
  const [c1] = rowOf(r, "a1").clashes, [c2] = rowOf(r, "a2").clashes;
  assert.deepEqual([c1.area, c1.other, c2.other], ["api", "docs", "api"]);
  assert.ok(near(c1.x0, 0) && near(c1.x1, xAt(14, 0)));
  assert.deepEqual({ ...c1, other: "" }, { ...c2, other: "" });
});

test("a clash with one row not drawn is drawn on the one that is, named from every agent", () => {
  const clashList = [{ agents: ["a1", "a9"], area: "billing", from: at(14, 0), to: at(14, 0) }];
  const everyone = [...two, item({ key: "a9", tab: "hidden-one", status: "idle" })];
  const r = layoutTimeline([], two, W, NOW14, { tracks: tracks({ clashList }), known: everyone });
  assert.deepEqual(rowOf(r, "a1").clashes.map((c) => [c.other, c.area, near(c.x0, xAt(14, 0)), c.x0 === c.x1]), [["hidden-one", "billing", true, true]]);
  assert.equal(rows(r).length, 2);
});

test("a handoff is on the receiving row, a message on the sending row, only inside the window", () => {
  const handoffList = [
    { ts: at(14, 0), from: "a1", to: "a2", area: "api", fromSub: null, toSub: null },
    { ts: at(13, 0), from: "a1", to: "a2", area: "api", fromSub: null, toSub: null },
  ];
  const msgList = [{ ts: at(14, 15), from: "a2", to: "a1", type: "request", fromSub: null, toSub: null }];
  const r = layoutTimeline([], two, W, NOW14, { tracks: tracks({ handoffList, msgList }) });
  assert.deepEqual(rowOf(r, "a1").handoffs, []);
  assert.deepEqual(rowOf(r, "a2").handoffs.map((h) => [near(h.x, xAt(14, 0)), h.area, h.from]), [[true, "api", "api"]]);
  assert.deepEqual(rowOf(r, "a1").messages, []);
  assert.deepEqual(rowOf(r, "a2").messages.map((m) => [near(m.x, xAt(14, 15)), m.type, m.to]), [[true, "request", "api"]]);
});

test("with groupBy none the other agent is named space / tab", () => {
  const msgList = [{ ts: at(14, 15), from: "a2", to: "a1", type: "reply", fromSub: null, toSub: null }];
  const r = layoutTimeline([], two, { ...W, groupBy: "none" }, NOW14, { tracks: tracks({ msgList }) });
  assert.equal(rowOf(r, "a2").messages[0].to, "atlas / api");
});

test("the legend names only areas with a lane span drawn in the window, in order, at most 16", () => {
  const lanes = new Map([
    ["a1", [{ sub: null, spans: [{ from: at(12, 0), to: at(13, 0), area: "api" }, { from: at(14, 0), to: at(14, 5), area: "web-app" }] }]],
    ["a2", [{ sub: null, spans: [{ from: at(14, 0), to: at(14, 5), area: "billing" }] }]],
    ["a7", [{ sub: null, spans: [{ from: at(14, 0), to: at(14, 5), area: "docs-site" }] }]], // no row
  ]);
  const clashList = [{ agents: ["a1", "a2"], area: "docs-site", from: at(14, 0), to: at(14, 1) }];
  const areas = ["api", "billing", "docs-site", "web-app"];
  const r = layoutTimeline([], two, W, NOW14, { tracks: tracks({ lanes, clashList, areas }) });
  assert.deepEqual(r.legend, { areas: ["billing", "web-app"], more: 0 });
  assert.deepEqual(r.areas, areas);

  const many = Array.from({ length: 20 }, (_, i) => `area-${String(i).padStart(2, "0")}`);
  const wide = new Map([["a1", [{ sub: null, spans: many.map((area, i) => ({ from: at(14, i), to: at(14, i + 1), area })) }]]]);
  const big = layoutTimeline([], two, W, NOW14, { tracks: tracks({ lanes: wide, areas: many }) });
  assert.equal(LEGEND_MAX, 16);
  assert.deepEqual(big.legend, { areas: many.slice(0, 16), more: 4 });
});

test("areaColors gives theme colour names by the area's place in the sorted list, cycling", () => {
  const theme = Object.fromEntries(["ansi2", "ansi3", "ansi4", "ansi5", "ansi6", "ansi9", "ansi10", "ansi11", "ansi12", "ansi13", "ansi14", "accent"].map((n) => [n, "#000000"]));
  const areas = Array.from({ length: 13 }, (_, i) => `a${String(i).padStart(2, "0")}`);
  const got = areaColors(areas, theme);
  assert.deepEqual([...got.values()], ["ansi2", "ansi3", "ansi4", "ansi5", "ansi6", "ansi9", "ansi10", "ansi11", "ansi12", "ansi13", "ansi14", "ansi2", "ansi3"]);
  assert.deepEqual([...got.keys()], areas);
  assert.deepEqual(areaColors(areas, theme), got, "stable for the same areas");
});

test("areaColors skips names the theme lacks, and falls back to accent", () => {
  const got = areaColors(["api", "billing", "web-app"], { ansi4: "#000000", ansi11: "#000000", accent: "#000000" });
  assert.deepEqual([...got], [["api", "ansi4"], ["billing", "ansi11"], ["web-app", "ansi4"]]);
  assert.deepEqual([...areaColors(["api"], { accent: "#000000" })], [["api", "accent"]]);
  assert.deepEqual([...areaColors([], {})], []);
});

// ---- merged marks on wide windows ----

const HOUR = 3600000;
const msg = (ts, from, to, type = "request") => ({ ts, from, to, type, fromSub: null, toSub: null });
const ho = (ts, from, to, area = "api") => ({ ts, from, to, area, fromSub: null, toSub: null });

test("a busy 7d window gives at most one message mark per column per row, every message counted", () => {
  const now = at(14, 30);
  const from = now - 7 * 24 * HOUR;
  const agents = Array.from({ length: 12 }, (_, i) => item({ key: `k${i}`, tab: `agent-${i}` }));
  const msgList = [];
  for (let n = 0; n < 500; n++) for (let i = 0; i < 12; i++) msgList.push(msg(from + ((n * 12 + i) * 7 * 24 * HOUR) / 6000, `k${i}`, `k${(i + 1) % 12}`));
  msgList.sort((a, b) => a.ts - b.ts);
  const r = layoutTimeline([], agents, { window: "7d", groupBy: "none" }, now, { tracks: tracks({ msgList }), columns: 276 });
  for (const row of rows(r)) {
    const cols = row.messages.map((m) => Math.min(275, Math.floor(m.x * 276)));
    assert.equal(new Set(cols).size, cols.length, `${row.key}: one mark per column`);
    assert.ok(row.messages.length <= 276);
    assert.equal(row.messages.reduce((n, m) => n + m.count, 0), 500);
  }
});

test("messages and handoffs in one column merge into one mark that counts them and keeps the newest", () => {
  // 1h over 60 columns: a column is one minute.
  const msgList = [msg(at(14, 0) + 1000, "a1", "a2", "request"), msg(at(14, 0) + 20000, "a1", "a2", "reply"), msg(at(14, 10), "a1", "a2", "relay")];
  const handoffList = [ho(at(14, 0) + 1000, "a2", "a1", "api"), ho(at(14, 0) + 30000, "a2", "a1", "billing"), ho(at(14, 20), "a2", "a1")];
  const r = layoutTimeline([], two, W, NOW14, { tracks: tracks({ msgList, handoffList }), columns: 60 });
  assert.deepEqual(rowOf(r, "a1").messages.map((m) => [m.count, m.type, m.to]), [[2, "reply", "docs"], [1, "relay", "docs"]]);
  assert.ok(near(rowOf(r, "a1").messages[0].x, (at(14, 0) + 20000 - at(13, 30)) / HOUR));
  assert.deepEqual(rowOf(r, "a1").handoffs.map((h) => [h.count, h.area, h.from]), [[2, "billing", "docs"], [1, "api", "docs"]]);
});

test("lane spans of one area closer than a column merge; a span under a column is drawn a column wide", () => {
  const MIN_MS = 60000;
  const lanes = new Map([["a1", [{
    sub: null, spans: [
      { from: at(14, 0), to: at(14, 0) + 10000, area: "api" }, // 10 s
      { from: at(14, 0) + 40000, to: at(14, 2), area: "api" }, // 30 s later: merges
      { from: at(14, 4), to: at(14, 4) + 5000, area: "billing" }, // narrow, alone in its column
      { from: at(14, 5) + 20000, to: at(14, 8), area: "api" }, // another area between: no merge with the first
      { from: at(14, 29, 10) + 50000, to: at(14, 30), area: "web-app" }, // narrow at now
    ],
  }]]]);
  const r = layoutTimeline([], two, W, NOW14, { tracks: tracks({ lanes }), columns: 60 });
  const spans = rowOf(r, "a1").lanes[0].spans;
  assert.deepEqual(spans.map((s) => [s.area, s.ms]), [["api", 10000 + 80000], ["billing", 5000], ["api", 2 * MIN_MS + 40000], ["web-app", 10000]]);
  assert.ok(near(spans[0].x0, xAt(14, 0)) && near(spans[0].x1, xAt(14, 2)));
  assert.ok(near(spans[1].x0, xAt(14, 4)) && near(spans[1].x1, xAt(14, 5)), "one column wide, in its own column");
  assert.ok(near(spans[2].x0, xAt(14, 5) + 20000 / HOUR), "a span over whole columns keeps its true edges");
  assert.ok(near(spans[3].x1, 1) && near(spans[3].x0, 1 - 1 / 60), "kept inside the track");
});

test("the track is 280 columns unless told otherwise", () => {
  const msgList = [msg(at(14, 0), "a1", "a2"), msg(at(14, 0) + 20000, "a1", "a2")];
  // 1h / 280 columns: about 12.9 s a column.
  assert.equal(rowOf(layoutTimeline([], two, W, NOW14, { tracks: tracks({ msgList }) }), "a1").messages.length, 2);
  assert.equal(rowOf(layoutTimeline([], two, W, NOW14, { tracks: tracks({ msgList }), columns: 60 }), "a1").messages.length, 1);
});

test("an agent with no name to show is \"another agent\", never its key", () => {
  const clashList = [{ agents: ["a1", "zz9"], area: "api", from: at(14, 0), to: at(14, 1) }];
  const r = layoutTimeline([], two, W, NOW14, { tracks: tracks({
    clashList, msgList: [msg(at(14, 0), "a1", "zz9")], handoffList: [ho(at(14, 0), "zz9", "a1")],
  }) });
  const row = rowOf(r, "a1");
  assert.deepEqual([row.clashes[0].other, row.messages[0].to, row.handoffs[0].from], ["another agent", "another agent", "another agent"]);
});

test("7d on a 306 px track: a first day label pushed in from the edge gives way, so the next days are all labelled", () => {
  const now = at(23, 30); // the first midnight is half an hour after the window starts
  const m = layoutTimeline([], [], { window: "7d", groupBy: "space" }, now);
  const kept = placeTickLabels(m.ticks, m.from, m.to, 306, (s) => textPx(s, 9));
  noOverlap(kept);
  assert.deepEqual(kept.map((k) => k.label), m.ticks.slice(1).map((k) => k.label));
  // A first label that does not meet the next one stays, pushed in or not.
  const wide = placeTickLabels(m.ticks, m.from, m.to, 600, (s) => textPx(s, 9));
  assert.deepEqual(wide.map((k) => k.label), m.ticks.map((k) => k.label));
});

// Spans of one lane, by start column: at most one, and none overlapping the next.
const oneSpanPerColumn = (spans, columns, msg) => {
  const cols = spans.map((sp) => Math.floor(sp.x0 * columns + 1e-9));
  assert.equal(new Set(cols).size, cols.length, `${msg}: one span per column`);
  for (let i = 1; i < spans.length; i++) assert.ok(spans[i].x0 >= spans[i - 1].x1 - 1e-9, `${msg}: no overlap`);
};

test("a column two areas share shows the one with more time in it, its time summed; a tie goes to the later", () => {
  // 1h over 60 columns: column 30 is 14:00 to 14:01.
  const lane = (spans) => new Map([["a1", [{ sub: null, spans }]]]);
  const run = (spans) => rowOf(layoutTimeline([], two, W, NOW14, { tracks: tracks({ lanes: lane(spans) }), columns: 60 }), "a1").lanes[0].spans;
  const t0 = at(14, 0);
  const got = run([
    { from: t0, to: t0 + 15000, area: "api" }, { from: t0 + 15000, to: t0 + 30000, area: "billing" },
    { from: t0 + 30000, to: t0 + 45000, area: "api" }, { from: t0 + 45000, to: t0 + 50000, area: "billing" },
  ]);
  assert.deepEqual(got.map((sp) => [sp.area, sp.ms]), [["api", 30000]]);
  oneSpanPerColumn(got, 60, "shared");
  const tie = run([{ from: t0, to: t0 + 20000, area: "api" }, { from: t0 + 20000, to: t0 + 40000, area: "billing" }]);
  assert.deepEqual(tie.map((sp) => sp.area), ["billing"]);
  // Neighbouring columns won by the same area join into one span; a span over several columns
  // keeps its true outer edges.
  const joined = run([
    { from: t0, to: t0 + 40000, area: "api" }, { from: t0 + 40000, to: t0 + 50000, area: "billing" },
    { from: t0 + 50000, to: t0 + 150000, area: "api" }, { from: t0 + 150000, to: t0 + 155000, area: "billing" },
  ]);
  assert.deepEqual(joined.map((sp) => [sp.area, sp.ms]), [["api", 140000]]);
  assert.ok(near(joined[0].x0, xAt(14, 0)) && near(joined[0].x1, (t0 + 150000 - at(13, 30)) / HOUR));
});

test("a 7d lane switching areas every minute or ten keeps at most one span per column", () => {
  const now = at(14, 30);
  const from = now - 7 * 24 * HOUR;
  for (const every of [60000, 600000]) {
    const spans = [];
    for (let t = from, i = 0; t < now; t += every, i++) spans.push({ from: t, to: t + every, area: i % 2 ? "billing" : "api" });
    const lanes = new Map([["a1", [{ sub: null, spans }]]]);
    const got = rowOf(layoutTimeline([], two, { window: "7d", groupBy: "space" }, now, { tracks: tracks({ lanes }), columns: 276 }), "a1").lanes[0].spans;
    assert.ok(got.length <= 276, `${every}: ${got.length} spans`);
    oneSpanPerColumn(got, 276, String(every));
    const total = got.reduce((n, sp) => n + sp.ms, 0);
    assert.ok(total <= 7 * 24 * HOUR + 1 && total >= 3.5 * 24 * HOUR, `${every}: summed time ${total}`);
  }
});

test("a lone span keeps exactly its own time across columns, in every window", () => {
  const MIN_MS = 60000;
  const lone = (window, now, from, minutes, columns) => {
    const lanes = new Map([["a1", [{ sub: null, spans: [{ from, to: from + minutes * MIN_MS, area: "api" }] }]]]);
    return rowOf(layoutTimeline([], two, { window, groupBy: "space" }, now, { tracks: tracks({ lanes }), columns }), "a1").lanes[0].spans;
  };
  const twenty = lone("24h", NOW14, at(9, 7), 20, 276);
  assert.deepEqual(twenty.map((sp) => sp.ms), [20 * MIN_MS]);
  assert.equal(duration(twenty[0].ms), "20m");
  const spans = { "1h": [1, 59], "24h": [1, 600], "7d": [1, 2000] };
  for (const [window, [lo, hi]] of Object.entries(spans)) {
    const start = NOW14 - ({ "1h": 1, "24h": 24, "7d": 168 })[window] * HOUR;
    for (let k = 0; k < 400; k++) {
      const minutes = lo + ((k * 7919) % (hi - lo + 1));
      const offset = ((k * 104729) % 997) * 13000;
      const from = start + offset;
      if (from + minutes * MIN_MS > NOW14) continue;
      const got = lone(window, NOW14, from, minutes, 200 + (k % 150));
      assert.deepEqual(got.map((sp) => sp.ms), [minutes * MIN_MS], `${window} ${minutes}m at +${offset}`);
    }
  }
});

test("a span under a column that crosses a column edge is drawn as the column holding its middle", () => {
  const lanes = new Map([["a1", [{ sub: null, spans: [{ from: at(14, 0) + 50000, to: at(14, 1) + 20000, area: "api" }] }]]]);
  const [sp] = rowOf(layoutTimeline([], two, W, NOW14, { tracks: tracks({ lanes }), columns: 60 }), "a1").lanes[0].spans;
  assert.ok(near(sp.x0, xAt(14, 1)) && near(sp.x1, xAt(14, 2)), `${sp.x0} ${sp.x1}`);
  assert.equal(sp.ms, 30000);
});

// ---- one space's rows collapsed ----

test("a collapsed group keeps its header with its marks and one track, and lays out no rows; the others are unchanged", () => {
  const items = [
    item({ key: "p1", tab: "one" }),
    item({ key: "q1", space: "sp2", spaceName: "borealis", tab: "two", status: "blocked" }),
    item({ key: "q2", space: "sp2", spaceName: "borealis", tab: "three", status: "blocked" }),
    item({ key: "q3", space: "sp2", spaceName: "borealis", tab: "four", status: "done" }),
    item({ key: "q4", space: "sp2", spaceName: "borealis", tab: "five", status: "working" }),
    item({ key: "r1", space: "sp3", spaceName: "orchard", tab: "six", status: "idle" }),
  ];
  const props = { window: "1h", groupBy: "space" };
  const open = layoutTimeline([], items, props, at(14, 30));
  const shut = layoutTimeline([], items, props, at(14, 30), { collapsed: new Set(["sp2", "sp3", "gone"]) });
  assert.deepEqual(shut.groups[0], open.groups[0]);
  const head = ({ track, ...g }) => g;
  assert.deepEqual(head(shut.groups[1]), { space: "sp2", name: "borealis", number: 2, rows: [], collapsed: true, marks: { blocked: 2, done: 1 }, summary: "2 blocked · 1 done" });
  assert.deepEqual(head(shut.groups[2]), { space: "sp3", name: "orchard", number: 3, rows: [], collapsed: true, marks: { blocked: 0, done: 0 }, summary: "" });
  assert.deepEqual([shut.groups[1].track.key, shut.groups[2].track.key], ["space:sp2", "space:sp3"]);
  assert.equal(shut.groups.length, 3);
});

test("a collapsed group's rows are not laid out: their activity is not asked for", () => {
  const asked = [];
  const lanes = { get: (key) => { asked.push(key); return undefined; } };
  const items = [item({ key: "p1" }), item({ key: "q1", space: "sp2", spaceName: "borealis" })];
  layoutTimeline([], items, { window: "1h", groupBy: "space" }, at(14, 30), { tracks: { lanes }, collapsed: new Set(["sp2"]) });
  assert.deepEqual(asked, ["p1"]);
});

test("with groupBy none there is nothing to collapse", () => {
  const items = [item(), item({ key: "q1", space: "sp2", spaceName: "borealis", tab: "two" })];
  const props = { window: "1h", groupBy: "none" };
  assert.deepEqual(
    layoutTimeline([], items, props, at(14, 30), { collapsed: new Set(["sp1", "sp2"]) }),
    layoutTimeline([], items, props, at(14, 30)),
  );
});

test("readCollapsedGroups keeps the string ids of a JSON array, each once, the latest 200", () => {
  assert.deepEqual(readCollapsedGroups('["sp2","later",3,null,"sp1","sp2"]'), ["sp2", "later", "sp1"]);
  for (const bad of [null, "", "not json", "{}", '"sp1"', "42"]) assert.deepEqual(readCollapsedGroups(bad), [], String(bad));
  assert.equal(MAX_COLLAPSED_GROUPS, 200);
  const many = Array.from({ length: 250 }, (_, i) => `s${i}`);
  const kept = readCollapsedGroups(JSON.stringify(many));
  assert.equal(kept.length, 200);
  assert.deepEqual([kept[0], kept.at(-1)], ["s50", "s249"], "the latest kept");
});

import { defaultFolds, chooseFold } from "../mods/herdradar/timeline.js";

test("defaultFolds: every space folded but the one you are in, those passed through and those opened by hand; a fold by hand wins", () => {
  const f = defaultFolds({ folds: new Set(["s4"]), opens: new Set(["s2"]), passed: new Set(["s3"]), current: "s1" });
  assert.deepEqual(["s1", "s2", "s3", "s4", "s5", "closed:old"].map((id) => f.has(id)), [false, false, false, true, true, true]);
  const mine = defaultFolds({ folds: new Set(["s1", "s3"]), opens: new Set(), passed: new Set(["s3"]), current: "s1" });
  assert.deepEqual(["s1", "s3"].map((id) => mine.has(id)), [true, true], "also the space you are in");
  assert.equal(defaultFolds({ folds: new Set(), opens: new Set(), passed: new Set(), current: null }).has("s1"), true);
});

test("chooseFold: a fold by hand leaves the opens, an open by hand leaves the folds; new sets, the newest 200 each", () => {
  const folds = new Set(["a"]), opens = new Set(["b"]);
  assert.deepEqual(chooseFold({ folds, opens }, "b", true), { folds: new Set(["a", "b"]), opens: new Set() });
  assert.deepEqual(chooseFold({ folds, opens }, "a", false), { folds: new Set(), opens: new Set(["b", "a"]) });
  assert.deepEqual([...folds, ...opens], ["a", "b"], "the sets given are not changed");
  const many = new Set(Array.from({ length: 200 }, (_, i) => `s${i}`));
  const out = chooseFold({ folds: many, opens: new Set() }, "x", true);
  assert.equal(out.folds.size, 200);
  assert.ok(out.folds.has("x") && !out.folds.has("s0"));
});

// ---- a stretch picked by dragging: a custom range, the pointer's time ----

import {
  tickStepFor, timeAt, clampRange, pointerLabel, placePointerLabel, isDrag, dragStep, MIN_ZOOM_MS, DRAG_MIN_PX,
  placeEdgeLabels,
} from "../mods/herdradar/timeline.js";

test("a zoomed view names its start and end; a named window has no edge times", () => {
  const range = { from: at(13, 25), to: at(14, 30) };
  const r = layoutTimeline([], [item()], { window: "today", groupBy: "space" }, at(14, 40), { range });
  assert.deepEqual(r.edges, ["13:25", "14:30"]);
  assert.equal(layoutTimeline([], [item()], { window: "today", groupBy: "space" }, at(14, 40)).edges, null);
  // Under ten minutes with seconds, past a day with the weekday: as the pointer's time reads.
  const short = layoutTimeline([], [], { window: "1h", groupBy: "space" }, at(14, 40), { range: { from: at(14, 5) + 9000, to: at(14, 9) } });
  assert.deepEqual(short.edges, ["14:05:09", "14:09:00"]);
  const long = layoutTimeline([], [], { window: "7d", groupBy: "space" }, at(14, 40), { range: { from: at(9, 0, 8), to: at(14, 0, 10) } });
  assert.deepEqual(long.edges, ["Mon 8 09:00", "Wed 10 14:00"]);
});

test("edge times sit at the axis ends and hide the tick labels they would meet; the rest thin out as usual", () => {
  const w = (s) => s.length * 5;
  // Ticks 13:30 to 14:30 every 15 minutes over 13:25 to 14:30 on a 200 px track.
  const from = at(13, 25), to = at(14, 30);
  const ticks = [at(13, 30), at(13, 45), at(14, 0), at(14, 15), at(14, 30)].map((ts) => ({ ts, label: new Date(ts).toTimeString().slice(0, 5) }));
  const out = placeEdgeLabels(ticks, from, to, ["13:25", "14:30"], 200, w);
  assert.deepEqual(out.edges, [{ label: "13:25", x: 0, w: 25 }, { label: "14:30", x: 175, w: 25 }]);
  // 13:30 (its box kept at 0, text 5.5..30.5) meets 13:25 at 0..25; the 14:30 tick sits under the
  // end time. 14:15 (text 141..166) is clear of the end time at 175, so it stays.
  assert.deepEqual(out.ticks.map((k) => k.label), ["13:45", "14:00", "14:15"]);
  // Without edges 14:15 gives way to the 14:30 tick.
  assert.deepEqual(placeEdgeLabels(ticks, from, to, null, 200, w), { ticks: placeTickLabels(ticks, from, to, 200, w), edges: [] });
  assert.deepEqual(placeTickLabels(ticks, from, to, 200, w).map((k) => k.label), ["13:30", "13:45", "14:00", "14:30"]);
  // Ends that would meet each other: the start alone.
  const narrow = placeEdgeLabels([], from, to, ["13:25", "14:30"], 50, w);
  assert.deepEqual(narrow.edges.map((e) => e.label), ["13:25"]);
});

test("a custom range lays out bars, ticks and marks for exactly that range; now is not in it", () => {
  const lines = [start(at(8)), st(at(8), "a1", null, "working"), st(at(9, 30), "a1", "working", "blocked")];
  const range = { from: at(9), to: at(10) };
  const r = layoutTimeline(lines, [item()], { window: "today", groupBy: "space" }, at(14, 30), { range });
  assert.deepEqual([r.from, r.to], [range.from, range.to]);
  assert.deepEqual(rows(r)[0].bars, [{ x0: 0, x1: 0.5, status: "working", ms: 30 * MIN }, { x0: 0.5, x1: 1, status: "blocked", ms: 30 * MIN }]);
  assert.deepEqual(r.ticks.map((t) => t.label), ["09:00", "09:15", "09:30", "09:45", "10:00"]);
  assert.equal(r.nowShown, false, "now lies after the range");
  const msg = { ts: at(9, 45), from: "a1", to: "a2", type: "request" };
  const m = layoutTimeline(lines, [item()], { window: "today", groupBy: "space" }, at(14, 30), { tracks: tracks({ msgList: [msg] }), range });
  assert.equal(rows(m)[0].messages[0].x, 0.75);
});

test("the named windows are laid out as before, with now shown, whether or not a null range is passed", () => {
  for (const window of ["1h", "today", "24h", "72h", "7d"]) {
    const plain = layoutTimeline([], [item()], { window, groupBy: "space" }, at(14, 30));
    assert.equal(plain.nowShown, true, window);
    assert.deepEqual(layoutTimeline([], [item()], { window, groupBy: "space" }, at(14, 30), { range: null }), plain, window);
  }
});

test("tickStepFor picks the smallest step giving at most 8 ticks; spans from 2 minutes to 7 days get 2 to 8", () => {
  const MIN_MS = 60000;
  assert.equal(tickStepFor(2 * MIN_MS), 1);
  assert.equal(tickStepFor(60 * MIN_MS), 15);
  assert.equal(tickStepFor(7 * 24 * 60 * MIN_MS), 1440);
  const spans = [2, 5, 7, 10, 20, 45, 60, 90, 180, 300, 600, 720, 1440, 2000, 2880, 4320, 7200, 10080];
  for (const minutes of spans) {
    for (const offset of [0, 1, 7, 13, 29]) {
      const from = at(6, offset);
      const r = layoutTimeline([], [], { window: "today", groupBy: "space" }, at(14, 30, 20), { range: { from, to: from + minutes * MIN_MS } });
      assert.ok(r.ticks.length >= 2 && r.ticks.length <= 8, `${minutes} min from +${offset}: ${r.ticks.length} ticks`);
      const step = tickStepFor(minutes * MIN_MS) * MIN_MS;
      for (let i = 1; i < r.ticks.length; i++) assert.equal(r.ticks[i].ts - r.ticks[i - 1].ts, step, `${minutes} min`);
      for (const t of r.ticks) assert.equal((new Date(t.ts).getHours() * 60 + new Date(t.ts).getMinutes()) % (step / MIN_MS), 0);
    }
  }
});

test("a custom range of a day or more labels its ticks weekday and day; when two would be equal, all carry both", () => {
  const MIN_MS = 60000;
  // Mon 8 00:00 to Thu 11 00:00, 3 days: 12-hour steps give two ticks a day, so every label needs its time.
  const r = layoutTimeline([], [], { window: "7d", groupBy: "space" }, at(14, 30, 20), { range: { from: at(0, 0, 8), to: at(0, 0, 11) } });
  assert.deepEqual(r.ticks.map((t) => t.label), ["Mon 8 00:00", "Mon 8 12:00", "Tue 9 00:00", "Tue 9 12:00", "Wed 10 00:00", "Wed 10 12:00", "Thu 11 00:00"]);
  // A week of local midnights: one tick a day, labels already apart.
  const week = { from: at(0, 0, 4), to: at(0, 0, 4) + 7 * 24 * 60 * MIN_MS - MIN_MS };
  const w = layoutTimeline([], [], { window: "7d", groupBy: "space" }, at(14, 30, 20), { range: week });
  assert.deepEqual(w.ticks.map((t) => t.label), ["Thu 4", "Fri 5", "Sat 6", "Sun 7", "Mon 8", "Tue 9", "Wed 10"]);
  // Under a day: HH:MM only.
  const d = layoutTimeline([], [], { window: "today", groupBy: "space" }, at(14, 30, 20), { range: { from: at(22, 0, 9), to: at(2, 0) } });
  assert.deepEqual(d.ticks.map((t) => t.label), ["22:00", "23:00", "00:00", "01:00", "02:00"]);
});

test("timeAt reads a time from a place on the track, 0 to 1", () => {
  assert.equal(timeAt(0, at(9), at(10)), at(9));
  assert.equal(timeAt(0.5, at(9), at(10)), at(9, 30));
  assert.equal(timeAt(1, at(9), at(10)), at(10));
});

test("clampRange orders the ends, keeps them inside what is shown, and refuses less than a minute", () => {
  const bounds = { from: at(9), to: at(10) };
  assert.equal(MIN_ZOOM_MS, 60000);
  assert.deepEqual(clampRange(at(9, 40), at(9, 10), bounds), { from: at(9, 10), to: at(9, 40) });
  assert.deepEqual(clampRange(at(8), at(9, 20), bounds), { from: at(9), to: at(9, 20) });
  assert.deepEqual(clampRange(at(9, 50), at(11), bounds), { from: at(9, 50), to: at(10) });
  assert.equal(clampRange(at(9, 10), at(9, 10) + 59999, bounds), null);
  assert.deepEqual(clampRange(at(9, 10), at(9, 11), bounds), { from: at(9, 10), to: at(9, 11) });
  assert.equal(clampRange(at(10, 30), at(11), bounds), null, "wholly outside");
  assert.equal(clampRange(at(9, 10), at(9, 20), bounds, 20 * 60000), null, "a minimum of its own");
});

test("pointerLabel: HH:MM up to a day, with seconds under ten minutes, weekday and day beyond", () => {
  const t = new Date(2026, 5, 10, 14, 5, 9).getTime();
  const MIN_MS = 60000;
  assert.equal(pointerLabel(t, 9 * MIN_MS), "14:05:09");
  assert.equal(pointerLabel(t, 10 * MIN_MS), "14:05");
  assert.equal(pointerLabel(t, 24 * 60 * MIN_MS), "14:05");
  assert.equal(pointerLabel(t, 24 * 60 * MIN_MS + 1), "Wed 10 14:05");
  assert.equal(pointerLabel(new Date(2026, 5, 7, 3, 0).getTime(), 7 * 24 * 60 * MIN_MS), "Sun 7 03:00");
});

test("the pointer's label sits centred on it inside the track, and hides the tick labels it would meet", () => {
  const w = (s) => s.length * 5;
  const placed = [{ ts: 1, label: "09:00", x: 0 }, { ts: 2, label: "09:15", x: 60 }, { ts: 3, label: "09:30", x: 120 }];
  // Box 60..96: text 65.5..90.5 for 09:15. A label "14:05" (25 px) at x 100 is 87.5..112.5.
  const at100 = placePointerLabel(placed, 100, "14:05", 200, w);
  assert.deepEqual([at100.x, at100.w], [87.5, 25]);
  assert.deepEqual(at100.ticks.map((k) => k.label), ["09:00", "09:30"], "09:15 is hidden while it shows");
  assert.deepEqual(placePointerLabel(placed, 0, "14:05", 200, w).x, 0, "kept inside on the left");
  assert.deepEqual(placePointerLabel(placed, 200, "14:05", 200, w).x, 175, "and on the right");
  assert.deepEqual(placePointerLabel(placed, 200, "14:05", 200, w).ticks.map((k) => k.label), ["09:00", "09:15", "09:30"]);
});

test("a press becomes a drag once it has moved DRAG_MIN_PX across", () => {
  assert.equal(DRAG_MIN_PX, 4);
  assert.equal(isDrag(100, 103), false);
  assert.equal(isDrag(100, 104), true);
  assert.equal(isDrag(100, 96), true);
});

test("dragStep: a drag follows the pointer and draws its band once it has moved DRAG_MIN_PX", () => {
  const pick = (a, b) => (Math.abs(b - a) >= 10 ? { from: a, to: b } : null);
  const start = { start: 50, end: 50, moved: false, row: false };
  assert.deepEqual(dragStep(null, 60, true, pick), { drag: null, redraw: false });
  assert.deepEqual(dragStep(start, 52, true, pick), { drag: { ...start, end: 52 }, redraw: false, spent: undefined });
  const moved = dragStep(start, 54, true, pick);
  assert.deepEqual(moved, { drag: { ...start, end: 54, moved: true }, redraw: true, spent: undefined });
  // Back under the threshold it stays a drag; the same column again changes nothing.
  assert.deepEqual(dragStep(moved.drag, 51, true, pick).drag, { ...start, end: 51, moved: true });
  assert.equal(dragStep(moved.drag, 54, true, pick).drag, moved.drag);
  assert.equal(dragStep(moved.drag, 54, true, pick).redraw, false);
});

test("dragStep: a drag let go outside the window is dropped, redrawn only if it showed a band", () => {
  const pick = () => null;
  assert.deepEqual(dragStep({ start: 5, end: 5, moved: false, row: false }, 9, false, pick), { drag: null, redraw: false });
  assert.deepEqual(dragStep({ start: 5, end: 30, moved: true, row: false }, 9, false, pick), { drag: null, redraw: true });
});

test("dragStep: a drag begun on a row spends its click only while the stretch it picks can be shown", () => {
  const pick = (a, b) => (Math.abs(b - a) >= 10 ? { from: a, to: b } : null);
  const row = { start: 50, end: 50, moved: false, row: true };
  assert.equal(dragStep(row, 52, true, pick).spent, undefined, "not yet a drag");
  assert.equal(dragStep(row, 55, true, pick).spent, false, "a drag too short to show: the click still clicks");
  assert.equal(dragStep(row, 70, true, pick).spent, true);
});

test("loadReach: never less than the start of yesterday (UTC); a wider window reaches its own start", () => {
  const now = Date.UTC(2026, 5, 10, 0, 30);
  const yesterday = Date.UTC(2026, 5, 9);
  for (const name of ["1h", "today", "24h"]) assert.equal(loadReach(name, now), Math.min(yesterday, windowStart(name, now)), name);
  assert.equal(loadReach("1h", now), yesterday);
  assert.equal(loadReach("72h", now), now - 72 * 3600000);
  assert.equal(loadReach("7d", now), now - 7 * 86400000);
});

test("toggleCollapsedGroup folds a space, unfolds a folded one, keeps the newest 200, and changes nothing it was given", () => {
  const groups = new Set(["a", "b"]);
  assert.deepEqual([...toggleCollapsedGroup(groups, "c")], ["a", "b", "c"]);
  assert.deepEqual([...toggleCollapsedGroup(groups, "a")], ["b"]);
  assert.deepEqual([...groups], ["a", "b"]);
  const full = new Set(Array.from({ length: MAX_COLLAPSED_GROUPS }, (_, i) => `s${i}`));
  const next = toggleCollapsedGroup(full, "new");
  assert.equal(next.size, MAX_COLLAPSED_GROUPS);
  assert.equal(next.has("s0"), false);
  assert.equal(next.has("new"), true);
});

// ---- status bars merged per column ----

test("a lone bar over whole columns keeps its true edges and its exact time", () => {
  // The 1h window, 60 columns: one column a minute. Blocked from 13:40:20 to 14:05:40.
  const lines = [st(at(13, 40) + 20000, "a1", null, "blocked"), st(at(14, 5) + 40000, "a1", "blocked", null)];
  const r = layoutTimeline(lines, [item()], { window: "1h", groupBy: "space" }, at(14, 30), { columns: 60 });
  const x = (ts) => (ts - at(13, 30)) / (60 * MIN);
  assert.deepEqual(rows(r)[0].bars, [
    { x0: 0, x1: x(at(13, 40) + 20000), status: "gap", ms: 10 * MIN + 20000 },
    { x0: x(at(13, 40) + 20000), x1: x(at(14, 5) + 40000), status: "blocked", ms: 25 * MIN + 20000 },
    { x0: x(at(14, 5) + 40000), x1: 1, status: "gap", ms: 24 * MIN + 20000 },
  ]);
});

test("a column several statuses share shows the one with the most time in it; a tie goes to the more urgent", () => {
  const props = { window: "1h", groupBy: "space" };
  const bars = (lines) => rows(layoutTimeline(lines, [item()], props, at(14, 30), { columns: 60 }))[0].bars;
  const c = at(14, 0); // a column boundary
  // working 40 s then blocked 20 s inside one column, then working again: one working bar.
  const short = bars([st(at(13, 30), "a1", null, "working"), st(c + 40000, "a1", "working", "blocked"), st(c + 60000, "a1", "blocked", "working")]);
  assert.deepEqual(short.map((b) => [b.status, b.ms]), [["working", 60 * MIN - 20000]]);
  // 30 s each: blocked wins the column, drawn a column wide, with its own time.
  const tie = bars([st(at(13, 30), "a1", null, "working"), st(c + 30000, "a1", "working", "blocked"), st(c + 60000, "a1", "blocked", "working")]);
  assert.deepEqual(tie.map((b) => [b.status, b.ms]), [["working", 30 * MIN], ["blocked", 30000], ["working", 29 * MIN]]);
  assert.deepEqual([tie[1].x0, tie[1].x1], [30 / 60, 31 / 60]);
  // A gap ranks last: a recorded status takes a column it shares half and half with a gap, and
  // both keep their edges and their time.
  const gap = bars([st(c + 30000, "a1", null, "idle")]);
  assert.deepEqual(gap.map((b) => [b.status, b.ms]), [["gap", 30 * MIN + 30000], ["idle", 29 * MIN + 30000]]);
  assert.equal(gap[1].x0, 30.5 / 60);
});

test("the column at now shows the status at now, though it began seconds ago, on the 7d window", () => {
  const now = at(14, 30);
  const lines = [st(now - 7 * 24 * 60 * MIN, "a1", null, "working"), st(now - 5000, "a1", "working", "blocked")];
  const props = { window: "7d", groupBy: "space" };
  const bars = rows(layoutTimeline(lines, [item()], props, now, { columns: 276 }))[0].bars;
  assert.deepEqual(bars.map((b) => [b.status, b.x0, b.x1]), [["working", 0, 275 / 276], ["blocked", 275 / 276, 1]]);
  assert.equal(bars[1].ms, 5000);
  // Not in a stretch that ends before now.
  const range = { from: now - 60 * MIN, to: now - 10 * MIN };
  assert.deepEqual(rows(layoutTimeline(lines, [item()], props, now, { columns: 276, range }))[0].bars.map((b) => b.status), ["working"]);
});

test("a bar trimmed to the column at now never stays narrower than a column", () => {
  // 1h, 60 columns: working, blocked from column 58 + 30 s, done from column 59 + 40 s.
  const col = (k) => at(13, 30) + k * MIN;
  const lines = [
    st(col(0), "a1", null, "working"), st(col(58) + 30000, "a1", "working", "blocked"), st(col(59) + 40000, "a1", "blocked", "done"),
  ];
  const bars = rows(layoutTimeline(lines, [item()], { window: "1h", groupBy: "space" }, at(14, 30), { columns: 60 }))[0].bars;
  assert.deepEqual(bars.map((b) => [b.status, b.x0, b.x1]), [["working", 0, 59 / 60], ["done", 59 / 60, 1]]);
  assert.equal(bars[1].ms, 20000);
});


test("a restarted agent's row shows its predecessors' bars before its own, the time between a gap", () => {
  const lines = [
    start(at(13, 35)), st(at(13, 35), "old", null, "blocked"), st(at(13, 45), "old", "blocked", null),
    start(at(14)), st(at(14), "a1", null, "working"),
  ];
  const props = { window: "1h", groupBy: "space" };
  const plain = layoutTimeline(lines, [item()], props, at(14, 30));
  assert.deepEqual(rows(plain)[0].bars.map((b) => b.status), ["gap", "working"]);
  const r = layoutTimeline(lines, [item()], props, at(14, 30), { stitched: new Map([["a1", ["old"]]]) });
  assert.equal(rows(r).length, 1, "one row");
  assert.deepEqual(rows(r)[0].bars, [
    { x0: 0, x1: 5 / 60, status: "gap", ms: 5 * MIN },
    { x0: 5 / 60, x1: 15 / 60, status: "blocked", ms: 10 * MIN },
    { x0: 15 / 60, x1: 0.5, status: "gap", ms: 15 * MIN },
    { x0: 0.5, x1: 1, status: "working", ms: 30 * MIN },
  ]);
});

test("a predecessor's bars stop where the next key's begin, and a provider's spans for it are not taken", () => {
  // The old key never got its gone line: its segment would run to now.
  const lines = [st(at(13, 40), "old", null, "blocked"), st(at(14), "a1", null, "working")];
  const merge = (segs) => new Map([...segs, ["old", [{ from: at(13, 30), to: at(14, 30), status: "done" }]]]);
  const r = layoutTimeline(lines, [item()], { window: "1h", groupBy: "space" }, at(14, 30), { merge, stitched: new Map([["a1", ["old"]]]) });
  assert.deepEqual(rows(r)[0].bars.map((b) => [b.status, b.ms]), [["gap", 10 * MIN], ["blocked", 20 * MIN], ["working", 30 * MIN]]);
});

test("a live agent with no line yet never shows an earlier terminal's open status at now", () => {
  const lines = [st(at(13, 40), "old", null, "working")];
  const it = item({ status: "blocked" });
  const r = layoutTimeline(lines, [it], { window: "1h", groupBy: "space" }, at(14, 30), { stitched: predecessors(lines, [it]) });
  assert.notEqual(rows(r)[0].bars.at(-1).status, "working");
});

// ---- closed agents keep a row for their recorded activity ----

const stx = (ts, k, from, to, over = {}) => ({ ...st(ts, k, from, to), ...over });
const H1 = { window: "1h", groupBy: "space" };
// c1 ("web" in atlas) worked from 13:00, was idle from 14:00 and went at 14:20.
const closedWeb = (over = {}) => [
  start(at(13)), st(at(13), "a1", null, "working"),
  stx(at(13), "c1", null, "working", { tab: "web", ...over }),
  stx(at(14), "c1", "working", "idle", { tab: "web", ...over }),
  stx(at(14, 20), "c1", "idle", null, { tab: "web", ...over }),
];

test("a closed agent with activity in the window gets a muted row after the live ones; its track is empty after it went", () => {
  const r = layoutTimeline(closedWeb(), [item()], H1, at(14, 30));
  assert.deepEqual(r.groups.map((g) => [g.space, g.name]), [["sp1", "atlas"]]);
  const [live, closed] = r.groups[0].rows;
  assert.equal(live.key, "a1");
  assert.equal(live.closed, undefined, "a live row is as it was");
  assert.deepEqual([closed.key, closed.tab, closed.sub, closed.closed, closed.tip], ["c1", "web", false, true, "web · closed 10m ago"]);
  assert.deepEqual(closed.bars, [
    { x0: 0, x1: 0.5, status: "working", ms: 30 * MIN },
    { x0: 0.5, x1: 50 / 60, status: "idle", ms: 20 * MIN },
  ]);
  assert.deepEqual([closed.lanes, closed.clashes, closed.handoffs, closed.messages], [[], [], [], []]);
});

test("a closed agent whose activity is all before the window, or outside the zoom, has no row", () => {
  const before = closedWeb().filter((l) => l.k !== "c1" || l.ts < at(14));
  before.push(stx(at(13, 20), "c1", "working", null, { tab: "web" }));
  assert.deepEqual(rows(layoutTimeline(before, [item()], H1, at(14, 30))).map((x) => x.key), ["a1"]);
  const zoomed = (range) => rows(layoutTimeline(closedWeb(), [item()], H1, at(14, 30), { range })).map((x) => x.key);
  assert.deepEqual(zoomed({ from: at(14, 22), to: at(14, 28) }), ["a1"], "the zoom range excludes it");
  assert.deepEqual(zoomed({ from: at(14, 10), to: at(14, 28) }), ["a1", "c1"], "the zoom range holds some of it");
});

test("a closed terminal joined to a live row by the restart rule has no row of its own", () => {
  const lines = [start(at(13, 40)), st(at(13, 40), "old", null, "working"), st(at(13, 50), "old", "working", null),
    st(at(13, 55), "a1", null, "idle")];
  const items = [item()];
  const r = layoutTimeline(lines, items, H1, at(14, 30), { stitched: predecessors(lines, items, { closed: true }) });
  assert.deepEqual(rows(r).map((x) => x.key), ["a1"]);
});

test("closed terminals of one agent restarted several times are one row, under the newest", () => {
  const web = { tab: "web" };
  const lines = [start(at(13, 35)), st(at(13, 35), "a1", null, "working"),
    stx(at(13, 35), "k1", null, "working", web), stx(at(13, 40), "k1", "working", null, web),
    stx(at(13, 45), "k2", null, "blocked", web), stx(at(14), "k2", "blocked", null, web)];
  const items = [item()];
  const r = layoutTimeline(lines, items, H1, at(14, 30), { stitched: predecessors(lines, items, { closed: true }) });
  assert.deepEqual(rows(r).map((x) => x.key), ["a1", "k2"]);
  assert.deepEqual(rows(r)[1].bars.map((b) => b.status), ["gap", "working", "gap", "blocked"]);
  assert.equal(rows(r)[1].bars.at(-1).x1, 0.5, "empty after the newest went");
});

test("a closed sub-agent has no row", () => {
  const r = layoutTimeline(closedWeb({ sub: true }), [item()], H1, at(14, 30));
  assert.deepEqual(rows(r).map((x) => x.key), ["a1"]);
});

test("a key live now but not shown (in known) is no closed row", () => {
  const r = layoutTimeline(closedWeb(), [item()], H1, at(14, 30), { known: [item(), item({ key: "c1", tab: "web", sub: true })] });
  assert.deepEqual(rows(r).map((x) => x.key), ["a1"]);
});

test("a space with only closed rows gets its heading after the live spaces, and folds under a key of its own", () => {
  const r = layoutTimeline(closedWeb({ space: "borealis" }), [item()], H1, at(14, 30));
  assert.deepEqual(r.groups.map((g) => [g.name, g.rows.map((x) => x.key), g.closedOnly]), [["atlas", ["a1"], undefined], ["borealis", ["c1"], true]]);
  assert.equal(r.groups[1].space, "closed:borealis");
  const shut = layoutTimeline(closedWeb({ space: "borealis" }), [item()], H1, at(14, 30), { collapsed: new Set(["closed:borealis"]) });
  assert.deepEqual([shut.groups[1].rows, shut.groups[1].collapsed, shut.groups[1].track], [[], true, undefined], "folded: no rows, no track");
});

test("a folded space hides its closed rows like its live ones; its summary counts only live agents", () => {
  const items = [item({ status: "blocked" })];
  const r = layoutTimeline(closedWeb(), items, H1, at(14, 30), { collapsed: new Set(["sp1"]) });
  const [{ track, ...g }] = r.groups;
  assert.deepEqual(g, { space: "sp1", name: "atlas", number: 1, rows: [], collapsed: true, marks: { blocked: 1, done: 0 }, summary: "1 blocked" });
  assert.deepEqual(track.bars.map((x) => x.status), ["working"], "the track is the live agent's alone");
});

test("closed rows come newest first by their last line, after the live rows; with groupBy none after every live row", () => {
  const lines = [start(at(13, 35)), st(at(13, 35), "a1", null, "working"),
    stx(at(13, 40), "c1", null, "working", { tab: "web" }), stx(at(14), "c1", "working", null, { tab: "web" }),
    stx(at(13, 40), "c2", null, "idle", { tab: "docs" }), stx(at(14, 10), "c2", "idle", null, { tab: "docs" }),
    stx(at(13, 40), "c3", null, "idle", { tab: "ops", space: "borealis" }), stx(at(14, 5), "c3", "idle", null, { tab: "ops", space: "borealis" })];
  const items = [item(), item({ key: "q1", space: "sp2", spaceName: "borealis", tab: "two" })];
  const bySpace = layoutTimeline(lines, items, H1, at(14, 30));
  assert.deepEqual(bySpace.groups.map((g) => g.rows.map((x) => x.key)), [["a1", "c2", "c1"], ["q1", "c3"]]);
  const flat = layoutTimeline(lines, items, { window: "1h", groupBy: "none" }, at(14, 30));
  assert.deepEqual(flat.groups[0].rows.map((x) => [x.key, x.tab]),
    [["a1", "atlas / api"], ["q1", "borealis / two"], ["c2", "atlas / docs"], ["c3", "borealis / ops"], ["c1", "atlas / web"]]);
});

test("a terminal left open in the record and not live ends at the record's last line before the next start, or at its last line", () => {
  // No gone line; a start at 14:10 follows. The last line before it is a beat at 14:05.
  const lines = [start(at(13, 40)), stx(at(13, 40), "c1", null, "working", { tab: "web" }), { v: 1, t: "beat", ts: at(14, 5) },
    start(at(14, 10)), st(at(14, 10), "a1", null, "idle")];
  const closed = rows(layoutTimeline(lines, [item()], H1, at(14, 30))).find((x) => x.key === "c1");
  assert.deepEqual(closed.bars, [{ x0: 0, x1: 1 / 6, status: "gap", ms: 10 * MIN }, { x0: 1 / 6, x1: 7 / 12, status: "working", ms: 25 * MIN }]);
  assert.equal(closed.tip, "web · closed 25m ago");
  // No start after it: the record's last line (a1's at 14:10) ends it.
  const noStart = [start(at(13, 40)), stx(at(13, 40), "c1", null, "working", { tab: "web" }), st(at(14, 10), "a1", null, "idle")];
  const c = rows(layoutTimeline(noStart, [item()], H1, at(14, 30))).find((x) => x.key === "c1");
  assert.equal(c.bars.at(-1).x1, 2 / 3);
  assert.equal(c.bars.at(-1).status, "working");
});

test("closed rows find their keys in one pass over the lines", () => {
  const lines = [start(0)];
  for (let i = 0; i < 60000; i++) lines.push(stx(i * 10000, `k${i % 40}`, "idle", "working", { tab: `name${i % 40}` }));
  let reads = 0;
  const counted = new Proxy(lines, {
    get(target, prop, receiver) {
      if (typeof prop === "string" && /^\d+$/.test(prop)) reads++;
      return Reflect.get(target, prop, receiver);
    },
  });
  const now = 600000000;
  const r = layoutTimeline(counted, [], { window: "7d", groupBy: "space" }, now, { columns: 300 });
  assert.equal(rows(r).length, 40);
  assert.equal(reads, 2 * lines.length, "segments' pass and the closed keys' pass");
});

test("columns given as a function is asked once, with every drawn row's name, closed ones included, before any bar is built", () => {
  const items = [item(), item({ key: "q1", space: "sp2", spaceName: "borealis", tab: "two", status: "blocked" })];
  const asked = [];
  const columns = (heads) => {
    asked.push(heads);
    return 60;
  };
  const r = layoutTimeline(closedWeb(), items, H1, at(14, 30), { columns, collapsed: new Set(["sp2"]) });
  assert.equal(asked.length, 1, "asked once");
  assert.deepEqual(asked[0].map((h) => [h.tab, Boolean(h.sub), Boolean(h.track)]),
    [["atlas", false, true], ["api", false, false], ["web", false, false], ["borealis", false, true], ["two", false, false]],
    "every heading and every agent's name, the folded space's too");
  assert.deepEqual(r, layoutTimeline(closedWeb(), items, H1, at(14, 30), { columns: 60, collapsed: new Set(["sp2"]) }));
});

test("a live row's segments are laid out as they are, not copied, when nothing cuts them", () => {
  const lines = [start(at(13, 40)), st(at(13, 40), "a1", null, "working"), st(at(14), "a1", "working", "idle")];
  const plain = layoutTimeline(lines, [item()], H1, at(14, 30), { columns: 60 });
  // A merge whose list for a1 refuses to be copied by filter or map.
  const merge = (segs) => {
    const out = new Map(segs);
    const list = [...segs.get("a1")];
    list.filter = list.map = () => assert.fail("copied");
    out.set("a1", list);
    return out;
  };
  assert.deepEqual(layoutTimeline(lines, [item()], H1, at(14, 30), { columns: 60, merge }), plain);
});

// ---- wider steps from the per-column tallies ----

// One agent in the 1h window on 60 columns (a minute each), its status changing at `changes`
// ([seconds from the window's start, status]).
const tallied = (changes, options) => {
  const from = at(13, 30);
  const lines = changes.map(([s, to], i) => st(from + s * 1000, "a1", i ? changes[i - 1][1] : null, to));
  return layoutTimeline(lines, [item()], { window: "1h", groupBy: "space" }, at(14, 30), { columns: 60, ...options });
};

test("a wider step merges whole columns: each group shows the status with the most time in it, a tie to the more urgent", () => {
  // Step 4 on 60 columns: 15 groups of 4 minutes. In the group from 0:20 to 0:24, working holds
  // 180 s and blocked 60 s; in the next, idle and blocked hold 120 s each.
  const r = tallied([[0, "working"], [1380, "blocked"], [1440, "idle"], [1560, "blocked"], [1680, "working"]], { step: 4 });
  const row = rows(r)[0];
  assert.equal(r.step, 4);
  assert.deepEqual(row.drawn.map((b) => [b.status, Math.round(b.x0 * 60), Math.round(b.x1 * 60)]), [
    ["working", 0, 24], ["blocked", 24, 28], ["working", 28, 60],
  ]);
  // Blocked won its group on a tie; the minute it held before that group is in working's group.
  // Every edge is a group's edge.
  assert.ok(row.drawn.every((b) => Number.isInteger(b.x0 * 15) && Number.isInteger(b.x1 * 15)));
  // The bars kept for the hover are the 1 px ones, with each status's true time.
  assert.deepEqual(row.bars.map((b) => [b.status, b.ms]), [
    ["working", 1380000], ["blocked", 60000], ["idle", 120000], ["blocked", 120000], ["working", 1920000],
  ]);
});

test("at a wider step the column at now alone shows the status at now, the rest of its group its own; a closed agent's bars end where it went", () => {
  const now = tallied([[0, "working"], [3590, "blocked"]], { step: 6 });
  assert.deepEqual(rows(now)[0].drawn.map((b) => [b.status, Math.round(b.x0 * 60), Math.round(b.x1 * 60)]), [["working", 0, 59], ["blocked", 59, 60]]);
  // A block that ended just before now stays in its group.
  const ended = tallied([[0, "working"], [3240, "blocked"], [3540, "idle"]], { step: 6 });
  assert.deepEqual(rows(ended)[0].drawn.map((b) => [b.status, Math.round(b.x0 * 60), Math.round(b.x1 * 60)]), [["working", 0, 54], ["blocked", 54, 59], ["idle", 59, 60]]);
  const from = at(13, 30);
  const lines = [st(from, "gone", null, "working"), st(from + 1500000, "gone", "working", null)];
  const closed = rows(layoutTimeline(lines, [], { window: "1h", groupBy: "space" }, at(14, 30), { columns: 60, step: 6 }))[0];
  assert.equal(closed.closed, true);
  assert.deepEqual(closed.drawn.map((b) => [b.status, b.x0, b.x1]), [["working", 0, 25 / 60]]);
});

test("a wider step's groups are whole columns, also at a width the step does not divide; every bar edge is a group's edge", () => {
  const r = tallied(Array.from({ length: 120 }, (_, i) => [i * 30, ["working", "blocked", "done", "idle"][(i * 7) % 4]]), { step: 7 });
  const edges = rows(r)[0].drawn.flatMap((b) => [b.x0 * 60, b.x1 * 60]);
  const grid = [...groupEdges(60, 7), 59];
  assert.ok(edges.every((x) => grid.some((e) => Math.abs(e - x) < 1e-9)), "on the grid, or the column at now");
  assert.ok(rows(r)[0].drawn.every((b) => Math.round((b.x1 - b.x0) * 60) >= 7 || b.x1 === 1 || b.x1 === 59 / 60), "no bar narrower than the step but at now");
  assert.ok(rows(r)[0].drawn.length <= Math.floor(60 / 7));
});

test("at a step that does not divide the track every group is whole px columns and shows the status with the most time in it", () => {
  const statuses = ["working", "blocked", "done", "idle", "gap"];
  const rank = (status) => RANK[status] ?? 99;
  const from = at(12, 0) - 24 * 60 * MIN, to = at(12, 0);
  let seed = 5;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  // A day of pieces a few minutes long, end to end.
  const pieces = [];
  for (let t = from; t < to;) {
    const next = Math.min(to, t + 1000 * Math.round(30 + rnd() * 600));
    const status = statuses[Math.floor(rnd() * 5)];
    if (pieces.at(-1)?.status === status) pieces.at(-1).to = next;
    else pieces.push({ from: t, to: next, status });
    t = next;
  }
  let groups = 0, right = 0;
  for (const cols of [159, 262, 279, 436, 1519]) {
    const tally = finish(statusTally(pieces, from, to, cols));
    for (const step of [2, 3, 4, 5, 7, 9, 13, 77]) {
      const edges = groupEdges(cols, step);
      assert.equal(edges.length - 1, Math.floor(cols / step));
      const widths = edges.slice(1).map((e, k) => e - edges[k]);
      assert.ok(edges.every(Number.isInteger) && Math.min(...widths) >= step && Math.max(...widths) - Math.min(...widths) <= 1, `${cols}/${step}: whole px, nearly one width, never under the step`);
      assert.deepEqual([edges[0], edges.at(-1)], [0, cols]);
      const shown = new Map();
      // Runs are in px columns: a group shows what its first column's run shows.
      for (const r of runsFromTally({ tally, present: null, endX: 1 }, edges)) for (let k = 0; k + 1 < edges.length; k++) if (r.from <= edges[k] && edges[k] < r.to) shown.set(k, r.status);
      for (let k = 0; k + 1 < edges.length; k++) {
        // The time each status really holds between the group's edges, from the pieces.
        const a = from + (edges[k] * (to - from)) / cols, b = from + (edges[k + 1] * (to - from)) / cols;
        const held = new Map();
        for (const p of pieces) {
          const t = Math.min(p.to, b) - Math.max(p.from, a);
          if (t > 0) held.set(p.status, (held.get(p.status) ?? 0) + t);
        }
        const most = Math.max(...held.values());
        const winners = [...held].filter(([, t]) => most - t < 1e-3).map(([status]) => status).sort((x, y) => rank(x) - rank(y));
        groups++;
        if (shown.get(k) === winners[0]) right++;
      }
    }
  }
  assert.ok(groups > 3000);
  assert.equal(right, groups, `${right} of ${groups} groups show the status with the most time`);
});

test("at a wider step a lane strip's hover gives the time its area really holds in its groups", () => {
  const from = at(13, 30), now = at(14, 30);
  const spans = [{ from, to: from + 10.5 * MIN, area: "api" }, { from: from + 10.5 * MIN, to: from + 30 * MIN, area: "web" }];
  const tracks = { lanes: new Map([["a1", [{ sub: null, spans }]]]), clashList: [], handoffList: [], msgList: [], areas: ["api", "web"] };
  const model = layoutTimeline([], [item()], { window: "1h", groupBy: "space" }, now, { columns: 60, tracks, activityStep: 7 });
  // Eight groups, their edges at px 0, 8, 15, 23, 30...: api holds the first; web the most of the second.
  assert.deepEqual(groupEdges(60, 7).slice(0, 5), [0, 8, 15, 23, 30]);
  assert.deepEqual(rows(model)[0].lanes[0].spans.map((s) => [s.area, s.ms, Math.round(s.x0 * 600) / 10, Math.round(s.x1 * 600) / 10]),
    [["api", 8 * MIN, 0, 8], ["web", 19.5 * MIN, 8, 30]]);
});

// Twelve agents changing every few minutes for a day, and the limit that puts their bars over it.
const busyRows = () => {
  const now = at(12, 0), from = now - 24 * 60 * MIN;
  const items = Array.from({ length: 12 }, (_, i) => item({ key: `k${i}`, tab: `agent-${i}` }));
  const lines = [start(from)];
  let seed = 3;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const was = items.map(() => null), next = items.map(() => from);
  for (let ts = from; ts < now; ts += MIN) {
    items.forEach((it, i) => {
      if (ts < next[i]) return;
      const to = ["working", "blocked", "done", "idle"][Math.floor(rnd() * 4)];
      if (to === was[i]) return;
      lines.push({ ...st(ts, it.key, was[i], to), tab: it.tab });
      was[i] = to;
      next[i] = ts + (2 + rnd() * 6) * MIN;
    });
  }
  return { lines, items, now, props: { window: "24h", groupBy: "space" } };
};

test("every row is laid out from its segments once per build, whatever step is found", () => {
  const { lines, items, now, props } = busyRows();
  const fine = layoutTimeline(lines, items, props, now, { columns: 250, limit: Infinity });
  assert.deepEqual([fine.step, fine.layouts], [1, 12]);
  for (const limit of [1200, 600, 200]) {
    const model = layoutTimeline(lines, items, props, now, { columns: 250, limit });
    assert.ok(model.step > 1, `limit ${limit}: step ${model.step}`);
    assert.equal(model.layouts, 12, `limit ${limit}: one layout a row`);
    assert.ok(drawUnits(model) <= limit, `limit ${limit}: ${drawUnits(model)} units`);
    assert.deepEqual(rows(model).map((r) => r.bars), rows(fine).map((r) => r.bars), "the 1 px bars are the same");
  }
});

test("the layout pauses as it goes: run in slices it counts no more than a slice and a chunk at a time, and gives the same model", () => {
  const { lines, items, now, props } = busyRows();
  const whole = layoutTimeline(lines, items, props, now, { columns: 250, limit: 600 });
  const steps = layoutTimelineSteps(lines, items, props, now, { columns: 250, limit: 600 });
  const slice = 3000;
  let slices = 0, r;
  meter.most = 0;
  do {
    meter.spent = 0;
    r = advance(steps, slice);
    slices++;
  } while (!r.done);
  assert.ok(slices > 5, `${slices} slices`);
  assert.ok(meter.most <= slice + 2 * CHUNK, `${meter.most} units in one slice`);
  assert.deepEqual(r.value, whole);
});

test("a coarse layout draws every row at one wide step, with no activity, and its bars are what the hover reads", () => {
  const { lines, items, now, props } = busyRows();
  const tracks = { lanes: new Map([["k0", [{ sub: null, spans: [{ from: now - 3600000, to: now, area: "api" }] }]]]), clashList: [], handoffList: [], msgList: [], areas: ["api"] };
  const model = layoutTimeline(lines, items, props, now, { columns: 250, tracks, coarse: true });
  assert.deepEqual([model.step, model.activityStep, model.layouts], [COARSE_STEP, 1, 0]);
  for (const row of rows(model)) {
    assert.equal(row.drawn, undefined);
    assert.ok(row.bars.length <= Math.floor(250 / COARSE_STEP));
    assert.deepEqual([row.lanes, row.clashes, row.handoffs, row.messages, row.moreLanes], [[], [], [], [], 0]);
  }
  assert.deepEqual(model.legend, { areas: [], more: 0 });
});

// ---- the list: every space, its number and marks, a folded space's one track ----

const SPACES = [{ id: "sp1", name: "atlas" }, { id: "sp2", name: "borealis" }, { id: "sp3", name: "orchard" }];
const L1 = { window: "1h", groupBy: "space" };
const cells = (bars, cols) => bars.map((b) => [b.status, Math.round(b.x0 * cols), Math.round(b.x1 * cols)]);

test("every space is listed in Herdr's order and numbered; a space with no agents is a bare group; rows keep item order whatever their status", () => {
  const items = [
    item({ key: "q1", space: "sp2", spaceName: "borealis", tab: "two", status: "idle" }),
    item({ key: "q2", space: "sp2", spaceName: "borealis", tab: "three", status: "blocked" }),
    item({ key: "p1", tab: "one", status: "done" }),
  ];
  const r = layoutTimeline([], items, L1, at(14, 30), { spaces: SPACES });
  assert.deepEqual(r.groups.map((g) => [g.space, g.name, g.number, g.empty === true, g.rows.map((x) => x.key)]),
    [["sp1", "atlas", 1, false, ["p1"]], ["sp2", "borealis", 2, false, ["q1", "q2"]], ["sp3", "orchard", 3, true, []]]);
  assert.deepEqual(r.groups.map((g) => g.marks), [{ blocked: 0, done: 1 }, { blocked: 1, done: 0 }, { blocked: 0, done: 0 }]);
  assert.deepEqual(rows(r).map((x) => x.status), ["done", "idle", "blocked"], "each row carries its live status");
  // A space Herdr does not list (yet) comes after, numbered on.
  const more = layoutTimeline([], [...items, item({ key: "z1", space: "sp9", spaceName: "zeta", tab: "z" })], L1, at(14, 30), { spaces: SPACES });
  assert.deepEqual(more.groups.map((g) => [g.space, g.number]), [["sp1", 1], ["sp2", 2], ["sp3", 3], ["sp9", 4]]);
  // Without the list: the spaces the items are in, as before, numbered too.
  assert.deepEqual(layoutTimeline([], items, L1, at(14, 30)).groups.map((g) => [g.space, g.number]), [["sp2", 1], ["sp1", 2]]);
  // groupBy none: one group, no heading, no number.
  assert.deepEqual(layoutTimeline([], items, { ...L1, groupBy: "none" }, at(14, 30), { spaces: SPACES }).groups.map((g) => [g.name, g.number]), [["", undefined]]);
});

test("closed agents of a space that has no live agent stay under that space's heading", () => {
  const r = layoutTimeline(closedWeb({ space: "orchard" }), [item()], L1, at(14, 30), { spaces: SPACES });
  assert.deepEqual(r.groups.map((g) => [g.space, g.rows.map((x) => x.key), g.empty === true, g.closedOnly]),
    [["sp1", ["a1"], false, undefined], ["sp2", [], true, undefined], ["sp3", ["c1"], true, undefined]]);
});

// a1 working throughout; a2 idle, blocked for one minute at 14:00, done from 14:20 to now.
const busyPair = () => [
  start(at(13, 30)), st(at(13, 30), "a1", null, "working"), st(at(13, 30), "a2", null, "idle"),
  st(at(14), "a2", "idle", "blocked"), st(at(14, 1), "a2", "blocked", "idle"), st(at(14, 20), "a2", "idle", "done"),
];
const pair = () => [item({ key: "a1" }), item({ key: "a2", tab: "web", status: "done" })];

test("a folded space draws one track: per column the most urgent of what its rows show, a blocked minute among them; an open space draws none", () => {
  const opts = { spaces: [SPACES[0]], columns: 60 };
  const open = layoutTimeline(busyPair(), pair(), L1, at(14, 30), opts);
  assert.equal(open.groups[0].track, undefined, "an open space has no track of its own");
  const shut = layoutTimeline(busyPair(), pair(), L1, at(14, 30), { ...opts, collapsed: new Set(["sp1"]) });
  const g = shut.groups[0];
  assert.deepEqual([g.rows, g.collapsed, g.marks], [[], true, { blocked: 0, done: 1 }]);
  assert.equal(g.track.key, "space:sp1");
  assert.deepEqual(cells(g.track.bars, 60), [["working", 0, 30], ["blocked", 30, 31], ["working", 31, 50], ["done", 50, 60]]);
  assert.equal(g.track.bars[1].ms, MIN, "a bar's time is the time its columns show");
  assert.ok(drawUnits(shut) < drawUnits(open), "one track costs less to draw than its rows");
  // Not recorded only where every agent is.
  const late = [start(at(13, 40)), st(at(13, 40), "a1", null, "working"), st(at(13, 50), "a2", null, "idle")];
  const lateShut = layoutTimeline(late, pair(), L1, at(14, 30), { ...opts, collapsed: new Set(["sp1"]) });
  assert.deepEqual(cells(lateShut.groups[0].track.bars, 60).slice(0, 2), [["gap", 0, 10], ["working", 10, 60]]);
});

test("the column at now shows the most urgent state at now; at a wider step a space track shows what its rows show there", () => {
  // a2 was blocked until a moment ago: the last column holds blocked time, but at now it is idle.
  const now = at(14, 30);
  const lines = [start(at(13, 30)), st(at(13, 30), "a1", null, "working"), st(at(13, 30), "a2", null, "blocked"), st(now - 20000, "a2", "blocked", "idle")];
  const items = [item({ key: "a1" }), item({ key: "a2", tab: "web", status: "idle" })];
  const g = layoutTimeline(lines, items, L1, now, { columns: 60, collapsed: new Set(["sp1"]) }).groups[0];
  assert.deepEqual(cells(g.track.bars, 60), [["blocked", 0, 59], ["working", 59, 60]]);
  // A blocked minute in a group of 7.5 minutes loses it in its row, and so in the track.
  for (const extra of [{ coarse: true }, { step: 8 }]) {
    const label = JSON.stringify(extra);
    const o = { columns: 64, ...extra };
    const open = layoutTimeline(busyPair(), pair(), L1, at(14, 30), o);
    const shut = layoutTimeline(busyPair(), pair(), L1, at(14, 30), { ...o, collapsed: new Set(["sp1"]) });
    assert.equal(shut.step, 8, label);
    const show = (bars) => bars.some((b) => b.status === "blocked");
    assert.equal(show(shut.groups[0].track.drawn ?? shut.groups[0].track.bars), false, label);
    assert.equal(open.groups[0].rows.some((r) => show(r.drawn ?? r.bars)), false, label);
  }
});

// The status a row's bars show at the middle of column c of `cols`.
const shownAt = (bars, c, cols) => bars.find((b) => b.x0 <= (c + 0.5) / cols && (c + 0.5) / cols < b.x1)?.status ?? null;
// One space's units: its track or its rows, with the ticks and the now line each row carries.
const spaceUnits = (model, space) => drawUnits({ ...model, groups: model.groups.filter((g) => g.space === space) });

// One agent working, blocked for 5 s every 2 minutes: every blip shorter than a column.
const blips = () => {
  const lines = [start(at(13, 30)), st(at(13, 30), "a1", null, "working")];
  for (let m = 31; m < 90; m += 2) {
    const t = at(13) + m * MIN;
    lines.push(st(t + 20000, "a1", "working", "blocked"), st(t + 25000, "a1", "blocked", "working"));
  }
  return lines;
};

test("a folded space's track shows per column the most urgent of what its rows show there, and costs no more than they do", () => {
  const opts = { spaces: [SPACES[0]], columns: 60 };
  const open = layoutTimeline(blips(), [item()], L1, at(14, 30), opts);
  const shut = layoutTimeline(blips(), [item()], L1, at(14, 30), { ...opts, collapsed: new Set(["sp1"]) });
  assert.deepEqual(open.groups[0].rows[0].bars.map((b) => b.status), ["working"], "the row: blips shorter than a column lose it");
  assert.deepEqual(shut.groups[0].track.bars.map((b) => b.status), ["working"], "the track shows what the row shows");
  assert.ok(spaceUnits(shut, "sp1") <= spaceUnits(open, "sp1"), `${spaceUnits(shut, "sp1")} <= ${spaceUnits(open, "sp1")} units`);
  // A blocked agent stays blocked at now in the track, though its blocked spell began inside the column.
  const now = at(14, 30);
  const late = [...blips().filter((l) => l.ts < now - 30000), st(now - 20000, "a1", "working", "blocked")];
  const lateShut = layoutTimeline(late, [item({ status: "blocked" })], L1, now, { ...opts, collapsed: new Set(["sp1"]) });
  assert.equal(lateShut.groups[0].track.bars.at(-1).status, "blocked", "the column at now shows a blocked agent");
});

// The most urgent of some statuses (null for none): blocked, done, working, idle, not recorded last.
const URGENT = ["blocked", "done", "working", "idle", "gap"];
const mostUrgent = (list) => list.filter(Boolean).sort((p, q) => URGENT.indexOf(p) - URGENT.indexOf(q))[0] ?? null;
// The parts a view at `step` draws: its groups, the last one split before the column at now.
const partsAt = (cols, step, nowShown) => {
  const edges = [];
  const groups = Math.max(1, Math.floor(cols / step));
  for (let k = 0; k <= groups; k++) edges.push(Math.round((k * cols) / groups));
  const parts = edges.slice(1).map((e, k) => [edges[k], e]);
  if (nowShown && step > 1) parts.splice(-1, 1, [edges.at(-2), cols - 1], [cols - 1, cols]);
  return parts.filter(([p, q]) => q > p);
};

// Seeded scenarios: 1 to 4 agents over two spaces, states often shorter than a column.
function scenarios(n, cols) {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const S = ["working", "idle", "blocked", "done"];
  const windows = { "1h": 60, "24h": 1440, "7d": 10080 };
  const out = [];
  for (let i = 0; i < n; i++) {
    const win = Object.keys(windows)[i % 3], span = windows[win] * MIN, now = at(14, 30);
    const lines = [start(now - span - MIN)], items = [];
    for (let a = 0; a < 1 + (i % 4); a++) {
      const k = `a${a}`, sp = a % 2 ? SPACES[1] : SPACES[0];
      let t = now - span + rnd() * span * 0.3 * (a % 2), cur = null;
      while (t < now) {
        const nx = S[Math.floor(rnd() * 4)];
        if (nx !== cur) {
          lines.push({ ...st(Math.round(t), k, cur, nx), space: sp.name });
          cur = nx;
        }
        t += rnd() < 0.5 ? (rnd() * span) / cols * 0.6 : (rnd() * span) / 8;
      }
      items.push(item({ key: k, tab: `t${a}`, space: sp.id, spaceName: sp.name, status: cur ?? "idle" }));
    }
    lines.sort((p, q) => p.ts - q.ts);
    out.push({ win, now, lines, items });
  }
  return out;
}

// Folded and open at the same step: per part, the track shows the most urgent of what the open
// rows show there; each folded space costs no more than its open rows; at now, an agent blocked
// or done now is shown in the current look in both.
function agree({ win, now, lines, items }, cols, extra, label) {
  const L = { window: win, groupBy: "space" }, opts = { spaces: SPACES.slice(0, 2), columns: cols, limit: Infinity, ...extra };
  const open = layoutTimeline(lines, items, L, now, opts);
  const shut = layoutTimeline(lines, items, L, now, { ...opts, collapsed: new Set(["sp1", "sp2"]) });
  assert.equal(open.step, shut.step, label);
  let compared = 0;
  for (const g of shut.groups.filter((x) => x.track)) {
    const rowsOpen = open.groups.find((x) => x.space === g.space).rows;
    const track = g.track.drawn ?? g.track.bars;
    for (const [p, q] of partsAt(cols, open.step, open.nowShown)) {
      const mid = (p + q) / 2 / cols;
      const shown = rowsOpen.map((r) => (r.drawn ?? r.bars).find((b) => b.x0 <= mid && mid < b.x1)?.status ?? null);
      const inTrack = track.find((b) => b.x0 <= mid && mid < b.x1)?.status ?? null;
      assert.equal(inTrack, mostUrgent(shown), `${label} ${win} space ${g.space} columns ${p}-${q}: rows show ${shown.join(",")}`);
    }
    assert.ok(spaceUnits(shut, g.space) <= spaceUnits(open, g.space), `${label} ${win} ${g.space}: ${spaceUnits(shut, g.space)} <= ${spaceUnits(open, g.space)}`);
    const waiting = rowsOpen.map((r) => items.find((it) => it.key === r.key).status).filter((s) => s === "blocked" || s === "done");
    if (waiting.length) {
      const now1 = mostUrgent(waiting);
      assert.deepEqual([track.at(-1).status, track.at(-1).current, track.at(-1).x1], [now1, true, 1], `${label}: the track at now`);
      for (const r of rowsOpen) {
        const it = items.find((x) => x.key === r.key);
        if (it.status === now1) assert.deepEqual([(r.drawn ?? r.bars).at(-1).status, (r.drawn ?? r.bars).at(-1).x1], [now1, 1], `${label}: row ${r.key} at now`);
      }
    }
    compared++;
  }
  return compared;
}

for (const extra of [{}, { step: 8 }, { step: 20 }, { coarse: true }]) {
  const label = JSON.stringify(extra);
  test(`folding and opening agree at ${label}: per part the track is the most urgent of what the open rows show, and each folded space costs no more than its rows`, () => {
    let compared = 0;
    for (const sc of scenarios(60, 120)) compared += agree(sc, 120, extra, label);
    assert.ok(compared >= 60);
  });
}

test("a block in every few columns: folded and opening agree and cost the same at a wider step and in coarse mode", () => {
  const H = 60 * MIN, now = at(14, 30), from = now - 7 * 24 * H, col = (now - from) / 200;
  for (const every of [3, 16]) {
    const lines = [start(from - MIN), st(from - MIN, "a1", null, "working")];
    for (let c = 3; c < 190; c += every) {
      const t = from + c * col + 5 * MIN;
      lines.push(st(t, "a1", "working", "blocked"), st(t + 30 * MIN, "a1", "blocked", "working"));
    }
    for (const extra of [{}, { step: 8 }, { coarse: true }]) {
      const sc = { win: "7d", now, lines, items: [item()] };
      agree(sc, 200, extra, `every ${every} ${JSON.stringify(extra)}`);
      const P = { window: "7d", groupBy: "space" }, o = { spaces: [SPACES[0]], columns: 200, ...extra };
      const open = layoutTimeline(lines, [item()], P, now, o), shut = layoutTimeline(lines, [item()], P, now, { ...o, collapsed: new Set(["sp1"]) });
      assert.equal(drawUnits(shut), drawUnits(open), `every ${every} ${JSON.stringify(extra)}`);
    }
  }
});

test("at a wider step only the column at now takes the state at now: a block that ended just before it stays, in the row and in the track", () => {
  const H = 60 * MIN, now = at(14, 30);
  const lines = [start(now - 8 * 24 * H), st(now - 8 * 24 * H, "a1", null, "working"), st(now - 12 * H, "a1", "working", "blocked"), st(now - 10 * MIN, "a1", "blocked", "idle")];
  const L = { window: "7d", groupBy: "space" };
  for (const extra of [{ step: 20 }, { coarse: true }]) {
    const label = JSON.stringify(extra);
    const open = layoutTimeline(lines, [item({ status: "idle" })], L, now, { columns: 200, ...extra });
    const m = layoutTimeline(lines, [item({ status: "idle" })], L, now, { columns: 200, collapsed: new Set(["sp1"]), ...extra });
    const row = open.groups[0].rows[0], tr = m.groups[0].track;
    for (const [what, bars] of [["row", row.drawn ?? row.bars], ["track", tr.drawn ?? tr.bars]]) {
      assert.deepEqual(bars.map((b) => b.status), ["working", "blocked", "idle"], `${label} ${what}`);
      assert.equal(Math.round(bars.at(-1).x0 * 200), 199, `${label} ${what}: only the last column is idle`);
      assert.equal(bars.at(-2).x1, bars.at(-1).x0, `${label} ${what}: the bars meet`);
    }
  }
});

test("in a folded space's track only what its agents' rows draw as current is current: earlier blocked or done time is past", () => {
  const now = at(14, 30);
  // a1 blocked for the last 20 s; a2 blocked 14:20 to 14:28, then idle; a3 done since 14:00.
  const lines = [
    start(at(13, 30)), st(at(13, 30), "a1", null, "working"), st(at(13, 30), "a2", null, "working"), st(at(13, 30), "a3", null, "working"),
    st(at(14), "a3", "working", "done"), st(at(14, 20), "a2", "working", "blocked"), st(at(14, 28), "a2", "blocked", "idle"),
    st(now - 20000, "a1", "working", "blocked"),
  ];
  const items = [item({ key: "a1", status: "blocked" }), item({ key: "a2", tab: "web", status: "idle" }), item({ key: "a3", tab: "docs", status: "done" })];
  const opts = { spaces: [SPACES[0]], columns: 60 };
  const g = layoutTimeline(lines, items, L1, now, { ...opts, collapsed: new Set(["sp1"]) }).groups[0];
  assert.deepEqual(g.track.bars.map((b) => [b.status, b.current, Math.round(b.x0 * 60), Math.round(b.x1 * 60)]), [
    ["working", false, 0, 30], ["done", true, 30, 50], ["blocked", false, 50, 58], ["done", true, 58, 59], ["blocked", true, 59, 60],
  ]);
  // Each current stretch is as wide as on the agent's own row.
  const open = layoutTimeline(lines, items, L1, now, opts).groups[0].rows;
  const last = (key) => open.find((r) => r.key === key).bars.at(-1);
  assert.deepEqual([last("a1").status, Math.round(last("a1").x0 * 60)], ["blocked", 59]);
  assert.deepEqual([last("a3").status, Math.round(last("a3").x0 * 60)], ["done", 30]);
  // Coarse and at a wider step, the past blocked stretch stays past.
  for (const extra of [{ coarse: true }, { step: 6 }]) {
    const w = layoutTimeline(lines, items, L1, now, { ...opts, collapsed: new Set(["sp1"]), ...extra }).groups[0].track;
    const bars = w.drawn ?? w.bars;
    assert.ok(bars.some((b) => b.status === "blocked" && !b.current), JSON.stringify(extra));
    assert.deepEqual([bars.at(-1).status, bars.at(-1).current, Math.round(bars.at(-1).x0 * 60)], ["blocked", true, 59], JSON.stringify(extra));
  }
});

test("the name column is measured with every folded space's heading too", () => {
  const seen = [];
  const columns = (heads) => {
    seen.push(heads);
    return 100;
  };
  const items = [item({ tab: "a" }), item({ key: "b1", space: "sp2", spaceName: "borealis", tab: "b" })];
  layoutTimeline([], items, L1, at(14, 30), { spaces: SPACES, columns, collapsed: new Set(["sp1", "sp2"]) });
  assert.deepEqual(seen.at(-1), [
    { tab: "atlas", sub: false, track: true, space: "sp1" }, { tab: "a", sub: false },
    { tab: "borealis", sub: false, track: true, space: "sp2" }, { tab: "b", sub: false },
    { tab: "orchard", sub: false, track: true, space: "sp3" },
  ]);
});

test("respaced brings a model up to a new list of spaces, also with a closed-only space of no name; groupBy none is left alone", async () => {
  const { respaced } = await import("../mods/herdradar/timeline.js");
  const lines = [...closedWeb({ space: undefined })];
  const m = layoutTimeline(lines, [item()], L1, at(14, 30), { spaces: [SPACES[0]] });
  assert.ok(m.groups.some((g) => g.closedOnly && g.name === ""), "a closed-only group with no name");
  const up = respaced(m, [SPACES[0], SPACES[1]]);
  assert.deepEqual(up.groups.map((g) => [g.space, g.name, g.number]), [["sp1", "atlas", 1], ["sp2", "borealis", 2], ["closed:", "", undefined]]);
  // The names measured follow: the new space's heading, the agents' names kept under theirs.
  assert.deepEqual(up.heads.filter((h) => h.track).map((h) => h.tab), ["atlas", "borealis"]);
  assert.deepEqual(up.heads.filter((h) => !h.track).map((h) => h.tab), m.heads.filter((h) => !h.track).map((h) => h.tab));
  const none = layoutTimeline(lines, [item()], { ...L1, groupBy: "none" }, at(14, 30), { spaces: [SPACES[0]] });
  assert.equal(respaced(none, SPACES), none);
});

test("the names the track width is measured from do not depend on what is folded: every live and closed agent's name and every space heading", () => {
  const items = [item({ tab: "a" }), item({ key: "b1", space: "sp2", spaceName: "borealis", tab: "b" })];
  const lines = closedWeb({ space: "borealis" });
  const heard = (collapsed) => {
    let heads = null;
    layoutTimeline(lines, items, L1, at(14, 30), { spaces: SPACES, columns: (h) => ((heads = h), 100), collapsed });
    return heads;
  };
  const open = heard(new Set());
  assert.deepEqual(open.map((h) => [h.tab, Boolean(h.track)]), [
    ["atlas", true], ["a", false], ["borealis", true], ["b", false], ["web", false], ["orchard", true],
  ]);
  for (const folded of [["sp1"], ["sp2"], ["sp1", "sp2", "sp3"]]) assert.deepEqual(heard(new Set(folded)), open, folded.join(","));
});

test("setCollapsedGroup folds or opens one space and keeps the rest", async () => {
  const { setCollapsedGroup } = await import("../mods/herdradar/timeline.js");
  const groups = new Set(["sp2"]);
  assert.deepEqual([...setCollapsedGroup(groups, "sp1", true)], ["sp2", "sp1"]);
  assert.deepEqual([...setCollapsedGroup(groups, "sp2", true)], ["sp2"]);
  assert.deepEqual([...setCollapsedGroup(groups, "sp2", false)], []);
  assert.deepEqual([...groups], ["sp2"], "a new set");
});

import { withTerminals, drawUnits as unitsOf } from "../mods/herdradar/timeline.js";

test("withTerminals: plain rows in Herdr's order among live rows, sub-agents kept under their parent, before closed rows; a closed row of a terminal still there left out", () => {
  const row = (key, extra = {}) => ({ key, tab: key, sub: false, bars: [], lanes: [], clashes: [], handoffs: [], messages: [], ...extra });
  const model = {
    ticks: [1, 2], nowShown: true,
    groups: [
      { space: "s1", name: "atlas", rows: [row("a1"), row("a9", { sub: true }), row("a2"), row("c1", { closed: true }), row("x2", { closed: true })] },
      { space: "s2", name: "ops", rows: [], empty: true },
      { space: "s3", name: "orchard", rows: [], empty: true },
      { space: "s4", name: "web", rows: [], collapsed: true, track: row("space:s4", { track: true }) },
    ],
  };
  const term = (key, space) => ({ key, pane: `p-${key}`, tab: `tab-${key}`, space, name: `n-${key}` });
  const terms = [term("a1", "s1"), term("x1", "s1"), term("a2", "s1"), term("x2", "s1"), term("x3", "s2"), term("x4", "s3"), term("x5", "s4")];
  const out = withTerminals(model, terms, { has: (id) => id === "s3" });
  assert.deepEqual(out.groups[0].rows.map((r) => r.key), ["a1", "a9", "x1", "a2", "x2", "c1"]);
  assert.deepEqual(out.groups[0].rows[2], { key: "x1", tab: "n-x1", sub: false, plain: true, pane: "p-x1", tabId: "tab-x1", space: "s1" });
  assert.equal(out.groups[1].empty, false);
  assert.deepEqual(out.groups[1].rows.map((r) => r.key), ["x3"]);
  assert.deepEqual([out.groups[2].collapsed, out.groups[2].rows, out.groups[2].track], [true, [], undefined], "folded: no rows, no track");
  assert.equal(out.groups[3], model.groups[3], "a folded space with agents is as it was");
  assert.equal(unitsOf(out), unitsOf({ ...model, groups: model.groups.map((g) => ({ ...g, rows: g.rows.filter((r) => r.key !== "x2") })) }), "plain rows cost nothing");
  assert.equal(withTerminals(model, [], { has: () => false }), model);
  const none = { ...model, groups: [{ space: "", name: "", rows: [row("a1")] }] };
  assert.equal(withTerminals(none, terms, { has: () => false }), none, "groupBy none: as it is");
});

test("withTerminals: a child row places nothing; a pane reporting a status, or one a live row has by its pane, is never plain", () => {
  const row = (key) => ({ key, tab: key, sub: false, bars: [], lanes: [], clashes: [], handoffs: [], messages: [] });
  const model = { ticks: [], nowShown: true, groups: [{ space: "s1", name: "atlas", rows: [row("a1"), row("c"), row("b")] }] };
  const term = (key, pane, extra = {}) => ({ key, pane, tab: `tab-${key}`, space: "s1", name: key, agent: false, ...extra });
  const terms = [term("a1", "p1"), term("x2", "p2"), term("b", "p3"), term("c-local", "p4"), term("x5", "p5", { agent: true })];
  const out = withTerminals(model, terms, { has: () => false }, { children: new Set(["c"]), paneOf: new Map([["c", "p4"]]) });
  assert.deepEqual(out.groups[0].rows.map((r) => r.key), ["a1", "c", "x2", "b"]);
});

test("spaceNumbers: Herdr's spaces in its order, then spaces only items name, numbered from 1; the list's chips take theirs from it", () => {
  const spaces = [{ id: "s2", name: "api" }, { id: "s1", name: "web" }];
  const items = [{ space: "s9" }, { space: "s1" }, { space: "s9" }];
  assert.deepEqual([...spaceNumbers(spaces, items)], [["s2", 1], ["s1", 2], ["s9", 3]]);
  assert.deepEqual([...spaceNumbers([], [])], []);
  assert.deepEqual([...spaceNumbers(undefined, [{ space: "a" }])], [["a", 1]]);
});

test("a row under its space drops the space's name: live, sub-agent and closed rows, and the measured names agree; groupBy none keeps them whole", async () => {
  const { withTerminals } = await import("../mods/herdradar/timeline.js");
  const now = at(14, 30);
  const items = [
    item({ key: "a1", tab: "atlas-api" }), item({ key: "a2", tab: "atlas-api-worker", sub: true, parent: "a1" }),
    item({ key: "a3", tab: "atlasweb" }), item({ key: "b1", space: "sp2", spaceName: "ops", tab: "ops / deploy" }),
  ];
  const lines = [start(now - 50 * MIN),
    { v: 1, t: "st", ts: now - 40 * MIN, k: "c1", space: "atlas", tab: "atlas: notes", app: "claude-code", sub: false, from: null, to: "working" },
    { v: 1, t: "st", ts: now - 30 * MIN, k: "c1", space: "atlas", tab: "atlas: notes", app: "claude-code", sub: false, from: "working", to: null }];
  const seen = [];
  const r = layoutTimeline(lines, items, { window: "1h", groupBy: "space", subagents: "always" }, now, {
    spaces: [{ id: "sp1", name: "atlas" }, { id: "sp2", name: "ops" }], columns: (heads) => { seen.push(heads); return 200; },
  });
  const tabs = Object.fromEntries(rows(r).map((x) => [x.key, x.tab]));
  assert.deepEqual(tabs, { a1: "api", a2: "api-worker", a3: "atlasweb", c1: "notes", b1: "deploy" });
  const closed = rows(r).find((x) => x.key === "c1");
  assert.match(closed.tip, /^atlas: notes · closed/, "the hover keeps the whole name");
  assert.deepEqual(seen.at(-1).filter((h) => !h.track).map((h) => h.tab).sort(), ["api", "api-worker", "atlasweb", "deploy", "notes"]);
  assert.deepEqual(r.heads.filter((h) => !h.track).map((h) => h.tab).sort(), ["api", "api-worker", "atlasweb", "deploy", "notes"]);
  const none = layoutTimeline(lines, items, { window: "1h", groupBy: "none", subagents: "always" }, now, { columns: 200 });
  assert.ok(rows(none).every((x) => x.tab.includes(" / ") || x.closed), "grouping off: space / tab, whole");
  assert.ok(rows(none).some((x) => x.tab === "atlas / atlas-api"));
  // A terminal row under the space drops it too, unless it would then read as another row.
  const out = withTerminals(r, [
    { key: "x1", pane: "p-x1", tab: "tab-x1", space: "sp1", name: "atlas-api zsh" },
    { key: "x2", pane: "p-x2", tab: "tab-x2", space: "sp1", name: "atlas-notes" },
  ], { has: () => false });
  const terms = Object.fromEntries(out.groups[0].rows.filter((x) => x.plain).map((x) => [x.key, x.tab]));
  assert.deepEqual(terms, { x1: "api zsh", x2: "atlas-notes" }, "notes is a closed row's name already");
});

test("spaceLetter: a leading emoji whole, else the first character upper-cased, else ?", () => {
  assert.equal(spaceLetter("atlas"), "A");
  assert.equal(spaceLetter("ops"), "O");
  assert.equal(spaceLetter("éclair"), "É");
  assert.equal(spaceLetter("2024-notes"), "2", "a digit is the first character, as in Herdr's list");
  assert.equal(spaceLetter("🚀 launch"), "🚀");
  assert.equal(spaceLetter("👩‍💻 web"), "👩‍💻", "a joined emoji whole");
  assert.equal(spaceLetter("~"), "~");
  assert.equal(spaceLetter(""), "?");
  assert.equal(spaceLetter(null), "?");
});

test("assignColors: Herdr's list's rule: kept colours stay, gone spaces drop, a new space takes the least-used palette colour (first on a tie), ~ gets none; a same-letter space avoids its letter's colours", () => {
  assert.deepEqual(MARK_PALETTE, ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"]);
  const spaces = [{ id: "a", name: "atlas" }, { id: "b", name: "web" }, { id: "h", name: "~" }, { id: "c", name: "ops" }];
  const out = assignColors(spaces, {});
  assert.deepEqual(out, { a: "ansi6", b: "ansi3", c: "ansi4" });
  assert.equal(assignColors(spaces, out), null, "nothing new: nothing to write");
  assert.deepEqual(assignColors(spaces, { ...out, gone: "ansi5" }), out, "a closed space's colour is dropped");
  // A second "A" space skips ansi6, which the plain rule would give it (least used, first).
  const names = { a: "atlas", c: "web", d: "ops", e: "lab", f: "docs", g: "kit", h: "notes", b: "api" };
  const kept = { a: "ansi6", c: "ansi3", d: "ansi4", e: "ansi5", f: "ansi2", g: "ansi1", h: "ansi3" };
  const two = assignColors(Object.entries(names).map(([id, name]) => ({ id, name })), kept);
  assert.equal(two.b, "ansi4");
  const crowd = [{ id: "x", name: "ab" }, { id: "y", name: "web" }, { id: "z", name: "api" }];
  assert.deepEqual(assignColors(crowd, { x: "ansi6", y: "ansi6" }), { x: "ansi6", y: "ansi6", z: "ansi3" });
});

test("spaceMarks: the one source for the list's squares and the rim's: letter and colour per space, in Herdr's order then spaces only items name", () => {
  const spaces = [{ id: "s2", name: "api" }, { id: "s1", name: "web" }, { id: "s3", name: "atlas" }, { id: "h", name: "~" }];
  const items = [{ space: "s9", spaceName: "orchard" }, { space: "s1", spaceName: "web" }];
  const marks = spaceMarks(spaces, items, { s2: "ansi4", s1: "#123456", s3: "ansi4" });
  assert.deepEqual([...marks.keys()], ["s2", "s1", "s3", "h", "s9"]);
  assert.deepEqual(marks.get("s2"), { letter: "A", color: "ansi4" });
  assert.deepEqual(marks.get("s1"), { letter: "W", color: "#123456" });
  assert.deepEqual(marks.get("s3"), { letter: "A", color: "ansi5" }, "same letter, same colour: the later takes the next palette colour");
  assert.deepEqual(marks.get("h"), { letter: "~", color: "ansi6" }, "~ is never given one: Herdr's default");
  assert.equal(marks.get("s9").letter, "O");
  assert.ok(MARK_PALETTE.includes(marks.get("s9").color), "a space Herdr does not list: the same rule, not stored");
  assert.ok([...marks.values()].every((m) => !/^\d$/.test(m.letter)));
  // The fill: the palette's own colours, a hex as it is, else the theme's token.
  const t = { ansi6: "#000001", ansi9: "#000009" };
  assert.equal(markFill("ansi6", t), "#22a99a");
  assert.equal(markFill("#123456", t), "#123456");
  assert.equal(markFill("ansi9", t), "#000009");
});

test("assignColors writes nothing while Herdr lists no space: no stored colour is dropped", () => {
  assert.equal(assignColors([], { a: "ansi5", b: "#123456" }), null);
  assert.equal(assignColors(undefined, { a: "ansi5" }), null);
});

test("spaceMarks shows a listed space without a stored colour in the colour that will be stored", () => {
  const spaces = [{ id: "h", name: "~" }, { id: "w", name: "web" }, { id: "a", name: "api" }, { id: "d", name: "docs" }];
  const stored = assignColors(spaces, {});
  const marks = spaceMarks(spaces, [], {});
  for (const sp of spaces.slice(1)) assert.equal(marks.get(sp.id).color, stored[sp.id], sp.name);
  assert.equal(marks.get("h").color, "ansi6", "~ is never stored: shown in Herdr's default");
  assert.deepEqual(spaceMarks(spaces, [], stored), marks, "the same once stored");
});
