// The draw modules against the fake gpui-kit, from fixed models: rows, bars and the header,
// the radar's parts, and lanes, clashes, handoffs, messages, the legend, the arcs and the
// collapsed header placed from what the pure layer gave.
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "gpui-kit") return { url: new URL("./harness/gpui-kit.js", import.meta.url).href, shortCircuit: true };
    return next(specifier, context);
  },
});

const kit = await import("./harness/gpui-kit.js");
const fx = await import("./harness/draw-fixtures.js");
const { drawTimeline, columnsFor } = await import("../mods/herdradar/draw-timeline.js");
const { layoutTimeline, layoutTimelineSteps, RECT_LIMIT, BAR_SHARE, drawUnits, drawnRows, placeTickLabels } = await import("../mods/herdradar/timeline.js");
const { advance, meter, SLICE, SLICE_MOST } = await import("../mods/herdradar/slices.js");
const { rowName } = await import("../mods/herdradar/words.js");
const { drawRadar, IDLE_OPACITY } = await import("../mods/herdradar/draw-radar.js");
const { barsOf, ticksOf, unitsOf, trackKids, boxesOf } = await import("./harness/bars.js");
const { placeLabels, iconBox, ICON_PX, textPx } = await import("../mods/herdradar/labels.js");

const ANSI = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`ansi${i}`, `#5e${String(40 + i)}b2`]));
const T = { ...fx.SENTINELS, ...ANSI };
// The fixture's model: layoutTimeline's, with no activity.
const plainModel = () => fx.timelineModel();
const timeline = (model, over = {}) => drawTimeline({
  model, width: 360, windowName: "1h", t: fx.SENTINELS, onWindow() {}, open() {}, card() {}, onGroup() {}, note: "1 provider line skipped", ...over,
});
const tipOf = (n) => kit.handlerOf(n, "tooltip");
const arg = (n, name) => n?.calls.find(([k]) => k === name)?.[1][0];
// A row's bar band: a full-height box on its track with no id (the current bar or the line at now).
const barNode = (tree, key) => kit.nodeOf(kit.nodeOf(kit.byId(tree, `row:${key}`)).kids[1]).kids.map(kit.nodeOf)
  .find((n) => !kit.idOf(n) && arg(n, "h") === 10);
const starts = (tree, prefix) => kit.all(tree).filter((n) => (kit.idOf(n) ?? "").startsWith(prefix));

const kidsOf = (n) => kit.nodeOf(n).kids.map(kit.nodeOf);

test("a row without activity is its bar alone: the name, then the bars and a line at now; tick lines only on the axis", () => {
  const model = plainModel();
  const tree = timeline(model);
  const { labelW, trackW } = columnsFor(model.heads ?? drawnRows(model), 360, false);
  const row = kit.nodeOf(kit.byId(tree, "row:a1"));
  assert.deepEqual([arg(row, "h"), row.calls.some(([k]) => k === "items_center"), row.calls.some(([k]) => k === "items_start")], [24, true, false]);
  const [name, track] = kidsOf(row);
  assert.deepEqual([arg(name, "w"), kit.texts(name)], [20 + labelW, ["api"]], "the lead lane and the name column");
  assert.ok(!kit.all(name).some((n) => arg(n, "pl") > 0), "not indented");
  assert.ok(kit.all(kidsOf(kit.byId(tree, "row:a2"))[0]).some((n) => arg(n, "pl") === 8), "a sub-agent's name is indented");
  assert.deepEqual([arg(track, "w"), arg(track, "h")], [trackW, 10]);
  // The tick lines: a 1 px line per tick with a label on the axis, at its time, on whole px; none on the rows.
  const marks = ticksOf(tree);
  const labelled = placeTickLabels(model.ticks, model.from, model.to, trackW, (s) => textPx(s, 9));
  assert.ok(labelled.length >= 3, "most ticks have their label here, and their line");
  assert.deepEqual(marks.map((m) => arg(m, "left")), labelled.map((k) => Math.round(((k.ts - model.from) / (model.to - model.from)) * trackW)));
  for (const key of ["a1", "a2", "b1"]) {
    const kids = trackKids(tree, key);
    assert.ok(!kids.some((n) => n.kind === "paint_path"), `${key}: nothing painted`);
    assert.ok(!kids.some((n) => arg(n, "bg") === `${fx.SENTINELS.border}99`), `${key}: no tick line`);
  }
  // The bars: a plain box per bar with no id, handler or hover; a gap a 1 px line in the border
  // colour. Bars that meet share an edge exactly.
  const kids = kidsOf(track);
  const boxes = kids.filter((n) => !kit.idOf(n) && n.calls.some(([k]) => k === "bg"));
  for (const n of boxes) for (const [k] of n.calls) assert.doesNotMatch(k, /^on_|^id$|^tooltip$|^hover$|^cursor/);
  assert.deepEqual(barsOf(tree, "a1").map((b) => b.status), ["gap", "working", "blocked"]);
  const bars = model.groups[0].rows[0].bars;
  assert.equal(model.step, 1, "a small history is drawn in 1 px steps");
  assert.equal(model.groups[0].rows[0].drawn, undefined);
  assert.deepEqual(barsOf(tree, "a1").map((b) => [b.x0, b.x1]), bars.map((b) => [Math.round(b.x0 * trackW), Math.round(b.x1 * trackW)]));
  // Edges on whole px, each bar starting where the one before ends, the last at the track's end.
  const drawn = barsOf(tree, "a1");
  assert.ok(Number.isInteger(trackW));
  assert.ok(drawn.every((b) => Number.isInteger(b.x0) && Number.isInteger(b.x1)));
  for (let i = 1; i < drawn.length; i++) assert.equal(drawn[i].x0, drawn[i - 1].x1, "no gap, no overlap");
  assert.deepEqual([drawn[0].x0, drawn.at(-1).x1], [0, trackW]);
  assert.equal(kit.byId(tree, "bar:a1:0"), null, "no hover box while the pointer is off the track");
  // A bar's hover, for the bar under the pointer: its status and how long it lasted in what is
  // shown (to the minute).
  const hoverAt = (i) => {
    const col = Math.floor(((bars[i].x0 + bars[i].x1) / 2) * trackW);
    const n = kit.byId(timeline(model, { pointer: { col, drag: null, move() {}, down() {}, dragTo() {}, up() {} } }), `bar:a1:${i}`);
    return n && tipOf(n);
  };
  assert.match(hoverAt(0), /^not recorded · 1[45]m$/);
  assert.match(hoverAt(1), /^working · 2[67]m$/);
  assert.match(hoverAt(2), /^blocked · 1[78]m$/);
  const now = kidsOf(track).filter((n) => arg(n, "bg") === fx.SENTINELS.accent);
  assert.deepEqual(now.map((n) => [arg(n, "left"), arg(n, "w"), arg(n, "h")]), [[trackW - 1, 1, 10]]);
  assert.deepEqual(kit.texts(kit.byId(tree, "group:sp1")).concat(kit.texts(kit.byId(tree, "group:sp2"))), ["▾", "A", "atlas", "1", "1", "▾", "O", "ops"]);
  assert.deepEqual(kit.texts(kit.byId(timeline({ ...model, groups: [] }), "timeline-rows")), ["no agents"]);
});

// A copy of the plain model with a1's bars replaced (spans 0 to 1, in order) and a1 closed or not.
const withBars = (spans, over = {}) => {
  const model = plainModel();
  const r = model.groups[0].rows[0];
  r.bars = spans.map(([x0, x1, status]) => ({ x0, x1, status, ms: Math.round((x1 - x0) * 3600000) }));
  Object.assign(r, over);
  return model;
};
const looks = (tree, key) => barsOf(tree, key).map((b) => [b.status, b.bg, b.h, b.top]);

test("a bar's look: only a blocked or done span that reaches now is full colour and full height", () => {
  const S = fx.SENTINELS;
  const spans = [[0, 0.2, "gap"], [0.2, 0.3, "blocked"], [0.3, 0.4, "done"], [0.4, 0.6, "working"], [0.6, 0.8, "idle"]];
  // Past spans: blocked at 40% and 6 px, done at 40% and 4 px; working (muted at 35%) 4 px, idle
  // (dim at 35%) 2 px; a gap only a 1 px line in the border colour. Each centred in the 10 px band.
  const past = [["gap", S.border, 1, 4], ["blocked", `${S.blocked}66`, 6, 2], ["done", `${S.done}66`, 4, 3],
    ["working", `${S.muted}59`, 4, 3], ["idle", `${S.dim}59`, 2, 4]];
  for (const [last, current] of [["blocked", ["blocked", S.blocked, 10, 0]], ["done", ["done", S.done, 10, 0]],
    ["working", ["working", `${S.muted}59`, 4, 3]], ["idle", ["idle", `${S.dim}59`, 2, 4]]]) {
    const tree = timeline(withBars([...spans, [0.8, 1, last]]));
    assert.deepEqual(looks(tree, "a1"), [...past, current], `ending ${last}`);
  }
  // Not reaching now: a span that ends before the track's end, now not shown, or a closed row.
  assert.deepEqual(looks(timeline(withBars([[0, 0.5, "blocked"], [0.5, 1, "working"]])), "a1")[0], ["blocked", `${S.blocked}66`, 6, 2]);
  const blockedToEnd = [[0, 0.5, "working"], [0.5, 1, "blocked"]];
  assert.deepEqual(looks(timeline({ ...withBars(blockedToEnd), nowShown: false }), "a1")[1], ["blocked", `${S.blocked}66`, 6, 2]);
  assert.deepEqual(looks(timeline(withBars(blockedToEnd, { closed: true, tip: "closed" })), "a1")[1], ["blocked", `${S.blocked}66`, 6, 2]);
  // A sub-agent row follows the same table: a2 is done up to now.
  assert.deepEqual(looks(timeline(plainModel()), "a2"), [["done", S.done, 10, 0]]);
  // Still one box per bar, and the hover box keeps the band's full height.
  const tree = timeline(withBars([...spans, [0.8, 1, "blocked"]]));
  assert.equal(trackKids(tree, "a1").filter((n) => !kit.idOf(n)).length, spans.length + 1 + 1, "the bars and the now line");
});

test("a span reaching now is drawn at least 3 px wide, growing left over the bar before it; nothing else moves", () => {
  const S = fx.SENTINELS;
  const { trackW } = columnsFor(plainModel().heads, 360, false);
  const edge = (trackW - 1) / trackW;
  const model = withBars([[0, edge, "working"], [edge, 1, "blocked"]]);
  const tree = timeline(model);
  const boxes = trackKids(tree, "a1").filter((n) => !kit.idOf(n) && arg(n, "bg") !== S.accent);
  assert.deepEqual(boxes.map((n) => [arg(n, "bg"), arg(n, "left"), arg(n, "w")]),
    [[`${S.muted}59`, 0, trackW - 1], [S.blocked, trackW - 3, 3]], "the working bar keeps its edges; the current one is drawn over it");
  assert.equal(boxes.length, 2, "no extra element");
  // The hover box and its words keep the span's own edges and time.
  const col = trackW - 1;
  const hover = kit.byId(timeline(model, { pointer: { col, drag: null, move() {}, down() {}, dragTo() {}, up() {} } }), "bar:a1:1");
  assert.deepEqual([arg(hover, "left"), arg(hover, "w")], [trackW - 1, 1]);
  assert.match(tipOf(hover), /^blocked · /);
  // A 1 px working span reaching now stays 1 px: only blocked and done grow.
  assert.deepEqual(barsOf(timeline(withBars([[0, edge, "blocked"], [edge, 1, "working"]])), "a1").map((b) => [b.x0, b.x1]),
    [[0, trackW - 1], [trackW - 1, trackW]]);
  // A 1 px past span stays 1 px.
  const mid = Math.round(trackW / 2) / trackW;
  const past = barsOf(timeline(withBars([[0, mid, "working"], [mid, mid + 1 / trackW, "blocked"], [mid + 1 / trackW, 1, "working"]])), "a1");
  assert.deepEqual(past.map((b) => b.x1 - b.x0)[1], 1);
});

test("a tick whose label is not drawn has no tick line", () => {
  for (const width of [360, 150, 120]) {
    const model = plainModel();
    const tree = timeline(model, { width });
    const { trackW } = columnsFor(model.heads ?? drawnRows(model), width, false);
    const placed = placeTickLabels(model.ticks, model.from, model.to, trackW, (s) => textPx(s, 9));
    const xOf = (ts) => Math.round(((ts - model.from) / (model.to - model.from)) * trackW);
    assert.deepEqual(ticksOf(tree).map((m) => arg(m, "left")), placed.map((k) => xOf(k.ts)), `${width} px`);
  }
  const narrow = timeline(plainModel(), { width: 120 });
  assert.ok(ticksOf(narrow).length < plainModel().ticks.length, "a narrow column drops some");
});

test("a coarse row's bars follow the same table, the winner's status deciding", () => {
  const S = fx.SENTINELS;
  const model = withBars([[0, 0.5, "working"], [0.5, 1, "working"]]);
  model.groups[0].rows[0].drawn = [{ x0: 0, x1: 0.5, status: "done", ms: 1 }, { x0: 0.5, x1: 1, status: "blocked", ms: 1 }];
  assert.deepEqual(looks(timeline(model), "a1"), [["done", `${S.done}66`, 4, 3], ["blocked", S.blocked, 10, 0]]);
});

