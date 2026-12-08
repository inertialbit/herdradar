// The status header's dish draws every round thing as a round box: the four ring lines, the core's
// pulse or still ring, the dots, the marks and the chrome discs under the icons, each as wide as it
// is tall, on whole pixels; the icons and the rim's squares sit on whole pixels too. The only paths
// are the slice lines and the current space's arc (a part of the rim), painted over the whole dish.
import test from "node:test";
import assert from "node:assert/strict";
import { SENTINELS, agent, mount } from "./harness/view.js";
import { host } from "./harness/herdr.js";
import * as kit from "./harness/gpui-kit.js";

const { statusSize, dishRadius } = await import("../mods/herdradar/draw-status.js");
const { RINGS } = await import("../mods/herdradar/radar.js");

function fixture() {
  host.reset();
  host.theme = { ...SENTINELS };
  host.spaces = [
    { id: "s1", name: "web", tabs: [], active: true },
    { id: "s2", name: "api", tabs: [] },
    { id: "s3", name: "docs", tabs: [] },
  ];
  host.agents = [
    agent("t1", "s1", "login", "blocked"), agent("t2", "s1", "lead", "working"),
    agent("t3", "s2", "deploy", "done"), agent("t4", "s2", "tests", "idle"), agent("t5", "s3", "lint", "working"),
    agent("t6", "s3", "build", "idle"),
  ];
  host.terminals = [];
  kit.viewport.width = 1600;
  kit.viewport.height = 1000;
}

const arg = (n, name) => n?.calls.find(([k]) => k === name)?.[1][0];
const has = (n, name) => n.calls.some(([k]) => k === name);
const box = (n) => {
  const side = arg(n, "size");
  return { x: arg(n, "left"), y: arg(n, "top"), w: side ?? arg(n, "w"), h: side ?? arg(n, "h") };
};
const whole = (v) => Number.isInteger(v);
// The tall dish's marks: one control per agent (`mark:<key>`), holding its dot or its disc.
const marksOf = (tree) => (kit.byId(tree, "status-marks") ? kit.nodeOf(kit.byId(tree, "status-marks")).kids.map(kit.nodeOf) : []);
const inner = (m) => kit.nodeOf(m.kids[0]);
// The dots, in the tall dish inside their controls, in the short and small ones in their layers.
const dotsOf = (tree) => {
  const marks = marksOf(tree);
  if (marks.length) return marks.map(inner).filter((n) => !kit.all(n).some((x) => x.kind === "svg"));
  return ["status-working", "status-idle"].flatMap((id) => kit.all(kit.byId(tree, id)).filter((n) => has(n, "rounded_full")));
};

// Every node the dish draws, checked: a round box or an icon is as wide as it is tall, and every
// placed node has whole-pixel left, top, width and height.
function check(tree, label) {
  const dish = kit.byId(tree, "status-dish");
  const D = arg(dish, "w");
  const nodes = kit.all(dish).filter((n) => n !== kit.nodeOf(dish));
  const round = nodes.filter((n) => has(n, "rounded_full"));
  for (const n of nodes) {
    if (!has(n, "left") && !has(n, "top")) continue;
    const b = box(n);
    for (const k of ["x", "y", "w", "h"]) assert.ok(whole(b[k]), `${label}: ${kit.idOf(n) ?? n.kind} ${k} ${b[k]}`);
    if (has(n, "rounded_full") || n.kind === "svg") assert.equal(b.w, b.h, `${label}: ${kit.idOf(n) ?? n.kind} is round`);
  }
  // Painted paths cover the whole dish and are only the slice lines and the arc.
  for (const n of nodes.filter((m) => m.kind === "paint_path")) {
    assert.ok(["status-slices", "status-here"].includes(kit.idOf(n)), `${label}: path ${kit.idOf(n)}`);
    assert.deepEqual([arg(n, "w"), arg(n, "h")], [D, D]);
  }
  return { D, round };
}

