import { test } from "node:test";
import assert from "node:assert/strict";
import { layoutRadar } from "../mods/herdradar/radar.js";
import {
  centreBox, placeLabels, placeRimNames, labelBox, iconBox, toPx, radiusPx, textPx,
  LABEL_FONT_PX, LABEL_LINE_PX, ICON_PX, RIM_FONT_PX, RIM_PAD_PX, RING_PX, thinTextPx, placeRimNumbers,
} from "../mods/herdradar/labels.js";
import { RINGS } from "../mods/herdradar/radar.js";
import { normalizeProps } from "../mods/herdradar/props.js";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");

// A small seeded PRNG (mulberry32): the same seed gives the same scenes on every run.
function prng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STATUSES = ["blocked", "done", "working", "idle"];
const LETTERS = "abcdefghijklmnopqrstuvwxyz-_ ";

function scene(rand) {
  const n = 1 + Math.floor(rand() * 24);
  const spaces = 1 + Math.floor(rand() * 5);
  const items = [], waits = new Map(), texts = new Map();
  for (let i = 0; i < n; i++) {
    const key = `t${i}`;
    const status = STATUSES[Math.floor(rand() * STATUSES.length)];
    items.push({ key, space: `s${Math.floor(rand() * spaces)}`, spaceName: "x", tab: key, app: null, status, sub: rand() < 0.2, parent: null });
    waits.set(key, rand() < 0.2 ? null : NOW - rand() * 60 * 60_000);
    const len = 1 + Math.floor(rand() * 24);
    let t = "";
    for (let j = 0; j < len; j++) t += LETTERS[Math.floor(rand() * LETTERS.length)];
    texts.set(key, t);
  }
  const groupBy = rand() < 0.25 ? "none" : "space";
  return { items, waits, texts, props: normalizeProps({ groupBy, showIdle: true }) };
}

// Strict overlap: boxes that only touch along an edge do not intersect.
const meet = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const inside = (b, size) => b.x >= 0 && b.y >= 0 && b.x + b.w <= size && b.y + b.h <= size;

function checkScene(blips, labels, size, tag, names = []) {
  const boxes = labels.map((l) => ({ key: l.key, ...labelBox(l, l.text) }));
  const icons0 = blips.map((b) => ({ key: b.key, ...iconBox(b, size) }));
  for (let i = 0; i < names.length; i++) {
    const n = names[i];
    assert.ok(inside(n, size), `${tag}: name ${n.text} leaves the radar`);
    for (const ic of icons0) assert.ok(!meet(n, ic), `${tag}: name ${n.text} covers icon ${ic.key}`);
    for (const lb of boxes) assert.ok(!meet(n, lb), `${tag}: name ${n.text} meets label ${lb.key}`);
    for (let j = i + 1; j < names.length; j++) assert.ok(!meet(n, names[j]), `${tag}: name ${n.text} meets name ${names[j].text}`);
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      assert.ok(!meet(boxes[i], boxes[j]), `${tag}: label ${boxes[i].key} meets label ${boxes[j].key}`);
    }
  }
  const icons = blips.map((b) => ({ key: b.key, ...iconBox(b, size) }));
  for (const lb of boxes) {
    for (const ic of icons) assert.ok(!meet(lb, ic), `${tag}: label ${lb.key} covers icon ${ic.key}`);
    assert.ok(lb.x >= 0 && lb.y >= 0 && lb.x + lb.w <= size && lb.y + lb.h <= size, `${tag}: label ${lb.key} leaves the radar`);
  }
}

test("the metrics are exported and positive", () => {
  for (const v of [LABEL_FONT_PX, LABEL_LINE_PX, ICON_PX, RIM_FONT_PX, RIM_PAD_PX]) assert.ok(v > 0);
});

// Widths measured in Herdr (px, Herdr's UI font) for text that must show whole.
const MEASURED = {
  11: { web: 22, deploy: 34, orchard: 39, harbor: 33, mmmmmmmmmm: 94, wwwwwwwwww: 91, abcdefghijklmnopqrstuvwxyz: 147 },
  10: { web: 20, deploy: 31, orchard: 35, harbor: 30, mmmmmmmmmm: 86, wwwwwwwwww: 82, abcdefghijklmnopqrstuvwxyz: 134 },
};