test("the expanded header: the history icon, the title, then the five window buttons, the shown one selected", () => {
  const tree = timeline(plainModel(), { windowName: "24h" });
  const header = kidsOf(kit.byId(tree, "timeline"))[0];
  assert.equal(kidsOf(header)[0].path, "mods/herdradar/icons/history.svg");
  assert.ok(kit.byId(kidsOf(header)[1], "timeline-toggle"), "the title is the toggle");
  const buttons = kidsOf(header).slice(2);
  assert.deepEqual(buttons.map((n) => kit.idOf(n)), ["window:1h", "window:today", "window:24h", "window:72h", "window:7d"]);
  assert.deepEqual(buttons.map((n) => kit.texts(n)[0]), ["1 h", "today", "24 h", "72 h", "7 d"]);
  assert.deepEqual(buttons.map((n) => [arg(n, "bg"), arg(n, "text_color")]), [
    [fx.SENTINELS.surface, fx.SENTINELS.muted], [fx.SENTINELS.surface, fx.SENTINELS.muted], [fx.SENTINELS.selected, fx.SENTINELS.foreground],
    [fx.SENTINELS.surface, fx.SENTINELS.muted], [fx.SENTINELS.surface, fx.SENTINELS.muted],
  ]);
});

test("a radar without a recent message: rings, boundaries, rim names, the centre, labels and blips, in that order", () => {
  const r = fx.radarInput();
  const controls = { open() {}, card() {}, onSpace() {} };
  const plain = drawRadar({ ...r, t: fx.SENTINELS, ...controls });
  assert.deepEqual(fx.shape(drawRadar({ ...r, t: fx.SENTINELS, ...controls, arcs: [] })), fx.shape(plain), "no arcs is an empty list");
  const kids = kidsOf(plain);
  const what = (n) => kit.idOf(n) ?? (n.kind === "paint_path" ? "boundaries" : n.kind === "svg" ? n.path : arg(n, "border_color") ? "ring" : n.kind);
  assert.deepEqual(kids.map(what), [
    "ring", "ring", "ring", "ring", "boundaries", "rim:sp1", "label:a1", "radar-centre", "blip:a1", "blip:a2", "blip:b1",
  ]);
  assert.deepEqual(kids.slice(0, 4).map((n) => arg(n, "border_color")), Array(4).fill(fx.SENTINELS.border), "every ring in the border colour");
  assert.equal(kids[4].background?.color, fx.SENTINELS.border);
  assert.ok(!kit.all(plain).some((n) => n.kind === "svg" && n.path.endsWith("/dish.svg")), "no corner mark");
  assert.deepEqual(kit.texts(kit.byId(plain, "radar-centre")), ["1", "blocked"]);
  assert.equal(tipOf(kit.byId(plain, "blip:a1")), "api · atlas · blocked");
});

test("with motion off every status has its own 16 px icon box and whole icon; idle is the faint beacon and its label clears it", () => {
  const r = fx.radarInput();
  r.layout.blips.push(
    { key: "c1", x: -0.3, y: -0.6, status: "idle", sub: false },
    { key: "c2", x: 0.1, y: 0.7, status: "working", sub: true },
  );
  r.tips = new Map([...r.tips, ["c1", "notes"], ["c2", "helper"]]);
  r.labels = placeLabels(r.layout.blips, new Map([["c1", "notes"]]), r.size, "always");
  const tree = drawRadar({ ...r, t: fx.SENTINELS, open() {}, card() {}, motion: false });
  const glyph = (key) => kit.all(kit.byId(tree, `blip:${key}`)).find((n) => n.kind === "svg");
  const path = (name) => `mods/herdradar/icons/${name}.svg`;
  assert.deepEqual(["a1", "b1", "a2", "c1", "c2"].map((k) => glyph(k)?.path),
    [path("agent-blocked"), path("agent-done"), path("agent-working"), path("agent-idle"), path("agent-sub")]);
  for (const k of ["a1", "b1", "a2", "c1", "c2"]) {
    const blip = kit.byId(tree, `blip:${k}`);
    assert.deepEqual([arg(blip, "w"), arg(blip, "h"), arg(glyph(k), "size")], [ICON_PX, ICON_PX, ICON_PX], k);
  }
  assert.equal(arg(glyph("c1"), "text_color"), fx.SENTINELS.idle);
  assert.equal(arg(kit.byId(tree, "blip:c1"), "opacity"), IDLE_OPACITY);
  assert.ok(IDLE_OPACITY > 0 && IDLE_OPACITY <= 0.6);
  for (const k of ["a1", "b1", "a2", "c2"]) assert.equal(arg(kit.byId(tree, `blip:${k}`), "opacity"), undefined, k);
  assert.ok(!kit.all(tree).some((n) => n.calls.some(([k]) => k === "spin" || k === "loop")), "nothing moves");
  const label = kit.byId(tree, "label:c1");
  assert.ok(label, "idle's label is placed");
  const lb = { x: arg(label, "left"), y: arg(label, "top"), w: arg(label, "w"), h: arg(label, "h") };
  const ib = iconBox(r.layout.blips.find((b) => b.key === "c1"), r.size);
  const meet = lb.x < ib.x + ib.w && ib.x < lb.x + lb.w && lb.y < ib.y + ib.h && ib.y < lb.y + lb.h;
  assert.ok(!meet, "idle's label clears its 16 px icon box");
});

// A blip's moving parts: [file, call, ...args] for every spin and loop under it.
const movingIn = (tree, key) => kit.all(kit.byId(tree, `blip:${key}`))
  .flatMap((n) => n.calls.filter(([c]) => c === "spin" || c === "loop").map(([c, a]) => [n.path.split("/").at(-1), c, ...a]));
const partsIn = (tree, key) => kit.all(kit.byId(tree, `blip:${key}`)).filter((n) => n.kind === "svg").map((n) => n.path.split("/").at(-1));

function motionRadar(motion) {
  const r = fx.radarInput();
  r.layout.blips.push(
    { key: "c1", x: -0.3, y: -0.6, status: "idle", sub: false },
    { key: "c2", x: 0.1, y: 0.7, status: "working", sub: true },
    { key: "c3", x: -0.1, y: -0.8, status: "blocked", sub: true },
  );
  r.tips = new Map([...r.tips, ["c1", "notes"], ["c2", "helper"], ["c3", "probe"]]);
  r.labels = placeLabels(r.layout.blips, new Map([["c1", "notes"], ["a2", "web-app"]]), r.size, "always");
  const tree = drawRadar({ ...r, t: fx.SENTINELS, open() {}, card() {}, ...(motion === undefined ? {} : { motion }) });
  return { r, tree };
}

test("with motion on only the working icon turns; blocked, done, idle and sub-agents are whole still icons", () => {
  const { tree } = motionRadar(undefined);
  assert.deepEqual(["a1", "a2", "b1", "c1", "c2", "c3"].map((k) => partsIn(tree, k)),
    [["agent-blocked.svg"], ["agent-working.svg"], ["agent-done.svg"], ["agent-idle.svg"], ["agent-sub.svg"], ["agent-sub.svg"]]);
  assert.deepEqual(movingIn(tree, "a2"), [["agent-working.svg", "spin", 12000]]);
  for (const k of ["a1", "b1", "c1", "c2", "c3"]) assert.deepEqual(movingIn(tree, k), [], k);
  // A working sub-agent shows the still sub-agent icon in the working colour.
  assert.equal(arg(kit.all(kit.byId(tree, "blip:c2")).find((n) => n.kind === "svg"), "text_color"), fx.SENTINELS.working);
  assert.equal(arg(kit.all(kit.byId(tree, "blip:c3")).find((n) => n.kind === "svg"), "text_color"), fx.SENTINELS.blocked);
});

test("a radar of only blocked agents and sub-agents has nothing that loops or turns", () => {
  const r = fx.radarInput();
  r.layout.blips = [
    { key: "a1", x: 0.3, y: -0.1, status: "blocked", sub: false },
    { key: "s1", x: -0.3, y: 0.2, status: "blocked", sub: true },
  ];
  const tree = drawRadar({ ...r, t: fx.SENTINELS, open() {} });
  assert.ok(!kit.all(tree).some((n) => n.calls.some(([c]) => c === "spin" || c === "loop")));
});

test("motion changes no box: the blips, the labels and their places are the same with it on and off", () => {
  const on = motionRadar(true).tree, off = motionRadar(false).tree;
  const boxes = (tree) => kit.all(tree).filter((n) => /^(blip|label):/.test(kit.idOf(n) ?? ""))
    .map((n) => [kit.idOf(n), arg(n, "left"), arg(n, "top"), arg(n, "w"), arg(n, "h")]);
  assert.deepEqual(boxes(on), boxes(off));
  assert.ok(boxes(on).some(([id]) => id === "label:a2"));
});

test("with motion off every blip draws its whole still icon", () => {
  const { tree } = motionRadar(false);
  assert.deepEqual(["a1", "a2", "b1", "c1", "c2", "c3"].map((k) => partsIn(tree, k)),
    [["agent-blocked.svg"], ["agent-working.svg"], ["agent-done.svg"], ["agent-idle.svg"], ["agent-sub.svg"], ["agent-sub.svg"]]);
  for (const k of ["a1", "a2", "b1", "c1", "c2", "c3"]) assert.deepEqual(movingIn(tree, k), [], k);
});

test("the centre loops only while `pulse` is set; an interrupt without it is a still ring", () => {
  const r = fx.radarInput();
  const centre = (extra) => kit.all(kit.byId(drawRadar({ ...r, t: fx.SENTINELS, open() {}, ...extra }), "radar-centre"));
  const loops = (nodes) => nodes.flatMap((n) => n.calls.filter(([c]) => c === "loop").map(([, a]) => a));
  assert.deepEqual(loops(centre({ interrupt: true, pulse: true })), [["opacity", { from: 0.1, to: 0.35, period: 1600 }]]);
  assert.deepEqual(loops(centre({ pulse: true })), [["opacity", { from: 0.1, to: 0.35, period: 1600 }]], "a replay needs no interrupt");
  for (const motion of [true, false]) {
    const nodes = centre({ interrupt: true, motion });
    assert.deepEqual(loops(nodes), []);
    assert.equal(nodes.filter((n) => n.calls.some(([c]) => c === "border_color")).length, 1);
  }
  assert.equal(centre({}).some((n) => n.calls.some(([c]) => c === "border_color")), false);
});

test("a blip whose status has no icon draws idle's beacon at full opacity in the unknown colour", () => {
  const r = fx.radarInput();
  r.layout.blips.push({ key: "u1", x: -0.3, y: -0.6, status: "unknown", sub: false });
  const tree = drawRadar({ ...r, t: fx.SENTINELS, open() {}, card() {} });
  const blip = kit.byId(tree, "blip:u1");
  const glyph = kit.all(blip).find((n) => n.kind === "svg");
  assert.deepEqual([glyph.path, arg(glyph, "text_color"), arg(blip, "opacity")],
    ["mods/herdradar/icons/agent-idle.svg", fx.SENTINELS.unknown, undefined]);
});

const MIN_MS = 60000;
function activeModel(over = {}) {
  const m = plainModel();
  m.areas = ["api", "billing", "web-app"];
  m.legend = { areas: ["api", "web-app"], more: 0 };
  m.groups[0].rows[0] = {
    ...m.groups[0].rows[0],
    lanes: [
      { sub: null, spans: [{ x0: 0.5, x1: 0.75, area: "api", ms: 15 * MIN_MS }] },
      { sub: "s1", spans: [{ x0: 0, x1: 0.5, area: "web-app", ms: 30 * MIN_MS }] },
    ],
    moreLanes: 2,
    clashes: [{ x0: 0.5, x1: 0.75, area: "api", other: "billing", ms: 15 * MIN_MS }],
    handoffs: [{ x: 0.5, count: 1, area: "api", from: "billing" }, { x: 0.6, count: 2, area: "api", from: "billing" }],
    messages: [{ x: 0.9, count: 1, type: "request", to: "web-app" }, { x: 0.95, count: 3, type: "reply", to: "web-app" }],
    ...over,
  };
  return m;
}

test("lane strips sit under the bar in their area's theme colour, with hovers that show no provider id", () => {
  const tree = timeline(activeModel(), { t: T });
  const own = kit.byId(tree, "lane:a1:0:0"), sub = kit.byId(tree, "lane:a1:1:0");
  assert.equal(arg(own, "bg"), T.ansi2);
  assert.equal(arg(sub, "bg"), T.ansi4, "web-app is third in the sorted areas");
  assert.equal(tipOf(own), "api · 15m");
  assert.equal(tipOf(sub), "web-app · 30m · sub-agent");
  assert.equal(arg(own, "h"), 4);
  assert.ok(arg(sub, "top") === arg(own, "top") + 5, "1 px apart");
  const bar = barNode(tree, "a1");
  assert.ok(arg(own, "top") >= arg(bar, "top") + 10, "under the bar");
  assert.equal(arg(sub, "left"), 0, "a sub lane starts where its time starts");
  // The row grows to hold them; a row without activity keeps its height.
  assert.ok(arg(kit.byId(tree, "row:a1"), "h") > 24);
  assert.equal(arg(kit.byId(tree, "row:b1"), "h"), 24);
});

test("more lanes than shown: \"+n\" after the row's name, not over the strips", () => {
  const tree = timeline(activeModel(), { t: T });
  const more = kit.byId(tree, "lanes-more:a1");
  assert.deepEqual([kit.texts(more), arg(more, "text_color"), tipOf(more)], [["+2"], T.muted, "2 more sub-agent lanes"]);
  const row = kit.nodeOf(kit.byId(tree, "row:a1"));
  const [name, track] = row.kids.map(kit.nodeOf);
  assert.ok(kit.all(name).includes(more), "in the name column");
  assert.ok(!kit.all(track).includes(more));
  assert.ok(kit.texts(name).includes("api"));
});