test("every header height from 176 to 726 px at 240, 320 and 640 px wide: rings, core, dots, marks, discs, icons and squares are round and on whole pixels", async () => {
  for (const width of [240, 320, 640]) {
    fixture();
    const copy = await mount({ view: "status" });
    for (let height = 176; height <= 726; height++) {
      kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width, height }, copy.cx);
      const tree = copy.render();
      const label = `${width} x ${height}`;
      const size = statusSize(height, width);
      const { D, round } = check(tree, label);
      assert.equal(D, size.dish, label);
      // The four rings, concentric: left = round(c − r), side = D − 2·left.
      const rings = kit.all(kit.byId(tree, "status-rings")).filter((n) => has(n, "rounded_full"));
      const R = dishRadius(size), c = D / 2;
      const want = [RINGS.working.outer, RINGS.done.outer, RINGS.blocked.outer, RINGS.core].map((r) => Math.round(c - r * R));
      assert.deepEqual(rings.map((n) => arg(n, "left")), want, label);
      assert.deepEqual(rings.map((n) => arg(n, "top")), want, label);
      assert.deepEqual(rings.map((n) => arg(n, "w")), want.map((l) => D - 2 * l), label);
      // One dot per working and idle agent, each round(4k) px (2 × the size's dot radius).
      const dots = dotsOf(tree);
      assert.equal(dots.length, 4, label);
      for (const d of dots) assert.equal(arg(d, "w"), Math.round(2 * size.dot), label);
      // In the tall size each agent's control: at least 16 px square, on whole pixels inside the
      // dish, its mark exactly centred in it (the control's side less the mark's is even).
      const marks = marksOf(tree);
      assert.equal(marks.length, size.numbers ? 6 : 0, label);
      for (const m of marks) {
        const b = box(m), v = arg(inner(m), "w");
        assert.ok(b.w === b.h && b.w >= 16, `${label}: ${kit.idOf(m)} ${b.w}`);
        assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= D && b.y + b.h <= D, `${label}: ${kit.idOf(m)} inside`);
        assert.equal((b.w - v) % 2, 0, `${label}: ${kit.idOf(m)} centred`);
        assert.equal(arg(inner(m), "w"), arg(inner(m), "h"));
      }
      assert.ok(round.length >= 4 + 4, label);
    }
  }
});

test("the short and small dishes: the marks are round boxes on whole pixels, 5 px at 52 px and 4 px at 40 px", async () => {
  for (const [height, dish, side] of [[76, 40, 4], [90, 40, 4], [92, 52, 5], [106, 52, 5], [175, 52, 5]]) {
    fixture();
    const copy = await mount({ view: "status" });
    kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width: 320, height }, copy.cx);
    const tree = copy.render();
    const { D } = check(tree, `${height}`);
    assert.equal(D, dish);
    for (const id of ["status-blocked", "status-done"]) {
      const marks = kit.all(kit.byId(tree, id)).filter((n) => has(n, "rounded_full"));
      assert.equal(marks.length, 1, `${height}: ${id}`);
      assert.equal(arg(marks[0], "w"), side, `${height}: ${id}`);
    }
    assert.equal(marksOf(tree).length, 0, `${height}: no control per mark`);
    for (const d of dotsOf(tree)) {
      assert.equal(arg(d, "w"), 3, `${height}: a 1.5 px dot is 3 px across`);
    }
  }
});

test("the centre's pulse and still ring are the core's box", async () => {
  for (const [w, h] of [[320, 178], [320, 377], [240, 406], [640, 406]]) {
    fixture();
    const copy = await mount({ view: "status" });
    copy.view.drawn = (items) => items.map((it) => ({ ...it, interrupt: true }));
    copy.view.pulseUntil = 0;
    copy.view.version++;
    kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width: w, height: h }, copy.cx);
    const tree = copy.render();
    check(tree, `${w} x ${h}`);
    const dish = kit.byId(tree, "status-dish");
    const still = kit.all(dish).find((n) => arg(n, "border_color") === SENTINELS.blocked);
    const core = kit.all(kit.byId(tree, "status-rings")).filter((n) => has(n, "rounded_full")).at(-1);
    assert.deepEqual(box(still), box(core), `${w} x ${h}`);
  }
});

test("one space: the current space's arc is the whole rim, a round box on the outer ring with the arc's width; with more, a path on the ring's line", async () => {
  for (const [w, h] of [[320, 178], [320, 377], [640, 406]]) {
    fixture();
    host.spaces = [host.spaces[0]];
    host.agents = host.agents.map((a) => ({ ...a, space: "s1", space_name: "web" }));
    const copy = await mount({ view: "status" });
    kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width: w, height: h }, copy.cx);
    const tree = copy.render();
    check(tree, `${w} x ${h}`);
    const here = kit.byId(tree, "status-here");
    const outer = kit.all(kit.byId(tree, "status-rings")).filter((n) => has(n, "rounded_full"))[0];
    assert.ok(here && has(here, "rounded_full"), `${w} x ${h}: a round box`);
    assert.deepEqual(box(here), box(outer));
    assert.equal(arg(here, "border"), statusSize(h, w).arc);
    assert.equal(arg(here, "border_color"), SENTINELS.foreground);
  }
  fixture();
  const copy = await mount({ view: "status" });
  kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width: 320, height: 377 }, copy.cx);
  const tree = copy.render();
  const here = kit.byId(tree, "status-here");
  assert.equal(here.kind, "paint_path");
  const D = statusSize(377, 320).dish, side = arg(kit.all(kit.byId(tree, "status-rings")).filter((n) => has(n, "rounded_full"))[0], "w");
  assert.equal(here.shape.find(([k]) => k === "arc_to")[1][0], side / 2 - 0.5, "on the outer ring's line");
  assert.equal(D, 267);
});