test("textPx is never narrower than the text measured in Herdr", () => {
  for (const [font, words] of Object.entries(MEASURED)) {
    for (const [word, px] of Object.entries(words)) assert.ok(textPx(word, Number(font)) >= px, `${word} at ${font}px: ${textPx(word, Number(font))} < ${px}`);
  }
  assert.equal(textPx("", 11), 0);
});

test("the drawn radius leaves a margin for the slice names", () => {
  assert.equal(radiusPx(360), 180 - RIM_PAD_PX);
  assert.deepEqual(toPx({ x: 1, y: -1 }, 360), { x: 180 + radiusPx(360), y: 180 - radiusPx(360) });
});

test("labelBox follows the anchor; iconBox is centred on the blip", () => {
  const w = textPx("abcd", LABEL_FONT_PX), h = LABEL_LINE_PX;
  assert.deepEqual(labelBox({ x: 100, y: 50, anchor: "start" }, "abcd"), { x: 100, y: 50 - h / 2, w, h });
  assert.deepEqual(labelBox({ x: 100, y: 50, anchor: "end" }, "abcd"), { x: 100 - w, y: 50 - h / 2, w, h });
  assert.deepEqual(labelBox({ x: 100, y: 50, anchor: "middle" }, "abcd"), { x: 100 - w / 2, y: 50 - h / 2, w, h });
  assert.deepEqual(toPx({ x: 0, y: 0 }, 200), { x: 100, y: 100 });
  assert.deepEqual(iconBox({ x: 0, y: 0 }, 200), { x: 100 - ICON_PX / 2, y: 100 - ICON_PX / 2, w: ICON_PX, h: ICON_PX });
});

test("label invariant: 200 seeded scenes at 280 and 720 px, no overlaps, no covered icon, inside the square", () => {
  const counts = {};
  for (const size of [280, 720]) {
    const rand = prng(20261201);
    let placed = 0, dropped = 0;
    for (let s = 0; s < 200; s++) {
      const sc = scene(rand);
      const { blips, slices } = layoutRadar(sc.items, sc.props, sc.waits, NOW);
      const named = slices.map((sl, i) => ({ ...sl, name: i % 2 ? "orchard-and-more" : "web" }));
      const names = placeRimNames(named, blips, size);
      for (const mode of ["auto", "always"]) {
        const labels = placeLabels(blips, sc.texts, size, mode, names);
        checkScene(blips, labels, size, `size ${size} scene ${s} ${mode}`, names);
        if (mode === "always") {
          placed += labels.length;
          dropped += blips.length - labels.length;
        }
      }
    }
    counts[size] = { placed, dropped };
  }
  // A layout that drops nearly everything would pass the invariant but be useless.
  assert.ok(counts[720].placed > 0.9 * (counts[720].placed + counts[720].dropped), JSON.stringify(counts));
  assert.ok(counts[280].placed > 0.5 * (counts[280].placed + counts[280].dropped), JSON.stringify(counts));
});

test("no label meets a blip's or the centre's hit box, its focus ring's border included", () => {
  const grow = (b) => ({ x: b.x - RING_PX, y: b.y - RING_PX, w: b.w + 2 * RING_PX, h: b.h + 2 * RING_PX });
  const meet = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const size of [240, 320, 480]) {
    const rand = prng(20261208);
    let placed = 0;
    for (let s = 0; s < 300; s++) {
      const sc = scene(rand);
      const { blips } = layoutRadar(sc.items, sc.props, sc.waits, NOW);
      const hits = [...blips.map((b) => grow(iconBox(b, size))), grow(centreBox(size))];
      for (const mode of ["auto", "always"]) {
        for (const l of placeLabels(blips, sc.texts, size, mode)) {
          placed++;
          const box = labelBox(l, l.text);
          assert.ok(!hits.some((h) => meet(box, h)), `size ${size} scene ${s} ${mode}: ${l.text}`);
        }
      }
    }
    assert.ok(placed > 0, `size ${size}: labels placed`);
  }
});

test("a single label is placed, whole, beside its icon", () => {
  const blips = [{ key: "a", x: 0.5, y: 0, status: "blocked", sub: false }];
  const [l] = placeLabels(blips, new Map([["a", "api"]]), 400, "auto");
  assert.equal(l.key, "a");
  assert.equal(l.text, "api");
  assert.equal(l.anchor, "start"); // right half of the radar: the label reads outward
  assert.ok(l.x > toPx(blips[0], 400).x);
});