test("on a taller row the name stays level with the status bar", () => {
  const tree = timeline(activeModel(), { t: T });
  const row = kit.nodeOf(kit.byId(tree, "row:a1"));
  const [name] = row.kids.map(kit.nodeOf);
  const bar = barNode(tree, "a1");
  const track = row.kids.map(kit.nodeOf)[1];
  assert.ok(row.calls.some(([k]) => k === "items_start"));
  assert.equal(arg(name, "h"), 24, "the normal row text height: no clipped descenders");
  // Centred on the bar: the name box's middle is the bar's middle, and so is the wait's.
  assert.equal(arg(name, "mt") + 24 / 2, arg(track, "mt") + arg(bar, "top") + arg(bar, "h") / 2);
  const wait = row.kids.map(kit.nodeOf)[2];
  assert.deepEqual([arg(wait, "mt"), arg(wait, "h")], [arg(name, "mt"), 24]);
});

test("a clash strip at now stays inside the track", () => {
  const tree = timeline(activeModel({ clashes: [{ x0: 1, x1: 1, area: "api", other: "billing", ms: 0 }] }), { t: T });
  const clash = kit.byId(tree, "clash:a1:0");
  const trackW = arg(kit.nodeOf(kit.byId(tree, "row:a1")).kids.map(kit.nodeOf)[1], "w");
  assert.ok(arg(clash, "w") >= 1);
  assert.ok(arg(clash, "left") + arg(clash, "w") <= trackW, `${arg(clash, "left")} + ${arg(clash, "w")} > ${trackW}`);
});

test("a clash is a 2 px blocked strip under the lane block; handoffs and messages are ticks", () => {
  const tree = timeline(activeModel(), { t: T });
  const clash = kit.byId(tree, "clash:a1:0");
  const lanes = starts(tree, "lane:a1:");
  assert.deepEqual([arg(clash, "h"), arg(clash, "bg"), arg(clash, "border")], [2, T.blocked, undefined]);
  assert.equal(arg(clash, "top"), arg(lanes[1], "top") + 4 + 1, "under the last lane");
  assert.equal(tipOf(clash), "clash in api with billing · 15m");
  const hand = kit.byId(tree, "handoff:a1:0");
  assert.deepEqual([arg(hand, "w"), arg(hand, "bg"), tipOf(hand)], [2, T.foreground, "handoff from billing · api"]);
  assert.equal(tipOf(kit.byId(tree, "handoff:a1:1")), "2 handoffs");
  assert.equal(arg(hand, "top"), arg(lanes[0], "top"));
  assert.equal(arg(hand, "h"), 4 + 1 + 4, "the lane block's height");
  const msg = kit.byId(tree, "msg:a1:0");
  assert.deepEqual([arg(msg, "w"), arg(msg, "h"), arg(msg, "bg"), tipOf(msg)], [2, 6, T.accent, "request to web-app"]);
  assert.equal(tipOf(kit.byId(tree, "msg:a1:1")), "3 messages");
  assert.ok(arg(msg, "top") + 6 <= arg(barNode(tree, "a1"), "top"), "above the bar");
});

test("a clash on a row without lanes is just its strip; a handoff gets a lane-high block", () => {
  const tree = timeline(activeModel({ lanes: [], moreLanes: 0, messages: [], handoffs: [] }), { t: T });
  const clash = kit.byId(tree, "clash:a1:0");
  assert.equal(arg(clash, "top"), 10 + 1, "straight under the bar");
  assert.equal(arg(kit.byId(tree, "row:a1"), "h"), 10 + 1 + 2 + 14);
  assert.equal(kit.byId(tree, "lanes-more:a1"), null);
  const withHandoff = timeline(activeModel({ lanes: [], moreLanes: 0, messages: [] }), { t: T });
  assert.equal(arg(kit.byId(withHandoff, "handoff:a1:0"), "h"), 4);
  assert.equal(arg(kit.byId(withHandoff, "clash:a1:0"), "top"), 10 + 1 + 4 + 1);
});

test("the legend names the areas with a swatch each, directly under the last row", () => {
  const tree = timeline(activeModel(), { t: T });
  const legend = kit.byId(tree, "timeline-legend");
  assert.ok(legend);
  assert.deepEqual(kit.texts(legend), ["api", "web-app"]);
  const swatches = kit.all(legend).filter((n) => arg(n, "w") === 8 && arg(n, "h") === 8);
  assert.deepEqual(swatches.map((n) => arg(n, "bg")), [T.ansi2, T.ansi4]);
  // The last thing in the rows' flow; the note stays below.
  assert.equal(kit.nodeOf(kit.byId(tree, "timeline-rows")).kids.map(kit.nodeOf).at(-1), legend);
  const order = kit.nodeOf(tree).kids.map((k) => kit.idOf(kit.nodeOf(k)));
  assert.deepEqual(order.slice(-2), ["timeline-rows", "timeline-note"]);
  assert.equal(kit.byId(timeline(plainModel()), "timeline-legend"), null);
  const many = activeModel();
  many.legend = { areas: ["api"], more: 3 };
  assert.deepEqual(kit.texts(kit.byId(timeline(many, { t: T }), "timeline-legend")), ["api", "+3"]);
});

test("a legend entry wider than the column is cut with an ellipsis", () => {
  const m = activeModel();
  const long = "a".repeat(32);
  m.areas = [long];
  m.legend = { areas: [long], more: 0 };
  const legend = kit.byId(timeline(m, { t: T, width: 120 }), "timeline-legend");
  const text = kit.all(legend).find((n) => n.kids.includes(long));
  assert.ok(arg(text, "w") <= 120 - 16 - 8 - 3);
  assert.ok(text.calls.some(([k]) => k === "text_ellipsis"));
});

test("a busy 7d window in a 360 px column stays bounded: one mark per column per row", () => {
  const now = Date.parse("2026-06-10T12:00:00.000Z");
  const from = now - 7 * 24 * 3600000;
  const items = Array.from({ length: 12 }, (_, i) => ({ key: `k${i}`, space: "sp1", spaceName: "atlas", tab: `agent-${i}`, status: "working", sub: false, parent: null }));
  const msgList = [];
  for (let n = 0; n < 500; n++) for (let i = 0; i < 12; i++) msgList.push({ ts: from + ((n * 12 + i) * 7 * 24 * 3600000) / 6000, from: `k${i}`, to: `k${(i + 1) % 12}`, type: "request" });
  const props = { window: "7d", groupBy: "space" };
  const { trackW } = columnsFor(items.map((it) => ({ tab: rowName(it, props.groupBy), sub: it.sub })), 360, false);
  const model = layoutTimeline([], items, props, now, { tracks: { msgList }, known: items, columns: trackW });
  const tree = timeline(model, { t: T, windowName: "7d" });
  const marks = starts(tree, "msg:");
  // Five lanes per agent switching between two areas every minute, then every ten.
  for (const every of [60000, 600000]) {
    const lane = (sub) => {
      const spans = [];
      for (let t = from, i = 0; t < now; t += every, i++) spans.push({ from: t, to: t + every, area: i % 2 ? "billing" : "api" });
      return { sub, spans };
    };
    const lanes = new Map(items.map((it) => [it.key, [lane(null), lane("s1"), lane("s2"), lane("s3"), lane("s4")]]));
    const busy = layoutTimeline([], items, props, now, { tracks: { lanes, areas: ["api", "billing"] }, known: items, columns: trackW });
    const drawn = timeline(busy, { t: T, windowName: "7d" });
    const strips = starts(drawn, "lane:");
    assert.ok(strips.length <= 12 * 4 * Math.floor(trackW), `${every}: ${strips.length} strips`);
    assert.ok(kit.all(drawn).length < 12 * (4 * Math.floor(trackW) + 30), `${every}: ${kit.all(drawn).length} elements`);
  }
  assert.ok(marks.length <= 12 * Math.floor(trackW), `${marks.length} marks`);
  for (const row of model.groups[0].rows) {
    const cols = row.messages.map((m) => Math.min(trackW - 1, Math.floor(m.x * trackW)));
    assert.equal(new Set(cols).size, cols.length, "no two marks in one column");
    assert.equal(starts(kit.byId(tree, `row:${row.key}`), "msg:").length, row.messages.length);
  }
  assert.ok(kit.all(tree).length < 12 * (Math.floor(trackW) + 30), `${kit.all(tree).length} elements`);
});

test("60,000 status changes in a busy 7d window draw at most one bar per column per row", () => {
  const now = Date.parse("2026-06-10T12:00:00.000Z");
  const from = now - 7 * 24 * 3600000;
  const items = Array.from({ length: 12 }, (_, i) => ({ key: `k${i}`, space: "sp1", spaceName: "atlas", tab: `agent-${i}`, status: "working", sub: false, parent: null }));
  const statuses = ["working", "blocked", "working", "done", "idle"];
  const lines = [{ v: 1, t: "start", ts: from }];
  // Each agent changes status every two minutes or so: 5,000 changes each.
  for (let n = 0; n < 5000; n++) {
    for (let i = 0; i < 12; i++) {
      const ts = from + Math.floor(((n * 12 + i) * 7 * 24 * 3600000) / 60000);
      lines.push({ v: 1, t: "st", ts, k: `k${i}`, space: "atlas", tab: `agent-${i}`, app: null, sub: false,
        from: n === 0 ? null : statuses[(n - 1) % 5], to: statuses[n % 5] });
    }
  }
  const props = { window: "7d", groupBy: "space" };
  const { trackW } = columnsFor(items.map((it) => ({ tab: rowName(it, props.groupBy), sub: it.sub })), 360, false);
  const model = layoutTimeline(lines, items, props, now, { columns: trackW });
  const tree = timeline(model, { t: T, windowName: "7d" });
  // However many changes: at most a bar per column per row, within the drawing limit.
  let units = 0;
  for (const row of model.groups[0].rows) {
    assert.equal(barsOf(tree, row.key).length, (row.drawn ?? row.bars).filter((b) => b.x1 > b.x0).length);
    units += unitsOf(tree, row.key);
  }
  assert.ok(units <= RECT_LIMIT, `${units} units`);
  assert.ok(kit.all(tree).length < 12 * 20, `${kit.all(tree).length} elements`);
  for (const row of model.groups[0].rows) {
    assert.equal(row.bars[0].x0, 0);
    assert.equal(row.bars.at(-1).x1, 1);
    for (let i = 1; i < row.bars.length; i++) {
      assert.equal(row.bars[i].x0, row.bars[i - 1].x1, "the bars meet");
      assert.notEqual(row.bars[i].status, row.bars[i - 1].status, "neighbours with one status join");
      assert.ok(row.bars[i].x1 - row.bars[i].x0 >= 1 / Math.floor(trackW) - 1e-9, "no bar narrower than a column");
    }
  }
});

test("collapsed: only the header, with the chevron, the title and the summary", () => {
  const tree = timeline(activeModel(), { t: T, collapsed: true, summary: "2 blocked · 1 done", onToggle() {}, toggleFocus: {} });
  const toggle = kit.byId(tree, "timeline-toggle");
  assert.deepEqual(kit.texts(toggle), ["▸", "timeline"]);
  assert.ok(kit.texts(tree).includes("2 blocked · 1 done"));
  for (const id of ["timeline-axis", "timeline-rows", "timeline-legend", "timeline-note", "window:1h", "row:a1"]) {
    assert.equal(kit.byId(tree, id), null, id);
  }
  const open = timeline(activeModel(), { t: T, collapsed: false, summary: "2 blocked · 1 done", onToggle() {}, toggleFocus: {} });
  assert.deepEqual(kit.texts(kit.byId(open, "timeline-toggle")), ["▾", "timeline"]);
  assert.ok(!kit.texts(open).includes("2 blocked · 1 done"));
});

test("the toggle answers a click and Enter, keeps its press and tracks its focus handle", () => {
  const calls = [];
  const focus = { handle: 1 };
  const tree = timeline(plainModel(), { collapsed: false, onToggle: () => calls.push("t"), toggleFocus: focus });
  const toggle = kit.byId(tree, "timeline-toggle");
  assert.equal(arg(toggle, "track_focus"), focus);
  const cx = kit.fakeCx();
  kit.handlerOf(toggle, "on_mouse_down")({}, cx);
  assert.equal(cx.stopped, 1);
  kit.handlerOf(toggle, "on_click")({}, cx);
  kit.handlerOf(toggle, "on_key_down")({ key: "enter" }, cx);
  kit.handlerOf(toggle, "on_key_down")({ key: "a" }, cx);
  assert.deepEqual(calls, ["t", "t"]);
});

test("message arcs are one path in the accent colour at 60%, under the centre, the labels and the blips", () => {
  const r = fx.radarInput();
  const arcs = [{ x1: 0.3, y1: -0.1, x2: 0.5, y2: 0.4, type: "request" }];
  const tree = drawRadar({ ...r, t: fx.SENTINELS, open() {}, arcs });
  const kids = kit.nodeOf(tree).kids.map(kit.nodeOf);
  const at = kids.findIndex((n) => n.kind === "paint_path" && kit.idOf(n) === undefined && n.background?.color === `${fx.SENTINELS.accent}99`);
  assert.ok(at > 0, "an accent path");
  const firstLabel = kids.findIndex((n) => (kit.idOf(n) ?? "").startsWith("label:"));
  const firstBlip = kids.findIndex((n) => (kit.idOf(n) ?? "").startsWith("blip:"));
  const centre = kids.findIndex((n) => kit.idOf(n) === "radar-centre");
  assert.ok(at < centre && at < firstLabel && at < firstBlip);
  assert.equal(kids.length, kidsOf(drawRadar({ ...r, t: fx.SENTINELS, open() {} })).length + 1);
});

