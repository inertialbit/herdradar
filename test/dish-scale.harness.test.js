// The status header's dish: above 132 px its dots, marks, arc and centre ring grow with it, by
// the square root of dish / 132; at 132 px they have their base sizes; the rim's lettered squares
// keep their 13 px, placed clear of the thicker arc.
import test from "node:test";
import assert from "node:assert/strict";
import { SENTINELS, agent, mount } from "./harness/view.js";
import { host } from "./harness/herdr.js";
import * as kit from "./harness/gpui-kit.js";
import { placeRimNumbers } from "../mods/herdradar/labels.js";

const { statusSize, dishRadius, STATUS_SIZES, RIM_SQUARE_PX } = await import("../mods/herdradar/draw-status.js");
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
  ];
  host.terminals = [];
}

const sized = (copy, width, height) => {
  kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width, height }, copy.cx);
  return copy.render();
};
const arg = (n, name) => n?.calls.find(([k]) => k === name)?.[1][0];
// The first round box in a layer, and its radius: half its side.
const roundIn = (n) => kit.all(n).filter((m) => m.calls.some(([k]) => k === "rounded_full"));
const radius = (n) => arg(roundIn(n)[0], "w") / 2;
const icons = (tree) => kit.all(kit.byId(tree, "status-dish")).filter((n) => n.kind === "svg");

// What the dish draws, read back from the built tree.
async function drawn(width, height, interrupt = false) {
  fixture();
  const copy = await mount({ view: "status" });
  if (interrupt) {
    copy.view.drawn = (items) => items.map((it) => ({ ...it, interrupt: true }));
    copy.view.pulseUntil = 0;
    copy.view.version++;
  }
  const tree = sized(copy, width, height);
  const dish = kit.byId(tree, "status-dish");
  const still = kit.all(dish).find((n) => arg(n, "border_color") === SENTINELS.blocked);
  return {
    tree,
    dish: arg(dish, "w"),
    dot: arg(kit.nodeOf(kit.nodeOf(kit.byId(tree, "mark:t2")).kids[0]), "w") / 2,
    idle: arg(kit.nodeOf(kit.nodeOf(kit.byId(tree, "mark:t4")).kids[0]), "w") / 2,
    disc: arg(kit.nodeOf(kit.nodeOf(kit.byId(tree, "mark:t1")).kids[0]), "w") / 2,
    icon: arg(icons(tree)[0], "size"),
    arc: kit.byId(tree, "status-here").stroke,
    rings: [...new Set(roundIn(kit.byId(tree, "status-rings")).map((n) => arg(n, "border")))].join(),
    ring: still ? arg(still, "border") : null,
    squares: kit.all(dish).filter((n) => String(kit.idOf(n)).startsWith("key:")).map((n) => arg(n, "w")),
  };
}

test("at the 132 px dish everything has its base size: 2 px dots, 10 px marks, a 2 px arc, 1 px rings, a 2 px still ring, 13 px squares", async () => {
  assert.equal(statusSize(178, 320), STATUS_SIZES.tall, "the tall size");
  for (const h of [176, 177.3, 178]) {
    const d = await drawn(320, h, true);
    assert.deepEqual([d.dish, d.dot, d.idle, d.icon, d.arc, d.rings, d.ring], [132, 2, 2, 10, 2, "1", 2], `${h}`);
    assert.deepEqual(d.squares, [13, 13, 13]);
    // The marks' backing discs: the icon and 1.5 px on each side, 13 px across.
    assert.equal(d.disc, 6.5);
  }
});