test("a label too long for the square is shortened with an ellipsis", () => {
  const blips = [{ key: "a", x: 0.9, y: 0, status: "blocked", sub: false }];
  const long = "a-very-long-tab-name-indeed";
  const [l] = placeLabels(blips, new Map([["a", long]]), 120, "always");
  assert.ok(l, "placed");
  assert.ok(l.text.endsWith("…") && l.text.length < long.length, l.text);
});

test("blocked and done labels win the room before working ones", () => {
  // six blips on one spot: only one label fits on each of its four sides
  const at = (key, status) => ({ key, x: 0, y: -0.5, status, sub: false });
  const blips = [at("a", "working"), at("b", "working"), at("c", "working"), at("d", "working"), at("y", "done"), at("z", "blocked")];
  const texts = new Map(blips.map((b) => [b.key, "name"]));
  for (const mode of ["auto", "always"]) {
    const keys = placeLabels(blips, texts, 400, mode).map((l) => l.key).sort();
    assert.deepEqual(keys, ["a", "b", "y", "z"], mode);
  }
});

test("auto shows a working label whole or not at all; always may shorten it", () => {
  const blips = [{ key: "w", x: 0.9, y: 0, status: "working", sub: false }];
  const texts = new Map([["w", "a-very-long-tab-name-indeed"]]);
  assert.deepEqual(placeLabels(blips, texts, 120, "auto"), []);
  const [l] = placeLabels(blips, texts, 120, "always");
  assert.ok(l && l.text.endsWith("…"));
});

test("blips without a text get no label", () => {
  const blips = [{ key: "a", x: 0, y: 0.5, status: "done", sub: false }];
  assert.deepEqual(placeLabels(blips, new Map(), 300, "always"), []);
  assert.deepEqual(placeLabels(blips, new Map([["a", ""]]), 300, "always"), []);
});

test("mode off returns no labels", () => {
  const blips = [{ key: "a", x: 0, y: 0.5, status: "blocked", sub: false }];
  assert.deepEqual(placeLabels(blips, new Map([["a", "api"]]), 300, "off"), []);
});

test("placeLabels keeps clear of obstacles", () => {
  const blips = [{ key: "a", x: 0.5, y: 0, status: "blocked", sub: false }];
  const p = toPx(blips[0], 400);
  const wall = { x: p.x + ICON_PX / 2, y: p.y - 20, w: 60, h: 40 }; // the right-hand spot
  const [l] = placeLabels(blips, new Map([["a", "api"]]), 400, "auto", [wall]);
  assert.ok(l, "placed elsewhere");
  assert.ok(!meet(labelBox(l, l.text), wall));
});

const TAU = Math.PI * 2;
const slice = (a0, a1, name, space = name) => ({ space, name, a0, a1 });
const distance = (box, size) => {
  // The nearest point of the box to the centre, as a share of the drawn radius.
  const c = size / 2, nx = Math.max(box.x, Math.min(c, box.x + box.w)), ny = Math.max(box.y, Math.min(c, box.y + box.h));
  return Math.hypot(nx - c, ny - c) / radiusPx(size);
};

test("a slice's name sits on the rim at its middle, outside the working ring, inside the square", () => {
  const size = 360;
  const names = placeRimNames([slice(0, TAU / 3, "atlas"), slice(TAU / 3, (2 * TAU) / 3, "harbor"), slice((2 * TAU) / 3, TAU, "orchard")], [], size);
  assert.deepEqual(names.map((n) => n.text), ["atlas", "harbor", "orchard"]);
  for (const n of names) {
    assert.ok(inside(n, size), n.text);
    assert.ok(distance(n, size) >= RINGS.working.outer, `${n.text} is outside the working ring`);
  }
  // atlas's middle is at 60°: up and to the right of the centre.
  const atlas = names[0];
  assert.ok(atlas.x > size / 2 && atlas.y < size / 2);
});

test("a name moves along its slice's rim rather than cover a blip at the middle", () => {
  const size = 360;
  // One agent in the slice sits at the slice's middle angle, in the working ring.
  const a = Math.PI / 2, r = (RINGS.working.inner + RINGS.working.outer) / 2;
  const blips = [{ key: "d", x: r * Math.sin(a), y: -r * Math.cos(a), status: "working", sub: false }];
  const [n] = placeRimNames([slice(Math.PI / 4, (3 * Math.PI) / 4, "harbor")], blips, size);
  assert.ok(n, "placed");
  assert.ok(!meet(n, iconBox(blips[0], size)));
});