// ---- the pointer line and the zoom ----

const { pointerLabel, timeAt } = await import("../mods/herdradar/timeline.js");
const ON = /^on_/;
// The timeline's own calls without its handlers, the rest as drawn.
const withoutRootHandlers = (s) => ({ ...s, calls: s.calls.filter(([k]) => !ON.test(k)) });
// The name column holds every row drawn, a folded space's heading included.
const geometry = (model) => columnsFor(model.heads ?? drawnRows(model), 360, false);
const trackLeft = (model) => geometry(model).left;
function pointerOpts(over = {}) {
  const heard = [];
  const pointer = {
    col: null, drag: null,
    move: (col, cx) => heard.push(["move", col, !!cx]),
    down: (col, cx) => heard.push(["down", col, !!cx]),
    dragTo: (col, held, pick, cx) => heard.push(["drag", col, held, typeof pick, !!cx]),
    up: (pick, cx) => heard.push(["up", pick, !!cx]),
    ...over,
  };
  return { pointer, heard };
}
const overlayOf = (tree) => {
  const rowsBox = kit.nodeOf(kit.byId(tree, "timeline-rows")).kids.map(kit.nodeOf)[0];
  return rowsBox.kids.map(kit.nodeOf).at(-1);
};

test("with the pointer wired but away and no zoom, the timeline draws as without it but for its own handlers", () => {
  const { pointer } = pointerOpts();
  const now = fx.shape(timeline(plainModel(), { pointer, zoom: null }));
  assert.deepEqual(withoutRootHandlers(now), fx.shape(timeline(plainModel())));
  assert.deepEqual(now.calls.filter(([k]) => ON.test(k)).map(([k, a]) => [k, ...a.filter((x) => x !== "fn")]),
    [["on_mouse_move"], ["on_hover"], ["on_mouse_down", "left"], ["on_window_mouse_move"], ["on_window_mouse_up", "left"]]);
});

test("the pointer's column draws a 1 px muted line over the rows and its time in the axis, hiding the ticks it meets", () => {
  const model = plainModel();
  const { trackW } = geometry(model);
  const { pointer } = pointerOpts({ col: 40 });
  const tree = timeline(model, { pointer });
  const label = pointerLabel(timeAt(40 / trackW, model.from, model.to), model.to - model.from);
  const axis = kit.byId(tree, "timeline-axis");
  const axisTexts = kit.texts(axis);
  assert.ok(axisTexts.includes(label), `${label} in ${axisTexts}`);
  assert.ok(!axisTexts.includes(model.ticks[1].label), "the tick label under it is hidden");
  assert.ok(axisTexts.includes(model.ticks.at(-1).label), "a tick label clear of it stays");
  const tag = kit.nodeOf(axis).kids.map(kit.nodeOf).find((n) => n.kids.includes(label));
  assert.equal(arg(tag, "text_color"), fx.SENTINELS.muted);
  assert.equal(arg(tag, "left"), 40 - textPx(label, 9) / 2);
  const overlay = overlayOf(tree);
  assert.equal(arg(overlay, "left"), trackLeft(model));
  assert.deepEqual([arg(overlay, "top"), arg(overlay, "bottom")], [0, 0], "from the top of the rows to the bottom of the last");
  const line = overlay.kids.map(kit.nodeOf)[0];
  assert.deepEqual([arg(line, "left"), arg(line, "w"), arg(line, "bg"), arg(line, "top"), arg(line, "bottom")], [40, 1, fx.SENTINELS.muted, 0, 0]);
  // It takes no pointer events: no id, handler, hover or tooltip on it, so bars keep theirs.
  for (const n of [overlay, ...kit.all(overlay), tag]) {
    for (const [k] of n.calls) assert.doesNotMatch(k, /^on_|^id$|^tooltip$|^hover$|^cursor/);
  }
  // The rows themselves are drawn as before, inside the box that holds the line.
  assert.ok(kit.byId(tree, "row:a1") && barsOf(tree, "a1").length === 3);
  // The bar under the line holds its hover.
  assert.ok(kit.all(kit.byId(tree, "row:a1")).some((n) => /^bar:a1:\d+$/.test(kit.idOf(n) ?? "") && tipOf(n)));
});

test("the timeline turns pointer events into track columns, and keeps the press of a drag it starts", () => {
  const model = plainModel();
  const left = trackLeft(model);
  const { trackW } = geometry(model);
  const { pointer, heard } = pointerOpts();
  const tree = kit.byId(timeline(model, { pointer }), "timeline");
  const cx = kit.fakeCx();
  const on = (name) => kit.handlerOf(tree, name);
  on("on_mouse_move")({ position: { x: 0, y: 0 }, local_position: { x: left + 50.4, y: 40 } }, cx);
  on("on_mouse_move")({ position: { x: 0, y: 0 }, local_position: { x: left + 50, y: 10 } }, cx);
  on("on_mouse_move")({ position: { x: 0, y: 0 }, local_position: { x: left - 3, y: 60 } }, cx);
  on("on_hover")(false, cx);
  on("on_hover")(true, cx);
  assert.deepEqual(heard.splice(0), [["move", 50, true], ["move", null, true], ["move", null, true], ["move", null, true]]);
  on("on_mouse_down")({ button: "left", position: { x: 0, y: 0 }, local_position: { x: left + 20, y: 30 } }, cx);
  assert.deepEqual([heard.splice(0), cx.stopped], [[["down", 20, true]], 1], "a press on the track: keeps its press");
  on("on_mouse_down")({ button: "left", position: { x: 0, y: 0 }, local_position: { x: left + 20, y: 5 } }, cx);
  assert.deepEqual([heard.splice(0), cx.stopped], [[], 1], "a press on the header is not the timeline's");
  on("on_window_mouse_move")({ position: { x: 0, y: 0 }, local_position: { x: left + trackW + 90, y: 500 }, pressed_button: "left" }, cx);
  on("on_window_mouse_move")({ position: { x: 0, y: 0 }, local_position: { x: left - 90, y: -5 }, pressed_button: "left" }, cx);
  on("on_window_mouse_move")({ position: { x: 0, y: 0 }, local_position: { x: left + 7, y: 30 } }, cx);
  assert.deepEqual(heard.splice(0), [["drag", trackW, true, "function", true], ["drag", 0, true, "function", true], ["drag", 7, false, "function", true]],
    "outside the timeline a drag goes to the track's edge; a move with no left button says it was let go");
  on("on_window_mouse_up")({ button: "left", position: { x: 0, y: 0 } }, cx);
  const [[kind, pick]] = heard.splice(0);
  assert.equal(kind, "up");
  // The stretch between two columns: ordered, inside what is shown, and none under a minute.
  assert.deepEqual(pick(trackW, 0), { from: model.from, to: model.to });
  assert.deepEqual(pick(0, trackW / 2), { from: model.from, to: model.from + (model.to - model.from) / 2 });
  assert.equal(pick(10, 12), null, "2 px of an hour is under a minute");
});

test("at a Herdr zoom of 1.5 event positions are divided by it, so columns sit under the pointer", () => {
  const model = plainModel();
  const left = trackLeft(model);
  const { trackW } = geometry(model);
  const { pointer, heard } = pointerOpts({ scale: 1.5 });
  const tree = kit.byId(timeline(model, { pointer }), "timeline");
  const cx = kit.fakeCx();
  const on = (name) => kit.handlerOf(tree, name);
  on("on_mouse_move")({ position: { x: 0, y: 0 }, local_position: { x: (left + 30) * 1.5, y: 40 * 1.5 } }, cx);
  on("on_mouse_move")({ position: { x: 0, y: 0 }, local_position: { x: (left + 30) * 1.5, y: 20 * 1.5 } }, cx);
  on("on_mouse_down")({ button: "left", position: { x: 0, y: 0 }, local_position: { x: (left + 20) * 1.5, y: 30 * 1.5 } }, cx);
  on("on_window_mouse_move")({ position: { x: 0, y: 0 }, local_position: { x: (left + 60) * 1.5, y: 40 }, pressed_button: "left" }, cx);
  on("on_window_mouse_move")({ position: { x: 0, y: 0 }, local_position: { x: (left + trackW) * 1.5 + 10, y: 40 }, pressed_button: "left" }, cx);
  assert.deepEqual(heard.map((h) => h.slice(0, 2)), [["move", 30], ["move", null], ["down", 20], ["drag", 60], ["drag", trackW]],
    "the header at 20 layout px is still the header");
});

// The nodes from `root` down to the first one `match` picks, or null.
function chainTo(root, match, path = []) {
  const n = kit.nodeOf(root);
  if (!n) return null;
  const here = [...path, n];
  if (match(n)) return here;
  for (const k of n.kids) {
    const found = chainTo(k, match, here);
    if (found) return found;
  }
  return null;
}
// Who hears a left press on the last node of a chain: the deepest node on it with a left press handler.
const heardBy = (chain) => [...chain].reverse().find((n) => n.calls.some(([k, a]) => k === "on_mouse_down" && a[0] === "left"));

test("a drag starts anywhere on the track: tick row, a space row, a row's bars, empty track", () => {
  const model = plainModel();
  const left = trackLeft(model);
  const { pointer, heard } = pointerOpts();
  const pressed = [];
  const tree = timeline(model, {
    pointer, press: (key, _p, button) => pressed.push([key, button]),
    onSpace() {}, spacePress: (space, _p, button) => pressed.push([`space:${space}`, button]),
  });
  const root = kit.nodeOf(kit.byId(tree, "timeline"));
  const places = {
    "the tick row": (n) => kit.idOf(n) === "timeline-axis",
    "empty track between rows": (n) => kit.idOf(n) === "timeline-rows",
  };
  for (const [what, match] of Object.entries(places)) {
    assert.equal(heardBy(chainTo(root, match)), root, `${what}: the timeline hears the press`);
  }
  // The timeline turns that press into a drag wherever it lands on the track.
  const cx = kit.fakeCx();
  for (const y of [30, 200]) kit.handlerOf(root, "on_mouse_down")({ button: "left", position: { x: 0, y: 0 }, local_position: { x: left + 20, y } }, cx);
  assert.deepEqual(heard.splice(0).map((h) => h.slice(0, 2)), [["down", 20], ["down", 20]]);
  // A bar's press is its row's, which starts the drag itself through `press`; a space row's
  // press is the space row's, through `spacePress`.
  const row = heardBy(chainTo(root, (n) => n === barNode(tree, "a1")));
  assert.equal(kit.idOf(row), "row:a1");
  kit.handlerOf(row, "on_mouse_down")({ position: { x: 1, y: 1 } }, kit.fakeCx());
  const heading = kit.nodeOf(kit.byId(tree, "group:sp1"));
  assert.equal(heardBy(chainTo(root, (n) => n === heading)), heading);
  kit.handlerOf(heading, "on_mouse_down")({ position: { x: 1, y: 1 } }, kit.fakeCx());
  assert.deepEqual(pressed, [["a1", "left"], ["space:sp1", "left"]]);
});

test("a space row: the chevron, the chip and the name, then the marks in the wait's column; an open space's name may use the track's room", () => {
  const model = plainModel();
  const tree = timeline(model, { pointer: pointerOpts().pointer, onSpace() {} });
  for (const id of ["group:sp1", "group:sp2"]) {
    const heading = kit.nodeOf(kit.byId(tree, id));
    assert.equal(arg(heading, "w"), undefined, `${id} spans the row`);
    const [head, marks] = kidsOf(heading);
    assert.ok(head.calls.some(([k]) => k === "flex_1"), `${id}: open, the name takes the room up to the marks`);
    assert.equal(arg(marks, "w"), 44);
  }
  const folded = structuredClone(model);
  folded.groups[0] = { ...folded.groups[0], rows: [], collapsed: true, track: { key: "space:sp1", tab: "atlas", track: true, bars: [{ x0: 0, x1: 1, status: "blocked", ms: 1 }], lanes: [], moreLanes: 0, clashes: [], handoffs: [], messages: [] } };
  const shut = timeline(folded, { onSpace() {} });
  const [head, track, marks] = kidsOf(kit.byId(shut, "group:sp1"));
  assert.equal(arg(head, "w"), 20 + geometry(folded).labelW, "folded, the name stops at the name column");
  assert.equal(arg(track, "w"), geometry(folded).trackW);
  assert.equal(arg(marks, "w"), 44);
  assert.deepEqual(kit.texts(head), ["▸", "A", "atlas"], "the space's letter, no number");
});

test("a drag past the threshold draws a band in the accent at 20% from the axis to the last row", () => {
  const model = plainModel();
  const band = (n) => n && kit.all(n).find((x) => arg(x, "bg") === `${fx.SENTINELS.accent}33`);
  const tree = timeline(model, { pointer: pointerOpts({ col: 100, drag: { start: 100, end: 40, moved: true } }).pointer });
  const rowsBand = band(overlayOf(tree));
  assert.deepEqual([arg(rowsBand, "left"), arg(rowsBand, "w"), arg(rowsBand, "top"), arg(rowsBand, "bottom")], [40, 60, 0, 0]);
  const axisBand = band(kit.byId(tree, "timeline-axis"));
  assert.deepEqual([arg(axisBand, "left"), arg(axisBand, "w"), arg(axisBand, "h")], [40, 60, 14]);
  const still = timeline(model, { pointer: pointerOpts({ drag: { start: 100, end: 102, moved: false } }).pointer });
  assert.equal(band(kit.byId(still, "timeline")), undefined, "not yet a drag: nothing drawn");
  assert.equal(kit.idOf(kit.nodeOf(kit.byId(still, "timeline-rows")).kids.map(kit.nodeOf)[0]), "group:sp1", "the rows, in no box over them");
});