test("above 132 px, dots, marks, the arc and the still ring grow by the square root of dish / 132; the rings stay 1 px; the squares 13 px", async () => {
  for (const [w, h, dish] of [[320, 198, 152], [320, 300, 190], [320, 340, 230], [320, 600, 296]]) {
    const d = await drawn(w, h, true);
    const k = Math.sqrt(dish / 132);
    assert.equal(d.dish, dish);
    // A dot is round(4k) px across: radius 2, 2, 2.5, 2.5 and 3 px at 132, 152, 190, 230 and 296.
    assert.ok(d.dot === Math.round(4 * k) / 2 && d.idle === d.dot, `${dish}: dot ${d.dot}`);
    assert.equal(d.dot, { 152: 2, 190: 2.5, 230: 2.5, 296: 3 }[dish], `${dish}: dot`);
    // The disc: the icon and 1.5k px on each side, rounded to whole px.
    assert.equal(2 * d.disc, Math.round(Math.round(10 * k) + 3 * k), `${dish}: disc`);
    assert.equal(d.icon, Math.round(10 * k), `${dish}: mark`);
    assert.ok(Math.abs(d.arc - 2 * k) < 1e-9, `${dish}: arc ${d.arc}`);
    assert.ok(Math.abs(d.ring - 2 * k) < 1e-9, `${dish}: still ring ${d.ring}`);
    assert.equal(d.rings, "1");
    assert.deepEqual(d.squares, [13, 13, 13]);
  }
  // The largest: ×1.5, not ×2.24.
  const big = statusSize(600, 320);
  assert.ok(big.dot <= 3.01 && big.mark <= 7.5 && big.arc <= 3.01, JSON.stringify(big));
});

test("the dish's marks never shrink as it grows, at 240 to 500 px wide and 176 to 700 px high", () => {
  for (let w = 240; w <= 500; w += 10) {
    let last = null;
    for (let h = 176; h <= 700; h += 0.25) {
      const s = statusSize(h, w);
      if (s.name !== "tall") continue;
      if (last) {
        for (const k of ["dish", "dot", "mark", "arc"]) assert.ok(s[k] >= last[k] - 1e-12, `${w} x ${h}: ${k} ${s[k]} after ${last[k]}`);
      }
      last = s;
    }
  }
});

test("the small and short dishes are untouched", () => {
  assert.equal(statusSize(106, 320), STATUS_SIZES.short);
  assert.equal(statusSize(76, 320), STATUS_SIZES.small);
  assert.equal(statusSize(400, 240).dish > 132 && statusSize(400, 240).dot > 2, true, "a stacked dish grows too");
});

test("the rim's squares keep 3 px clear of the ring and the thicker arc, inside the dish, apart, at every tall dish", () => {
  const TAU = Math.PI * 2;
  const meet = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const dish of [132, 140, 152, 190, 230, 260, 296]) {
    const size = statusSize(dish + 46, 1000);
    assert.equal(size.dish, dish);
    const ring = RINGS.working.outer * dishRadius(size), c = dish / 2;
    const stroke = size.arc / 2;
    for (let count = 1; count <= 30; count++) {
      for (const turn of [0, 0.3, 0.77]) {
        const slices = Array.from({ length: count }, (_, i) => ({ space: `s${i}`, a0: turn + (i * TAU) / count, a1: turn + ((i + 1) * TAU) / count }));
        const letters = new Map(slices.map((s, i) => [s.space, String.fromCharCode(65 + (i % 26))]));
        const placed = placeRimNumbers(slices, letters, dish, ring, `s${count - 1}`, RIM_SQUARE_PX, size.arc);
        assert.ok(placed.some((p) => p.space === `s${count - 1}`), `${dish}, ${count}: the current one kept`);
        for (const p of placed) {
          const dx = Math.max(p.x - c, 0, c - (p.x + p.w)), dy = Math.max(p.y - c, 0, c - (p.y + p.h));
          assert.ok(Math.hypot(dx, dy) - ring - stroke >= 3 - 1e-9, `${dish}, ${count}: ${p.text}`);
          assert.ok(p.x >= 0 && p.y >= 0 && p.x + p.w <= dish && p.y + p.h <= dish, `${dish}, ${count}: inside`);
        }
        for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) assert.ok(!meet(placed[i], placed[j]), `${dish}, ${count}: apart`);
      }
    }
  }
});