test("a name too long for its slice is cut with an ellipsis; a sliver of a slice gets none", () => {
  const size = 360;
  const [n] = placeRimNames([slice(0, 0.3, "a-very-long-space-name")], [], size);
  assert.ok(n.text.endsWith("…") && n.text.length < "a-very-long-space-name".length, n.text);
  assert.ok(n.w <= 0.3 * radiusPx(size) + 1);
  assert.deepEqual(placeRimNames([slice(0, 0.05, "atlas")], [], size), []);
  assert.deepEqual(placeRimNames([slice(0, 1, "")], [], size), []);
});

test("slice names stay wholly outside the working ring, inside the square and their slice", () => {
  const NAMES = ["atlas", "harbor", "orchard", "web-app", "payments", "backoffice", "data-ingest", "mobile-start"];
  for (const size of [280, 360]) {
    for (const count of [1, 2, 3, 8]) {
      const slices = Array.from({ length: count }, (_, i) => slice((i * TAU) / count, ((i + 1) * TAU) / count, NAMES[i % NAMES.length], `s${i}`));
      const names = placeRimNames(slices, [], size);
      const tag = `${count} slices at ${size}`;
      if (size === 360 && (count === 2 || count === 3)) assert.equal(names.length, count, `${tag}: every name placed`);
      names.forEach((n, i) => {
        assert.ok(inside(n, size), `${tag}: ${n.text} inside`);
        assert.ok(distance(n, size) >= RINGS.working.outer - 1e-9, `${tag}: ${n.text} at ${distance(n, size).toFixed(3)}`);
        const sl = slices.find((x) => x.space === n.space);
        assert.ok(n.angle > sl.a0 && n.angle < sl.a1, `${tag}: ${n.text} in its slice`);
        for (const m of names.slice(i + 1)) assert.ok(!meet(n, m), `${tag}: ${n.text} meets ${m.text}`);
      });
    }
  }
});

test("a CJK or emoji name is measured at a full em per character", () => {
  const name = "設計レビュー";
  assert.ok(textPx(name, LABEL_FONT_PX) >= [...name].length * LABEL_FONT_PX);
  assert.ok(textPx("🚀🚀", 10) >= 20);
  assert.equal(textPx("api", 10), Math.ceil(3 * 0.6 * 10 + 2));
});

test("no placed label meets the centre, at any size or mode", () => {
  const rand = prng(38);
  for (const size of [240, 320, 480]) for (let i = 0; i < 150; i++) {
    const sc = scene(rand);
    const { blips } = layoutRadar(sc.items, sc.props, sc.waits, NOW);
    for (const mode of ["auto", "always"]) {
      const c = centreBox(size);
      for (const l of placeLabels(blips, sc.texts, size, mode)) {
        const b = labelBox(l, l.text);
        assert.ok(!(b.x < c.x + c.w && c.x < b.x + b.w && b.y < c.y + c.h && c.y < b.y + b.h), `${size} ${mode} ${l.key}`);
      }
    }
  }
});

test("thinTextPx counts i, j, l, a space and punctuation at 0.3 em, anything else as textPx does", () => {
  assert.equal(thinTextPx("All clear", 9), Math.ceil((0.7 + 0.3 * 4 + 0.6 * 4) * 9 + 2));
  assert.equal(thinTextPx("done", 11), textPx("done", 11));
  assert.ok(thinTextPx("blocked", 11) < textPx("blocked", 11));
  assert.equal(thinTextPx("", 11), 0);
});

test("placeRimNumbers: each slice's number outside the ring and inside the square; many thin slices are thinned, never overlapped, the current one always kept", () => {
  const TAU = Math.PI * 2;
  const size = 132, ring = 0.95 * 56;
  const meet = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const count of [1, 2, 3, 5, 9, 14, 30]) {
    const slices = Array.from({ length: count }, (_, i) => ({ space: `s${i}`, a0: (i * TAU) / count, a1: ((i + 1) * TAU) / count }));
    const numbers = new Map(slices.map((s, i) => [s.space, i + 1]));
    for (const first of [null, `s${count - 1}`]) {
      const placed = placeRimNumbers(slices, numbers, size, ring, first);
      const tag = `${count} slices, first ${first}`;
      if (count <= 9) assert.equal(placed.length, count, `${tag}: every number fits`);
      if (first) assert.ok(placed.some((p) => p.space === first), `${tag}: the current one kept`);
      for (const p of placed) {
        assert.equal(p.text, String(numbers.get(p.space)), tag);
        assert.ok(p.x >= 0 && p.y >= 0 && p.x + p.w <= size && p.y + p.h <= size, `${tag}: ${p.space} inside`);
      }
      for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) assert.ok(!meet(placed[i], placed[j]), `${tag}: ${placed[i].space} and ${placed[j].space} apart`);
      assert.deepEqual(placed.map((p) => p.space), slices.map((s) => s.space).filter((s) => placed.some((p) => p.space === s)), `${tag}: in slice order`);
    }
  }
  assert.deepEqual(placeRimNumbers([{ space: "x", a0: 0, a1: TAU }], new Map(), size, ring), [], "a slice without a number has none");
});