test("zoomed: the header has only the title and the way back, named for its window, highlighted, which answers a click and Enter", () => {
  const heard = [];
  const focus = { handle: "zoom" };
  const tree = timeline(plainModel(), { zoom: { focus, onZoomOut: (cx) => heard.push(!!cx) } });
  const zoom = kit.byId(tree, "zoom-out");
  assert.deepEqual(kit.texts(zoom), ["back to 1 h"]);
  assert.equal(tipOf(zoom), "back to 1 h");
  assert.equal(arg(zoom, "bg"), fx.SENTINELS.selected);
  for (const id of ["1h", "today", "24h", "72h", "7d"]) assert.equal(kit.byId(tree, `window:${id}`), null, id);
  assert.equal(arg(zoom, "track_focus"), focus);
  const cx = kit.fakeCx();
  kit.handlerOf(zoom, "on_mouse_down")({}, cx);
  assert.equal(cx.stopped, 1);
  kit.handlerOf(zoom, "on_click")({}, cx);
  kit.handlerOf(zoom, "on_key_down")({ key: "enter" }, cx);
  assert.deepEqual(heard, [true, true]);
  const today = kit.byId(timeline(plainModel(), { windowName: "today", zoom: { focus, onZoomOut() {} } }), "zoom-out");
  assert.equal(tipOf(today), "back to today");
  assert.deepEqual(kit.texts(today), ["back to today"]);
  assert.equal(kit.byId(timeline(plainModel()), "zoom-out"), null);
});

// What the header's parts need by the mod's text estimate, the title left out (it clips first):
// the padding, the icon when drawn, the + inside the title, every control after the title, and
// the gaps between the header's parts.
function headerNeed(tree) {
  const header = kit.nodeOf(tree).kids.map(kit.nodeOf)[0];
  const kids = header.kids.map(kit.nodeOf);
  let need = 2 * arg(header, "px") + arg(header, "gap") * (kids.length - 1);
  for (const n of kids) {
    if (n.kind === "svg") need += 12;
    else if (kit.idOf(n)?.startsWith("window:") || kit.idOf(n) === "zoom-out") need += 2 * arg(n, "px") + textPx(kit.texts(n).join(""), 10);
  }
  const plus = kit.byId(tree, "space-new");
  if (plus) need += arg(plus, "w") + 4;
  return need;
}

test("the header fits 240 to 360 px by the mod's text estimate, expanded, collapsed and zoomed, with and without the +: the title clips, the controls stay whole", () => {
  const states = [["expanded", {}], ["collapsed", { collapsed: true, summary: "2 blocked · 1 done" }]];
  for (const [windowName] of [["1h"], ["today"], ["24h"], ["72h"], ["7d"]]) states.push([`zoomed ${windowName}`, { windowName, zoom: { focus: {}, onZoomOut() {} } }]);
  for (const width of [240, 260, 320, 360]) {
    for (const [state, over] of states) {
      for (const newSpace of [null, { focus: {}, onNewSpace() {} }]) {
        const tree = timeline(plainModel(), { width, ...over, newSpace });
        const tag = `${width} ${state} ${newSpace ? "with" : "without"} +`;
        const need = headerNeed(tree);
        assert.ok(need <= width, `${tag}: needs ${need}`);
        const header = kit.nodeOf(tree).kids.map(kit.nodeOf)[0];
        const title = header.kids.map(kit.nodeOf).find((n) => n.kids.some((k) => kit.idOf(kit.nodeOf(k)) === "timeline-toggle"));
        assert.ok(title && arg(title, "min_w") === 0 && title.calls.some(([k]) => k === "overflow_hidden"), `${tag}: the title clips`);
        const toggle = kit.byId(tree, "timeline-toggle");
        assert.ok(toggle.calls.some(([k]) => k === "overflow_hidden") && arg(toggle, "min_w") === 0, `${tag}: the toggle clips`);
        if (width >= 320 && !over.collapsed) assert.ok(header.kids.map(kit.nodeOf).some((n) => n.kind === "svg"), `${tag}: the icon stays at 320`);
      }
    }
  }
});

test("a zoomed view writes its start and end at the axis ends, in the muted colour; ticks they would meet give way", () => {
  // The fixture's hour, zoomed to its minutes 5 to 50; the rows are the fixture's.
  const base = plainModel();
  const model = layoutTimeline([], [], { window: "1h", groupBy: "space" }, base.to, { range: { from: base.from + 5 * 60000, to: base.from + 50 * 60000 } });
  assert.equal(model.edges.length, 2);
  const tree = timeline({ ...model, groups: base.groups, heads: base.heads }, { zoom: { focus: {}, onZoomOut() {} } });
  const axis = kit.byId(tree, "timeline-axis");
  const { trackW } = geometry(base);
  const kids = kit.nodeOf(axis).kids.map(kit.nodeOf);
  const [start, end] = model.edges.map((label) => kids.find((n) => n.kids.includes(label)));
  assert.ok(start && end, kit.texts(axis).join(","));
  assert.deepEqual([arg(start, "left"), arg(start, "text_color")], [0, fx.SENTINELS.muted]);
  assert.deepEqual([arg(end, "left") + arg(end, "w"), arg(end, "text_color")], [trackW, fx.SENTINELS.muted]);
  // No tick label is drawn over either end.
  const ticks = kids.filter((n) => n !== start && n !== end && n.kids.length === 1 && typeof n.kids[0] === "string");
  assert.ok(ticks.length >= 1);
  for (const k of ticks) {
    const mid = arg(k, "left") + arg(k, "w") / 2, half = textPx(k.kids[0], 9) / 2;
    assert.ok(mid - half >= arg(start, "w") + 4 && mid + half <= arg(end, "left") - 4, `${k.kids[0]} meets an edge`);
  }
  // A window has no edge times: the axis is its ticks alone.
  const plainAxis = kit.nodeOf(kit.byId(timeline(base), "timeline-axis")).kids.map(kit.nodeOf);
  assert.ok(plainAxis.every((n) => arg(n, "w") === 36 || arg(n, "w") === 1), "only tick labels and tick lines");
});

test("the pointer's time hides an edge time it would meet", () => {
  const base = plainModel();
  const model = layoutTimeline([], [], { window: "1h", groupBy: "space" }, base.to, { range: { from: base.from + 5 * 60000, to: base.from + 50 * 60000 } });
  const { trackW } = geometry(base);
  const { pointer } = pointerOpts({ col: 20 });
  const axis = kit.byId(timeline({ ...model, groups: base.groups, heads: base.heads }, { pointer, zoom: { focus: {}, onZoomOut() {} } }), "timeline-axis");
  const label = pointerLabel(timeAt(20 / trackW, model.from, model.to), model.to - model.from);
  assert.notEqual(label, model.edges[0]);
  assert.ok(kit.texts(axis).includes(label));
  assert.ok(!kit.texts(axis).includes(model.edges[0]), "the start gives way to the pointer's time");
  assert.ok(kit.texts(axis).includes(model.edges[1]), "the end stays");
});

test("a stretch that ends before now draws no now line", () => {
  const nowLines = (tree) => kit.all(kit.nodeOf(kit.byId(tree, "row:b1")).kids[1]).filter((n) => arg(n, "bg") === fx.SENTINELS.accent);
  assert.equal(nowLines(timeline(plainModel())).length, 1);
  assert.equal(nowLines(timeline({ ...plainModel(), nowShown: true })).length, 1);
  assert.equal(nowLines(timeline({ ...plainModel(), nowShown: false })).length, 0);
});

// The centre: the count of the most urgent group over its word, or the spark over "All clear".
const blips = (b, d, n = 0) => [
  ...Array.from({ length: b }, (_, i) => ({ key: `b${i}`, x: 0.5, y: 0, status: "blocked", sub: false })),
  ...Array.from({ length: d }, (_, i) => ({ key: `d${i}`, x: 0, y: 0.5, status: "done", sub: false })),
  ...Array.from({ length: n }, (_, i) => ({ key: `w${i}`, x: 0, y: -0.5, status: "working", sub: false })),
];
const centreOf = (b, d, over = {}) => {
  const r = fx.radarInput();
  return kit.byId(drawRadar({ ...r, layout: { slices: [], blips: blips(b, d, 1) }, labels: [], names: [], t: fx.SENTINELS, open() {}, ...over }), "radar-centre");
};

test("the centre names blocked first, else done, else All clear", () => {
  const S = fx.SENTINELS;
  const colourOfText = (c, text) => {
    const holder = kit.all(c).find((n) => n.kids.length === 1 && n.kids[0] === text);
    return arg(holder, "text_color");
  };
  for (const [b, d, texts, colour] of [[1, 0, ["1", "blocked"], S.blocked], [0, 2, ["2", "done"], S.done], [1, 1, ["1", "blocked"], S.blocked], [3, 12, ["3", "blocked"], S.blocked]]) {
    const c = centreOf(b, d);
    assert.deepEqual(kit.texts(c), texts, `${b} blocked ${d} done`);
    assert.equal(colourOfText(c, texts[0]), colour);
  }
  assert.deepEqual(kit.texts(centreOf(0, 0)), ["All clear"]);
  assert.ok(kit.all(centreOf(0, 0)).some((n) => n.kind === "svg"), "the spark");
  assert.deepEqual(kit.texts(centreOf(0, 120)), ["99+", "done"]);
  assert.deepEqual(kit.texts(centreOf(100, 0)), ["99+", "blocked"]);
  assert.deepEqual(kit.texts(centreOf(0, 99)), ["99", "done"]);
});

test("the centre's hover starts with the mix; none when nobody is blocked or done", () => {
  assert.equal(tipOf(centreOf(3, 12)), "3 blocked · 12 done");
  assert.equal(tipOf(centreOf(0, 2)), "2 done");
  assert.equal(tipOf(centreOf(0, 120)), "120 done");
  assert.equal(tipOf(centreOf(1, 0, { interrupt: true, opens: { tip: "go to atlas · blocked · waiting 1m", open() {}, focus: null } })),
    "1 blocked · interrupt · go to atlas · blocked · waiting 1m");
  assert.equal(tipOf(centreOf(0, 2, { opens: { tip: "open my-list", open() {}, focus: null } })), "2 done · open my-list");
  assert.equal(tipOf(centreOf(0, 0)), null);
  assert.equal(tipOf(centreOf(0, 0, { opens: { tip: "open my-list", open() {}, focus: null } })), "open my-list");
});

test("at 280 px the centre drops a word wider than the core, and keeps the one that fits", () => {
  assert.deepEqual(kit.texts(centreOf(2, 0, { size: 280 })), ["2"]);
  assert.deepEqual(kit.texts(centreOf(0, 2, { size: 280 })), ["2", "done"]);
  assert.deepEqual(kit.texts(centreOf(0, 0, { size: 280 })), []);
  assert.deepEqual(kit.texts(centreOf(2, 0, { size: 240 })), ["2"]);
});

test("no 'need you' anywhere in the radar", () => {
  const r = fx.radarInput();
  for (const [b, d] of [[1, 0], [0, 2], [0, 0]]) {
    const tree = drawRadar({ ...r, layout: { slices: [], blips: blips(b, d) }, labels: [], names: [], t: fx.SENTINELS, open() {} });
    assert.ok(!JSON.stringify(tree).includes("need you"));
  }
});

// ---- the away stretch marked on the timeline ----

// The mark's band: the overlay's child at the faint foreground opacity.
const markOf = (tree) => {
  const rowsBox = kit.nodeOf(kit.byId(tree, "timeline-rows")).kids.map(kit.nodeOf)[0];
  if (!rowsBox.calls.some(([k]) => k === "relative")) return null;
  return kit.all(overlayOf(tree)).find((n) => arg(n, "bg") === `${fx.SENTINELS.foreground}0f`) ?? null;
};
const markEdges = (tree) => kit.all(overlayOf(tree)).filter((n) => arg(n, "bg") === `${fx.SENTINELS.foreground}59`);

test("a stretch inside the window is a faint neutral band over every row, with thin edge lines; it takes no pointer events", () => {
  const model = plainModel();
  const { trackW } = geometry(model);
  const span = model.to - model.from;
  const mark = { from: model.from + span / 4, to: model.from + span / 2 };
  const tree = timeline(model, { mark });
  const band = markOf(tree);
  assert.ok(band, "a band");
  // On whole px, as every edge on the track.
  const q = Math.round(trackW / 4), h = Math.round(trackW / 2);
  assert.deepEqual([arg(band, "left"), arg(band, "w"), arg(band, "top"), arg(band, "bottom")], [q, h - q, 0, 0]);
  const overlay = overlayOf(tree);
  assert.equal(arg(overlay, "left"), trackLeft(model));
  assert.deepEqual(markEdges(tree).map((n) => [arg(n, "left"), arg(n, "w")]), [[q, 1], [h - 1, 1]]);
  for (const n of [overlay, ...kit.all(overlay)]) {
    for (const [k] of n.calls) assert.doesNotMatch(k, /^on_|^id$|^tooltip$|^hover$|^cursor/);
  }
  // Neutral: the theme's foreground at low opacity, never a status colour or the drag's accent.
  assert.ok(![fx.SENTINELS.blocked, fx.SENTINELS.done, fx.SENTINELS.working, fx.SENTINELS.idle, fx.SENTINELS.accent].includes(arg(band, "bg").slice(0, 7)));
  // The rows are still drawn, and a bar under the band keeps its hover.
  assert.equal(barsOf(tree, "a1").length, 3);
  const under = timeline(model, { mark, pointer: pointerOpts({ col: Math.floor((trackW * 3) / 8) }).pointer });
  const box = kit.all(kit.byId(under, "row:a1")).find((n) => /^bar:a1:\d+$/.test(kit.idOf(n) ?? ""));
  assert.match(tipOf(box), /^(not recorded|working|blocked) · /);
  assert.ok(!kit.all(overlayOf(under)).includes(box), "in the row, not in the band's overlay");
});

test("a stretch partly outside the window is clipped to it, without the edge line it lost; wholly outside, nothing", () => {
  const model = plainModel();
  const { trackW } = geometry(model);
  const span = model.to - model.from;
  const before = timeline(model, { mark: { from: model.from - span, to: model.from + span / 2 } });
  const h = Math.round(trackW / 2), q3 = Math.round(trackW * 0.75);
  assert.deepEqual([arg(markOf(before), "left"), arg(markOf(before), "w")], [0, h]);
  assert.deepEqual(markEdges(before).map((n) => arg(n, "left")), [h - 1]);
  const after = timeline(model, { mark: { from: model.from + span * 0.75, to: model.to + span } });
  assert.deepEqual([arg(markOf(after), "left"), arg(markOf(after), "w")], [q3, trackW - q3]);
  assert.deepEqual(markEdges(after).map((n) => arg(n, "left")), [q3]);
  for (const mark of [{ from: model.from - 2 * span, to: model.from - span }, { from: model.to + 1, to: model.to + span }, null]) {
    const tree = timeline(model, { mark });
    assert.equal(markOf(tree), null, JSON.stringify(mark));
    assert.deepEqual(fx.shape(tree), fx.shape(timeline(model)), "drawn as without a mark");
  }
});

test("the band sits under the pointer's line and a drag's band, and a collapsed timeline draws none", () => {
  const model = plainModel();
  const span = model.to - model.from;
  const mark = { from: model.from + span / 4, to: model.from + span / 2 };
  const { pointer } = pointerOpts({ col: 40, drag: { start: 100, end: 40, moved: true } });
  const kids = overlayOf(timeline(model, { mark, pointer })).kids.map(kit.nodeOf);
  assert.equal(arg(kids[0], "bg"), `${fx.SENTINELS.foreground}0f`, "the mark first");
  assert.equal(arg(kids.at(-1), "bg"), fx.SENTINELS.muted, "the pointer's line last");
  const collapsed = timeline(null, { collapsed: true, summary: "All clear", mark });
  assert.equal(kit.all(collapsed).some((n) => arg(n, "bg") === `${fx.SENTINELS.foreground}0f`), false);
});

test("a stretch covering all that is shown draws no band; a stretch under 3 px is a 3 px band centred on it", () => {
  const model = plainModel();
  const { trackW } = geometry(model);
  const span = model.to - model.from;
  for (const mark of [{ from: model.from - span, to: model.to + span }, { from: model.from, to: model.to }, { from: model.from - 1, to: model.to }]) {
    assert.equal(markOf(timeline(model, { mark })), null, JSON.stringify(mark));
  }
  const mid = model.from + span / 2;
  const thin = timeline(model, { mark: { from: mid, to: mid + span / (trackW * 4) } });
  const band = markOf(thin);
  const centre = (Math.round(trackW / 2) + Math.round(trackW / 2 + 0.25)) / 2;
  assert.ok(Math.abs(arg(band, "w") - 3) < 1e-9);
  assert.equal(arg(band, "left"), Math.round(centre - 1.5), "centred, on a whole px");
  const edges = markEdges(thin).map((n) => arg(n, "left"));
  assert.equal(edges.length, 2);
  assert.ok(edges[1] - edges[0] >= 2, "the two edge lines stay apart");
  // At the track's edge it stays inside the track.
  const atEnd = markOf(timeline(model, { mark: { from: model.to - 1, to: model.to } }));
  assert.ok(arg(atEnd, "left") + arg(atEnd, "w") <= trackW + 1e-9 && arg(atEnd, "w") >= 3 - 1e-9);
});

// A folded or open space with a long name, at 240 px.
const LONG = "customer-onboarding-platform";
const longSpace = (collapsed) => {
  const model = plainModel();
  const track = { key: "space:sp1", tab: LONG, track: true, bars: [{ x0: 0, x1: 1, status: "working", ms: 1 }], lanes: [], moreLanes: 0, clashes: [], handoffs: [], messages: [] };
  const groups = model.groups.map((g, i) => (i === 0 ? { ...g, name: LONG, ...(collapsed ? { collapsed: true, rows: [], track } : {}) } : g));
  // The names measured: the space's heading under its long name.
  const heads = model.heads.map((h) => (h.track && h.space === "sp1" ? { ...h, tab: LONG } : h));
  return { model: { ...model, groups, heads }, tree: timeline({ ...model, groups, heads }, { width: 240, onSpace() {} }) };
};

test("a folded space's long name is ellipsised at the name column; its marks stay whole", () => {
  const { model, tree } = longSpace(true);
  const [head, , marks] = kidsOf(kit.byId(tree, "group:sp1"));
  assert.equal(arg(head, "w"), 20 + columnsFor(model.heads, 240, false).labelW);
  assert.equal(columnsFor(model.heads, 240, false).labelW, 96 + 8, "the long name takes the name column up to its cap, which grows by the rows' indent");
  const name = kit.all(head).find((n) => n.kids.includes(LONG));
  assert.ok(name.calls.some(([k]) => k === "text_ellipsis") && name.calls.some(([k]) => k === "min_w"), "ellipsised");
  assert.ok(marks.calls.some(([k]) => k === "flex_none"), "the marks are never squeezed");
  assert.deepEqual(kit.texts(marks), ["1", "1"]);
});

test("an open space with a long name lets the name use the row up to its marks", () => {
  const { tree } = longSpace(false);
  const [head, marks] = kidsOf(kit.byId(tree, "group:sp1"));
  assert.ok(head.calls.some(([k]) => k === "flex_1") && head.calls.some(([k]) => k === "min_w"));
  assert.ok(kit.all(head).find((n) => n.kids.includes(LONG)).calls.some(([k]) => k === "text_ellipsis"));
  assert.deepEqual(kit.texts(marks), ["1", "1"]);
});

test("a band that would cover more than 80% of what is shown is not drawn; at 80% or less it is, clipped", () => {
  const model = plainModel();
  const { trackW } = geometry(model);
  const span = model.to - model.from;
  // From before the view's start to 40 s before now, on a 1 h view.
  assert.equal(markOf(timeline(model, { mark: { from: model.from - span, to: model.to - 40000 } })), null);
  // Twenty minutes later the same stretch covers about two thirds: from the view's start, its right edge alone.
  const later = { ...model, from: model.from + 20 * 60000, to: model.to + 20 * 60000 };
  const tree = timeline(later, { mark: { from: model.from - span, to: model.to - 40000 } });
  const band = markOf(tree);
  assert.equal(arg(band, "left"), 0);
  const w = Math.round(trackW * ((model.to - 40000 - later.from) / span));
  assert.equal(arg(band, "w"), w, "on whole px");
  assert.deepEqual(markEdges(tree).map((n) => arg(n, "left")), [w - 1], "the right edge line only");
  // Exactly 80%: drawn; a hair more: not.
  assert.ok(markOf(timeline(model, { mark: { from: model.from - span, to: model.from + span * 0.8 } })));
  assert.equal(markOf(timeline(model, { mark: { from: model.from - span, to: model.from + span * 0.8 + 1000 } })), null);
  // Inside the view: as before.
  const inside = markOf(timeline(model, { mark: { from: model.from + span / 4, to: model.from + span / 2 } }));
  assert.deepEqual([arg(inside, "left"), arg(inside, "w")], [Math.round(trackW / 4), Math.round(trackW / 2) - Math.round(trackW / 4)]);
});

// A row per agent whose status changes every few minutes for a day, in a 24 h window.
function busyDay({ least = 2, spread = 6 } = {}) {
  const now = Date.parse("2026-06-10T12:00:00.000Z");
  const from = now - 24 * 3600000;
  const items = Array.from({ length: 12 }, (_, i) => ({ key: `k${i}`, space: "sp1", spaceName: "atlas", tab: `agent-${i}`, status: "working", sub: false, parent: null }));
  const statuses = ["working", "blocked", "done", "idle"];
  const lines = [{ v: 1, t: "start", ts: from }];
  let seed = 3;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const at = items.map(() => from);
  const was = items.map(() => null);
  for (let ts = from; ts < now; ts += 60000) {
    items.forEach((it, i) => {
      if (ts < at[i]) return;
      const to = statuses[Math.floor(rnd() * 4)];
      if (to === was[i]) return;
      lines.push({ v: 1, t: "st", ts, k: it.key, space: "atlas", tab: it.tab, app: null, sub: false, from: was[i], to });
      was[i] = to;
      at[i] = ts + (least + rnd() * spread) * 60000;
    });
  }
  const props = { window: "24h", groupBy: "space" };
  const { trackW } = columnsFor(items.map((it) => ({ tab: rowName(it, props.groupBy), sub: it.sub })), 360, false);
  return { lines, items, props, now, trackW };
}

test("a view over the drawing limit is drawn in wider steps, the same for every row, the smallest that fits", () => {
  const { lines, items, props, now, trackW } = busyDay();
  const fine = layoutTimeline(lines, items, props, now, { columns: trackW, limit: Infinity });
  assert.equal(fine.step, 1);
  const limit = Math.floor(drawUnits(fine) / 2);
  const model = layoutTimeline(lines, items, props, now, { columns: trackW, limit });
  assert.ok(model.step > 1, `step ${model.step}`);
  assert.ok(drawUnits(model) <= limit, `${drawUnits(model)} units`);
  // One column width for every row: no drawn bar narrower than the step, at most one per column.
  const cols = Math.floor(Math.floor(trackW) / model.step);
  for (const row of model.groups[0].rows) {
    assert.ok(row.drawn.length <= cols);
    // The column at now is one px of its own; the part of its group before it may be narrower.
    const nowAt = (Math.floor(trackW) - 1) / Math.floor(trackW);
    for (const b of row.drawn) assert.ok(b.x1 - b.x0 >= model.step / trackW - 1e-9 || b.x1 === 1 || Math.abs(b.x1 - nowAt) < 1e-9, `${row.key} ${b.x0}`);
  }
  // The smallest that fits: one px finer goes over the limit.
  const finer = layoutTimeline(lines, items, props, now, { columns: trackW, limit, step: model.step - 1 });
  assert.equal(finer.step, model.step - 1);
  assert.ok(drawUnits(finer) > limit, `${drawUnits(finer)} units one px finer`);
  // The bars kept for hovers are the 1 px ones, as without the limit.
  assert.deepEqual(model.groups[0].rows.map((r) => r.bars), fine.groups[0].rows.map((r) => r.bars));
  // What is drawn is the wider bars; the hover under the pointer is the 1 px bar's, unchanged.
  const pointerAt = (col) => ({ col, drag: null, move() {}, down() {}, dragTo() {}, up() {} });
  for (const col of [10, 77, 150]) {
    const tip = (m) => {
      const tree = timeline(m, { t: T, windowName: "24h", pointer: pointerAt(col) });
      const box = kit.all(kit.byId(tree, "row:k3")).find((n) => /^bar:k3:\d+$/.test(kit.idOf(n) ?? ""));
      return box && tipOf(box);
    };
    assert.equal(tip(model), tip(fine));
  }
  const tree = timeline(model, { t: T, windowName: "24h" });
  assert.equal(barsOf(tree, "k3", T).length, model.groups[0].rows[3].drawn.filter((b) => b.x1 > b.x0).length);
});

test("a busy day under the default limit draws within it", () => {
  const { lines, items, props, now, trackW } = busyDay();
  const model = layoutTimeline(lines, items, props, now, { columns: trackW });
  assert.ok(drawUnits(model) <= RECT_LIMIT);
});

// A provider's activity over the day for `items`: per agent `lanes` lanes of `spans` short spans,
// and `events` clashes, handoffs and messages each across the team.
function provider(items, now, { lanes: laneCount = 6, spans = 100, events = 1500 } = {}) {
  const from = now - 24 * 3600000;
  const areas = ["api", "billing", "docs", "web-app", "queue", "auth"];
  let seed = 11;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const at = () => from + Math.floor(rnd() * 24 * 3600000);
  const every = (24 * 3600000) / spans;
  const lanes = new Map(items.map((it) => [it.key, Array.from({ length: laneCount }, (_, l) => ({
    sub: l ? `s${l}` : null,
    spans: Array.from({ length: spans }, (_, i) => {
      const a = from + i * every + Math.floor(rnd() * every * 0.3);
      return { from: a, to: a + Math.floor(every * (0.2 + rnd() * 0.4)), area: areas[(i + l) % 6] };
    }),
  }))]));
  const pair = () => {
    const a = Math.floor(rnd() * items.length);
    return [items[a].key, items[(a + 1 + Math.floor(rnd() * (items.length - 1))) % items.length].key];
  };
  const clashList = Array.from({ length: events }, () => {
    const a = at();
    return { agents: pair(), area: areas[Math.floor(rnd() * 6)], from: a, to: a + Math.floor(rnd() * 10 * 60000) };
  });
  const handoffList = Array.from({ length: events }, () => {
    const [f, t] = pair();
    return { ts: at(), from: f, to: t, area: "api", fromSub: null, toSub: null };
  }).sort((a, b) => a.ts - b.ts);
  const msgList = Array.from({ length: events }, () => {
    const [f, t] = pair();
    return { ts: at(), from: f, to: t, type: "request", fromSub: null, toSub: null };
  }).sort((a, b) => a.ts - b.ts);
  return { lanes, clashList, handoffList, msgList, areas };
}