test("placeRimNumbers: every number's box keeps at least 3 px clear of the outer ring's stroke and the current space's arc, at any angle, for 1 to 30 spaces, inside the dish", async () => {
  const { STATUS_SIZES, dishRadius } = await import("./harness/view.js").then(() => import("../mods/herdradar/draw-status.js"));
  const TAU = Math.PI * 2;
  const size = STATUS_SIZES.tall.dish, ring = 0.95 * dishRadius(STATUS_SIZES.tall), c = size / 2;
  // The arc is the widest stroke on the ring: half of it lies outside the ring's line.
  const stroke = Math.max(1, STATUS_SIZES.tall.arc) / 2;
  for (let count = 1; count <= 30; count++) {
    for (const turn of [0, 0.3, 0.77]) {
      const slices = Array.from({ length: count }, (_, i) => ({ space: `s${i}`, a0: turn + (i * TAU) / count, a1: turn + ((i + 1) * TAU) / count }));
      const numbers = new Map(slices.map((s, i) => [s.space, i + 1]));
      const placed = placeRimNumbers(slices, numbers, size, ring, `s${count - 1}`);
      assert.ok(placed.some((p) => p.space === `s${count - 1}`));
      for (const p of placed) {
        const dx = Math.max(p.x - c, 0, c - (p.x + p.w)), dy = Math.max(p.y - c, 0, c - (p.y + p.h));
        const clear = Math.hypot(dx, dy) - ring - stroke;
        assert.ok(clear >= 3 - 1e-9, `${count} spaces, ${p.text}: ${clear.toFixed(2)} px from the ring`);
        assert.ok(p.x >= 0 && p.y >= 0 && p.x + p.w <= size && p.y + p.h <= size, `${count} spaces, ${p.text}: inside`);
      }
    }
  }
});

test("placeRimNumbers with the rim's lettered squares: each 3 px clear of the ring and arc, inside the dish, never touching, for 1 to 30 spaces", async () => {
  const { STATUS_SIZES, dishRadius, RIM_SQUARE_PX } = await import("./harness/view.js").then(() => import("../mods/herdradar/draw-status.js"));
  const TAU = Math.PI * 2;
  const size = STATUS_SIZES.tall.dish, ring = 0.95 * dishRadius(STATUS_SIZES.tall), c = size / 2;
  const stroke = Math.max(1, STATUS_SIZES.tall.arc) / 2;
  const meet = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  assert.ok(RIM_SQUARE_PX >= 12);
  for (let count = 1; count <= 30; count++) {
    for (const turn of [0, 0.3, 0.77]) {
      const slices = Array.from({ length: count }, (_, i) => ({ space: `s${i}`, a0: turn + (i * TAU) / count, a1: turn + ((i + 1) * TAU) / count }));
      const letters = new Map(slices.map((s, i) => [s.space, String.fromCharCode(65 + (i % 26))]));
      const placed = placeRimNumbers(slices, letters, size, ring, `s${count - 1}`, RIM_SQUARE_PX);
      assert.ok(placed.some((p) => p.space === `s${count - 1}`), "the current one kept");
      for (const p of placed) {
        assert.deepEqual([p.w, p.h], [RIM_SQUARE_PX, RIM_SQUARE_PX]);
        const dx = Math.max(p.x - c, 0, c - (p.x + p.w)), dy = Math.max(p.y - c, 0, c - (p.y + p.h));
        assert.ok(Math.hypot(dx, dy) - ring - stroke >= 3 - 1e-9, `${count}: ${p.text}`);
        assert.ok(p.x >= 0 && p.y >= 0 && p.x + p.w <= size && p.y + p.h <= size, `${count}: ${p.text} inside`);
      }
      for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) assert.ok(!meet(placed[i], placed[j]), `${count}: apart`);
    }
  }
});