// A row's bar units and activity units as the model counts them.
const shares = (model) => {
  const rows = model.groups.flatMap((g) => g.rows);
  const act = rows.reduce((n, r) => n + r.lanes.reduce((m, l) => m + l.spans.length, 0) + r.clashes.length + r.handoffs.length + r.messages.length + (r.moreLanes ? 1 : 0), 0);
  return { activity: act, bars: drawUnits(model) - act };
};

test("the activity has its own share of the drawing limit: bars widen only for their own sake", () => {
  // Twelve agents changing every 5 to 15 minutes round the clock.
  const { lines, items, props, now, trackW } = busyDay({ least: 5, spread: 10 });
  const alone = layoutTimeline(lines, items, props, now, { columns: trackW });
  assert.equal(alone.step, 1, "the bars alone fit at 1 px");
  for (const [what, load, wider] of [["very light", { lanes: 1, spans: 10, events: 20 }, false], ["light", { lanes: 2, spans: 30, events: 300 }, true], ["moderate", { lanes: 6, spans: 100, events: 1500 }, true], ["heavy", { lanes: 6, spans: 400, events: 6000 }, true]]) {
    const tracks = provider(items, now, load);
    const model = layoutTimeline(lines, items, props, now, { columns: trackW, tracks });
    assert.equal(model.step, alone.step, `${what}: the bars keep their step`);
    assert.deepEqual(model.groups[0].rows.map((r) => r.drawn ?? r.bars), alone.groups[0].rows.map((r) => r.bars), `${what}: the same bars`);
    if (wider) assert.ok(model.activityStep > 1, `${what}: the activity in wider steps`);
    else assert.equal(model.activityStep, 1, `${what}: the activity at 1 px`);
    assert.ok(drawUnits(model) <= RECT_LIMIT, `${what}: ${drawUnits(model)} units`);
    // What is built is what the model holds, and never more than was counted.
    const tree = timeline(model, { t: T, windowName: "24h" });
    const built = model.groups[0].rows.reduce((n, r) => n + unitsOf(tree, r.key), 0);
    assert.equal(built, boxesOf(model), what);
    assert.ok(built <= drawUnits(model), what);
  }
});

test("a heavy provider beside bars that are over their own share: each at its own step, each within its share", () => {
  const { lines, items, props, now, trackW } = busyDay();
  const limit = Math.floor(drawUnits(layoutTimeline(lines, items, props, now, { columns: trackW })) * 0.9);
  const alone = layoutTimeline(lines, items, props, now, { columns: trackW, limit });
  assert.ok(alone.step > 1);
  const model = layoutTimeline(lines, items, props, now, { columns: trackW, limit, tracks: provider(items, now) });
  assert.ok(model.step >= alone.step, "the bars no finer than alone with the activity's share taken");
  assert.ok(model.activityStep > 1);
  const { bars, activity } = shares(model);
  assert.ok(bars <= Math.round(limit * BAR_SHARE), `${bars} bar units`);
  assert.ok(activity <= limit - Math.round(limit * BAR_SHARE), `${activity} activity units`);
  // Clashes less than a column apart are one strip, which says how many it holds, and its time is
  // the time they cover together.
  const cols = Math.floor(Math.floor(trackW) / model.activityStep);
  for (const row of model.groups[0].rows) {
    for (let i = 1; i < row.clashes.length; i++) assert.ok(row.clashes[i].x0 - row.clashes[i - 1].x1 >= 1 / cols - 1e-9);
    for (const c of row.clashes) assert.ok(c.ms <= (c.x1 - c.x0) * (model.to - model.from) + 1, "no more than the time it spans");
  }
  const row = model.groups[0].rows.find((r) => r.clashes.some((c) => c.count > 1));
  const i = row.clashes.findIndex((c) => c.count > 1);
  const tree = timeline(model, { t: T, windowName: "24h" });
  assert.match(tipOf(kit.byId(tree, `clash:${row.key}:${i}`)), /^\d+ clashes · /);
});

test("finding the steps lays no row out again, and reads each of the provider's lists once", () => {
  const { lines, items, props, now, trackW } = busyDay();
  const tracks = provider(items, now, { lanes: 6, spans: 400, events: 6000 });
  let reads = 0;
  const counted = (list) => {
    const out = [...list], first = out[0];
    Object.defineProperty(out, 0, { get: () => (reads++, first) });
    out.filter = () => assert.fail("filtered whole");
    return out;
  };
  const model = layoutTimeline(lines, items, props, now, {
    columns: trackW, limit: 900,
    tracks: { ...tracks, clashList: counted(tracks.clashList), handoffList: counted(tracks.handoffList), msgList: counted(tracks.msgList) },
  });
  assert.ok(model.step > 1 && model.activityStep > 1);
  assert.equal(reads, 3, "each list read once");
  assert.equal(model.layouts, 12, "each row laid out from its segments once, whatever steps were tried");
});

test("a heavy provider's tracks, laid out in slices, count no more than a slice and one piece of work in any of them", () => {
  for (const busy of [{}, { least: 5, spread: 10 }]) {
    const { lines, items, props, now, trackW } = busyDay(busy);
    const tracks = provider(items, now, { lanes: 6, spans: 400, events: 6000 });
    const steps = layoutTimelineSteps(lines, items, props, now, { columns: trackW, tracks });
    meter.most = 0;
    let slices = 0, r;
    do {
      meter.spent = 0;
      r = advance(steps, SLICE);
      slices++;
    } while (!r.done);
    assert.ok(slices >= 3, `${slices} slices`);
    assert.ok(meter.most <= SLICE_MOST, `${meter.most} units in one slice`);
    assert.deepEqual(r.value, layoutTimeline(lines, items, props, now, { columns: trackW, tracks }), "the same model as at once");
    assert.ok(r.value.activityStep > 1 && r.value.layouts === 12);
  }
});

test("at any width and step, bar edges are whole px, each bar starting where the one before ends", () => {
  const { lines, items, props, now } = busyDay();
  // The rows sit under a space's row (a heading measured with them), as the View measures them.
  const heads = [{ tab: "", sub: false, track: true }, ...items.map((it) => ({ tab: rowName(it, props.groupBy), sub: it.sub }))];
  // A width whose track is 294 px: at a step of 8 (36 columns) a meet falls on 171.5 px.
  let half = 300;
  while (columnsFor(heads, half, false).trackW !== 294) half++;
  let halves = 0;
  for (const width of [half, 333, 360, 401, 517]) {
    const { trackW } = columnsFor(heads, width, false);
    for (const step of [1, 3, 8, 13]) {
      const model = layoutTimeline(lines, items, props, now, { columns: trackW, step });
      const tree = timeline(model, { t: T, width, windowName: "24h" });
      for (const row of model.groups[0].rows) {
        const cols = Math.floor(trackW / step);
        halves += (row.drawn ?? row.bars).filter((b) => Math.abs((b.x0 * trackW) % 1 - 0.5) < 1e-9).length;
        const bars = barsOf(tree, row.key, T);
        assert.ok(bars.every((b) => Number.isInteger(b.x0) && Number.isInteger(b.x1) && b.x1 > b.x0), `${width}/${step}`);
        // The span reaching now may be drawn 3 px wide, over the bars before it; every other meet is exact.
        const end = bars.find((b) => b.x1 === trackW);
        const widened = ["blocked", "done"].includes(end.status) && end.x1 - end.x0 === 3 && bars.some((b) => b !== end && b.x1 > end.x0);
        const chain = widened ? bars.filter((b) => b !== end) : bars;
        for (let i = 1; i < chain.length; i++) assert.equal(chain[i].x0, chain[i - 1].x1, `${width}/${step} ${row.key}: no gap, no overlap`);
        assert.deepEqual([bars[0].x0, widened ? chain.at(-1).x1 > end.x0 : end === bars.at(-1)], [0, true]);
        assert.equal(end.x1, trackW);
        assert.ok(cols >= 1);
      }
    }
  }
  assert.ok(halves > 0, "some meets fall on a half px");
});

test("a label is a control like its blip: same click, press and hover, no focus stop of its own, drawn under the blips", () => {
  const r = fx.radarInput();
  const calls = [];
  const tree = drawRadar({
    ...r, t: fx.SENTINELS, open: (k, place) => calls.push(["open", k, place]), card: (k) => calls.push(["card", k]),
    press: (k, pos, button) => calls.push(["press", k, button]), focusOf: () => ({ handle: 1 }),
  });
  const label = kit.byId(tree, "label:a1"), blip = kit.byId(tree, "blip:a1");
  assert.equal(tipOf(label), tipOf(blip));
  for (const name of ["cursor_pointer"]) assert.ok(label.calls.some(([k]) => k === name), name);
  assert.equal(arg(label, "track_focus"), undefined);
  assert.equal(arg(label, "tab_index"), undefined);
  const cx = kit.fakeCx();
  kit.handlerOf(label, "on_mouse_down")({ position: { x: 1, y: 2 } }, cx);
  kit.handlerOf(label, "on_click")({}, cx);
  assert.equal(cx.stopped, 1);
  assert.deepEqual(calls, [["press", "a1", "left"], ["open", "a1", null]]);
  const right = label.calls.filter(([k, a]) => k === "on_mouse_down" && a[0] === "right");
  assert.equal(right.length, 1, "a right press opens the card, as on the blip");
  const kids = kit.nodeOf(tree).kids.map(kit.nodeOf);
  assert.ok(kids.findIndex((n) => kit.idOf(n) === "label:a1") < kids.findIndex((n) => kit.idOf(n) === "blip:a1"));
  const box = { left: arg(label, "left"), top: arg(label, "top"), w: arg(label, "w"), h: arg(label, "h") };
  assert.equal(box.w, textPx("api", 11), "the hit area is the text box");
});

test("a label is drawn before the centre and has the blip's hover but no accessibility label", () => {
  const r = fx.radarInput();
  const tree = drawRadar({ ...r, t: fx.SENTINELS, open() {}, card() {} });
  const ids = kit.nodeOf(tree).kids.map((k) => kit.idOf(kit.nodeOf(k)));
  assert.ok(ids.indexOf("label:a1") < ids.indexOf("radar-centre"));
  assert.ok(!kit.byId(tree, "label:a1").calls.some(([k]) => k === "accessibility_label"));
  assert.ok(kit.byId(tree, "blip:a1").calls.some(([k]) => k === "accessibility_label"));
});

// What a `hover` or `focus` style sets: the calls its declare makes on a detached element.
const styleOf = (n, name) => {
  const declare = kit.handlerOf(kit.nodeOf(n), name);
  if (!declare) return null;
  const el = kit.div();
  declare(el);
  return kit.nodeOf(el).calls;
};

test("blips and labels show a rounded hover background; the pointer cursor stays", () => {
  const S = fx.SENTINELS;
  const tree = drawRadar({ ...fx.radarInput(), t: S, open() {}, card() {} });
  for (const id of ["blip:a1", "blip:a2", "blip:b1", "label:a1"]) {
    const n = kit.byId(tree, id);
    assert.deepEqual(styleOf(n, "hover"), [["bg", [S.hover]]], id);
    assert.ok(arg(n, "rounded") > 0, `${id}: rounded`);
    assert.ok(n.calls.some(([k]) => k === "cursor_pointer"), `${id}: pointer`);
  }
});

test("a live row's hover is a full-row background; a closed row has none", () => {
  const S = fx.SENTINELS;
  const tree = timeline(withBars([[0, 1, "working"]]));
  assert.deepEqual(styleOf(kit.byId(tree, "row:b1"), "hover"), [["bg", [S.hover]]]);
  assert.equal(styleOf(kit.byId(timeline(withBars([[0, 1, "working"]], { closed: true, tip: "closed" })), "row:a1"), "hover"), null);
});

// A control's ring: a clear 2 px border at rest; focus turns it accent and changes nothing else.
const assertRing = (n, S, what) => {
  assert.deepEqual([arg(n, "border"), arg(n, "border_color")], [2, `${S.accent}00`], `${what}: clear at rest`);
  assert.deepEqual(styleOf(n, "focus"), [["border_color", [S.accent]]], `${what}: only the colour on focus`);
};
// An absolutely placed box inside its border: where what it holds lies.
const innerBox = (n) => {
  const b = arg(n, "border") ?? 0;
  return [arg(n, "left") + b, arg(n, "top") + b, arg(n, "w") - 2 * b, arg(n, "h") - 2 * b];
};
const sum = (...xs) => xs.reduce((a, x) => a + (x ?? 0), 0);

test("the centre's word is 11 px where it fits the core with 3 px clear each side at its middle, else 9 px, else left out", () => {
  const word = (c, text) => kit.all(c).find((n) => n.kids.length === 1 && n.kids[0] === text);
  const sizeOf = (b, d, size, text) => arg(word(centreOf(b, d, { size }), text), "text_size") ?? 0;
  const expected = { 240: [0, 0, 9], 280: [0, 0, 11], 320: [9, 9, 11], 360: [11, 11, 11], 480: [11, 11, 11] };
  // The word and the count are set one line high, so where the word sits is known.
  assert.equal(arg(word(centreOf(1, 0, { size: 480 }), "blocked"), "line_height"), 1);
  assert.equal(arg(word(centreOf(1, 0, { size: 480 }), "1"), "line_height"), 1);
  for (const [size, [clear, blocked, done]] of Object.entries(expected)) {
    assert.deepEqual([sizeOf(0, 0, +size, "All clear"), sizeOf(1, 0, +size, "blocked"), sizeOf(0, 1, +size, "done")], [clear, blocked, done], `${size} px`);
  }
});

test("a focus ring moves and resizes nothing on the radar: blips, the centre and slice names keep their boxes", () => {
  const S = fx.SENTINELS;
  const focus = { handle: 1 };
  const base = { ...fx.radarInput(), t: S, open() {}, card() {}, onSpace() {} };
  const plain = drawRadar({ ...base, opens: { tip: "open", open() {}, focus: null } });
  const ringed = drawRadar({ ...base, focusOf: () => focus, spaceFocusOf: () => focus, opens: { tip: "open", open() {}, focus } });
  for (const id of ["blip:a1", "blip:a2", "blip:b1", "radar-centre", "rim:sp1"]) {
    assertRing(kit.byId(ringed, id), S, id);
    assert.deepEqual(innerBox(kit.byId(ringed, id)), innerBox(kit.byId(plain, id)), `${id}: the same box inside the ring`);
    assert.equal(arg(kit.byId(plain, id), "border"), undefined, `${id}: no focus stop, no ring`);
  }
  assert.deepEqual(innerBox(kit.byId(plain, "rim:sp1")), [200, 10, 40, 12], "the slice name keeps the box it was given");
  assert.equal(arg(kit.byId(ringed, "label:a1"), "border"), undefined, "a label has no focus stop");
});

test("a focus ring moves and resizes nothing on the timeline: rows, headings, the title and the way back keep their geometry", () => {
  const S = fx.SENTINELS;
  const focus = { handle: 1 };
  const draw = (model, f) => timeline(model, { t: T, focusOf: () => f, toggleFocus: f, groupFocusOf: () => f, onSpace() {}, zoom: { focus: f, onZoomOut() {} } });
  for (const [what, model] of [["plain", plainModel()], ["with lanes", activeModel()]]) {
    const plain = draw(model, null), ringed = draw(model, focus);
    for (const key of ["a1", "b1"]) {
      const [p, r] = [plain, ringed].map((tree) => kit.nodeOf(kit.byId(tree, `row:${key}`)));
      assertRing(r, S, `${what} row ${key}`);
      assert.equal(arg(r, "h"), arg(p, "h"), "the same height");
      assert.equal(sum(arg(r, "px"), arg(r, "border")), arg(p, "px"), "the same inset");
      const [pk, rk] = [p, r].map((n) => n.kids.map(kit.nodeOf));
      for (let i = 0; i < 3; i++) {
        assert.equal(sum(arg(rk[i], "mt"), r.calls.some(([k]) => k === "items_start") ? arg(r, "border") : 0), sum(arg(pk[i], "mt")), `${what} ${key}: child ${i} in place`);
      }
      assert.deepEqual(barsOf(ringed, key, T), barsOf(plain, key, T), "the same bars");
    }
    const [hp, hr] = [plain, ringed].map((tree) => kit.nodeOf(kit.byId(tree, "group:sp1")));
    assertRing(hr, S, "space row");
    assert.equal(sum(arg(hr, "px"), arg(hr, "border")), arg(hp, "px"), "the same inset");
    assert.deepEqual([arg(hr, "h"), arg(hp, "h")], [30, 30], "the same height");
    const [tp, tr] = [plain, ringed].map((tree) => kit.nodeOf(kit.byId(tree, "timeline-toggle")));
    assertRing(tr, S, "title");
    assert.equal(sum(arg(tr, "m"), arg(tr, "border")), sum(arg(tp, "m")), "the title in a margin as deep");
    const [zp, zr] = [plain, ringed].map((tree) => kit.nodeOf(kit.byId(tree, "zoom-out")));
    assertRing(zr, S, "way back");
    assert.deepEqual([sum(arg(zr, "px"), arg(zr, "border")), arg(zr, "h")], [arg(zp, "px"), arg(zp, "h")]);
  }
  // A closed row is no control: no ring, and the plain geometry.
  const closed = kit.nodeOf(kit.byId(draw(withBars([[0, 1, "working"]], { closed: true, tip: "closed" }), focus), "row:a1"));
  assert.deepEqual([arg(closed, "border"), arg(closed, "px")], [undefined, 8]);
});

test("a button keeps a clear 2 px border at rest that turns accent while focused, so it never changes size", async () => {
  const S = fx.SENTINELS;
  const { drawCard } = await import("../mods/herdradar/card.js");
  const tree = drawCard({
    item: { key: "k", space: "s1", spaceName: "web", tab: "login", app: null, status: "done", sub: false, parent: null },
    since: null, changes: [], now: Date.now(), t: S, focus: { go: {}, close: {} }, onGo() {}, onClose() {},
  });
  for (const id of ["card:go", "card:close"]) {
    const n = kit.byId(tree, id);
    assertRing(n, S, id);
  }
  // The padding gives the border its room: the go button is as large as before.
  const go = kit.byId(tree, "card:go");
  assert.deepEqual([arg(go, "px"), arg(go, "py")], [6, 1]);
  assert.equal(arg(kit.byId(tree, "card:close"), "p"), 0);
});

test("no two labels on the time axis read the same at 320 and 360 px, on 24h, 72h and 7d", () => {
  const base = new Date(2026, 5, 9, 0, 0).getTime();
  for (const width of [320, 360]) {
    for (const window of ["24h", "72h", "7d"]) {
      for (let h = 0; h < 48; h += 1) {
        const now = base + h * 3600000 + (h % 4) * 15 * 60000;
        const model = layoutTimeline([], [], { window, groupBy: "space" }, now);
        const labels = kit.texts(kit.byId(timeline(model, { width }), "timeline-axis"));
        assert.ok(labels.length >= 2, `${window} ${width}: ${labels.join(" ")}`);
        assert.equal(new Set(labels).size, labels.length, `${window} at ${width} px, +${h}h: ${labels.join(" ")}`);
      }
    }
  }
});

test("a folded space's track draws in the current look only the bars marked current, the last at least 3 px; earlier blocked time is past", () => {
  const model = structuredClone(plainModel());
  const bars = [
    { x0: 0, x1: 0.5, status: "working", current: false, ms: 1 },
    { x0: 0.5, x1: 0.95, status: "blocked", current: false, ms: 1 },
    { x0: 0.95, x1: 0.999, status: "idle", current: false, ms: 1 },
    { x0: 0.999, x1: 1, status: "blocked", current: true, ms: 1 },
  ];
  model.groups[0] = { ...model.groups[0], rows: [], collapsed: true, track: { key: "space:sp1", tab: "atlas", track: true, bars, lanes: [], moreLanes: 0, clashes: [], handoffs: [], messages: [] } };
  const tree = timeline(model, { onSpace() {} });
  const heading = kit.byId(tree, "group:sp1");
  const full = kit.all(heading).filter((n) => arg(n, "bg") === fx.SENTINELS.blocked && arg(n, "h") === 10);
  assert.equal(full.length, 1, "one box in the full blocked colour");
  assert.equal(arg(full[0], "w"), 3);
  const [, track] = kidsOf(heading);
  assert.equal(arg(full[0], "left") + arg(full[0], "w"), arg(track, "w"), "at the end");
  assert.equal(arg(track, "w"), geometry(model).trackW);
});

test("a space known only from closed agents is drawn as a space's row: its name where a space's name is, muted, no number, its chevron, no control", () => {
  const model = structuredClone(plainModel());
  const closedRow = { ...structuredClone(model.groups[0].rows[0]), key: "c9", tab: "old-1", closed: true, tip: "closed" };
  model.groups.push({ space: "closed:ops", name: "ops", rows: [closedRow], closedOnly: true });
  const folds = [];
  const tree = timeline(model, { onSpace() {}, onGroup: (space) => folds.push(space) });
  const heading = kit.nodeOf(kit.byId(tree, "group:closed:ops"));
  const space = kit.nodeOf(kit.byId(tree, "group:sp1"));
  assert.equal(arg(heading, "h"), 30);
  assert.equal(arg(heading, "px"), 8);
  assert.equal(kit.handlerOf(heading, "on_click"), null, "no control");
  assert.equal(heading.calls.some(([k]) => k === "track_focus"), false);
  // The same boxes before the name as a space's row: the chevron's lane and the chip's room.
  const [head] = kidsOf(heading);
  const [lane, chip, name] = kidsOf(head);
  const [spaceHead] = kidsOf(space);
  const [spaceLane, spaceChip] = kidsOf(spaceHead);
  assert.equal(arg(lane, "w"), arg(spaceLane, "w"));
  assert.deepEqual([arg(chip, "w"), arg(chip, "mr")], [arg(spaceChip, "w"), arg(spaceChip, "mr")]);
  assert.deepEqual(kit.texts(chip), [], "no number");
  assert.deepEqual(kit.texts(name), ["ops"]);
  assert.equal(arg(name, "text_color"), fx.SENTINELS.muted);
  assert.equal(kit.idOf(lane), "fold:closed:ops");
  kit.handlerOf(lane, "on_click")({}, kit.fakeCx());
  assert.deepEqual(folds, ["closed:ops"]);
  // Folded: no rows, the chevron to open it again; no chevron with nothing to show.
  model.groups[model.groups.length - 1] = { space: "closed:ops", name: "ops", rows: [], collapsed: true, closedOnly: true };
  const shut = timeline(model, { onSpace() {}, onGroup() {} });
  assert.equal(kit.texts(kit.byId(shut, "fold:closed:ops"))[0], "▸");
  assert.equal(kit.byId(shut, "row:c9"), null);
  model.groups[model.groups.length - 1] = { space: "closed:ops", name: "ops", rows: [], closedOnly: true };
  assert.equal(kit.byId(timeline(model, { onSpace() {}, onGroup() {} }), "fold:closed:ops"), null);
});

// ---- a space's rows sit in from its own row ----
const indentItems = [
  { key: "a1", space: "sp1", spaceName: "atlas", tab: "api", app: null, status: "blocked", sub: false, parent: null },
  { key: "a2", space: "sp1", spaceName: "atlas", tab: "web", app: null, status: "idle", sub: false, parent: null },
  { key: "b1", space: "sp2", spaceName: "ops", tab: "docs", app: null, status: "working", sub: false, parent: null },
];
const indentModel = (groupBy, width) => layoutTimeline([], indentItems, { window: "1h", groupBy }, Date.parse("2026-06-10T09:00:00.000Z"), {
  collapsed: new Set(["sp2"]), columns: (heads) => columnsFor(heads, width, false).trackW,
});
// A row's left part: its width, and the width of the room before its lead lane.
const leftPart = (tree, id) => {
  const name = kidsOf(kit.byId(tree, id))[0];
  const first = kidsOf(name)[0];
  return { w: arg(name, "w"), indent: first && !first.kids.length && arg(first, "w") === 8 && kidsOf(name).length === 3 ? 8 : 0, track: arg(kidsOf(kit.byId(tree, id))[1], "w") };
};

test("under a space row, each agent row's lead lane and name sit 8 px in; its track starts where the space row's does, as wide", () => {
  for (const width of [240, 320, 360]) {
    const model = indentModel("space", width);
    const tree = timeline(model, { width });
    const a1 = leftPart(tree, "row:a1"), a2 = leftPart(tree, "row:a2");
    assert.equal(a1.indent, 8, `${width}`);
    assert.equal(a2.indent, 8, `${width}`);
    // The folded space's row: chevron, chip and name in the same width, then its track.
    const sp2 = kidsOf(kit.byId(tree, "group:sp2"));
    assert.equal(arg(sp2[0], "w"), a1.w, `${width}: the tracks start at one x`);
    assert.equal(arg(sp2[1], "w"), a1.track, `${width}: and are as wide`);
    const { trackW } = columnsFor(model.heads, width, false);
    assert.equal(a1.track, trackW);
  }
});

test("the name column's measured width counts the indent under a space row, and nothing without space rows", () => {
  const heads = [{ tab: "ops", sub: false, track: true, space: "sp1" }, { tab: "api", sub: false }];
  const flat = [{ tab: "api", sub: false }, { tab: "atlas-web-frontend", sub: false }];
  const grouped = [{ tab: "ab", sub: false, track: true, space: "sp1" }, ...flat];
  const plain = columnsFor(flat, 360, false), under = columnsFor(grouped, 360, false);
  assert.equal(under.labelW, plain.labelW + 8, "a long name keeps the room it had");
  assert.equal(under.trackW, plain.trackW - 8);
  assert.ok(columnsFor(heads, 360, false).labelW >= textPx("api", 13) + 8);
});

test("with groupBy none there is no space row and no indent", () => {
  const tree = timeline(indentModel("none", 360), { width: 360 });
  assert.equal(leftPart(tree, "row:a1").indent, 0);
  assert.equal(kit.byId(tree, "group:sp1"), null);
});

test("the focus edge stays at an indented row's far left", () => {
  const tree = timeline(indentModel("space", 360), { width: 360, focused: "a1" });
  const edge = kidsOf(kit.byId(tree, "row:a1")).find((n) => arg(n, "w") === 2 && n.calls.some(([k]) => k === "absolute"));
  assert.equal(arg(edge, "left"), 0);
});

test("a row drawn under its space shows its shortened name; the name column measures what is drawn", () => {
  const items = [
    { key: "a1", space: "sp1", spaceName: "atlas", tab: "atlas-a-rather-long-tab-name", app: null, status: "blocked", sub: false, parent: null },
  ];
  const now = Date.parse("2026-06-10T09:00:00.000Z");
  const model = layoutTimeline([], items, { window: "1h", groupBy: "space" }, now, { columns: (heads) => columnsFor(heads, 360, false).trackW });
  const tree = timeline(model, { width: 360 });
  assert.deepEqual(kit.texts(kidsOf(kit.byId(tree, "row:a1"))[0]), ["a-rather-long-tab-name"]);
  assert.equal(columnsFor(model.heads, 360, false).labelW, Math.min(96 + 8, textPx("a-rather-long-tab-name", 13) + 8));
});
