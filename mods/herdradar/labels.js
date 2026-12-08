// Label layout for the radar: places each slice's name on the rim and each blip's name
// beside its icon so that no two overlap, none covers an icon, and every one stays
// inside the radar's square. Pure: no host calls. The drawing uses the same metrics
// below, so what is drawn matches what was measured here.

import { RINGS } from "./radar.js";
import { RANK } from "./model.js";

// Label text size, in px.
export const LABEL_FONT_PX = 11;
// Height of a label's box: one line.
export const LABEL_LINE_PX = 14;
// Side of a blip's icon box, centred on the blip.
export const ICON_PX = 16;
// Space between an icon box and its label box.
const LABEL_GAP_PX = 2;
// A control's focus ring: a border this wide, clear at rest, around a blip's icon box and the
// centre's box (draw-radar.js `withRing`), so their hit boxes are this much larger on every side.
export const RING_PX = 2;
// A box with its focus ring's border around it.
export const withRingBox = (b) => ({ x: b.x - RING_PX, y: b.y - RING_PX, w: b.w + 2 * RING_PX, h: b.h + 2 * RING_PX });
// Slice names on the rim: text size, line height, and the narrowest and widest name box.
export const RIM_FONT_PX = 10;
const RIM_LINE_PX = 12;
const RIM_NAME_MIN_PX = 24;
const RIM_NAME_MAX_PX = 110;
// Between the drawn radius and the radar's edge: room for the slice names.
export const RIM_PAD_PX = 14;
// Between the working ring's line and a slice name.
const RIM_GAP_PX = 2;

// Shortest shown text when a label is shortened: three characters and the ellipsis.
const MIN_CHARS = 4;
const ELLIPSIS = "…";

// The drawn radius, in px, of a radar `size` px across: radius 1 of radar.js.
export const radiusPx = (size) => Math.max(0, size / 2 - RIM_PAD_PX);

// A blip's position in px on a radar `size` px across (centre at size/2).
export const toPx = (blip, size) => ({ x: size / 2 + blip.x * radiusPx(size), y: size / 2 + blip.y * radiusPx(size) });

// Estimated advance of a character in em, on the generous side of Herdr's UI font as
// measured in Herdr, so real text is never wider than its box. Anything past
// ASCII (CJK, emoji) counts a full em.
const em = (ch) => (ch.codePointAt(0) > 0x7f ? 1 : ch === "m" || ch === "w" ? 0.9 : ch === "M" || ch === "W" ? 1 : /[A-Z0-9]/.test(ch) ? 0.7 : 0.6);
// The estimated width of `text` at `fontPx`, with a little room to spare.
export function textPx(text, fontPx) {
  const chars = [...text];
  if (!chars.length) return 0;
  return Math.ceil(chars.reduce((n, ch) => n + em(ch) * fontPx, 0) + 2);
}

// textPx with the thin characters (i, j, l, a space, punctuation) at 0.3 em, still above their
// real width: for a word that must fit a tight space, where the 0.6 em of textPx would leave
// out a word that fits (the radar's centre).
const THIN = /[ijl .,;:!'|]/;
export function thinTextPx(text, fontPx) {
  const chars = [...text];
  if (!chars.length) return 0;
  return Math.ceil(chars.reduce((n, ch) => n + (THIN.test(ch) ? 0.3 : em(ch)) * fontPx, 0) + 2);
}

// The centre's box: the core disc and its ring, as drawn.
export function centreBox(size) {
  const d = 2 * RINGS.core * radiusPx(size);
  return { x: size / 2 - d / 2, y: size / 2 - d / 2, w: d, h: d };
}

export function iconBox(blip, size) {
  const p = toPx(blip, size);
  return { x: p.x - ICON_PX / 2, y: p.y - ICON_PX / 2, w: ICON_PX, h: ICON_PX };
}

// A label's box: x is the anchor point ("start" = left edge, "end" = right edge,
// "middle" = centre); y is the vertical centre of the line.
export function labelBox(label, text) {
  const w = textPx(text, LABEL_FONT_PX), h = LABEL_LINE_PX;
  const x = label.anchor === "start" ? label.x : label.anchor === "end" ? label.x - w : label.x - w / 2;
  return { x, y: label.y - h / 2, w, h };
}

// Strict overlap: boxes that only touch along an edge do not meet.
const meet = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// Where a blip's label may go, best first: outward to the side, then inward, below, above.
function spots(blip, size) {
  const p = toPx(blip, size), off = ICON_PX / 2 + LABEL_GAP_PX;
  const right = { x: p.x + off, y: p.y, anchor: "start" };
  const left = { x: p.x - off, y: p.y, anchor: "end" };
  const below = { x: p.x, y: p.y + off + LABEL_LINE_PX / 2, anchor: "middle" };
  const above = { x: p.x, y: p.y - off - LABEL_LINE_PX / 2, anchor: "middle" };
  return p.x >= size / 2 ? [right, left, below, above] : [left, right, below, above];
}

// The text, then ever shorter versions ending in an ellipsis, down to MIN_CHARS.
function* versions(text, shorten) {
  yield text;
  if (!shorten) return;
  const chars = [...text];
  for (let n = chars.length - 1; n >= MIN_CHARS; n--) yield chars.slice(0, n - 1).join("") + ELLIPSIS;
}

const inside = (b, size) => b.x >= 0 && b.y >= 0 && b.x + b.w <= size && b.y + b.h <= size;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// A name's box at angle a on the rim: just outside the working ring, on the side away
// from the centre, then kept inside the square.
function rimBox(a, w, size) {
  const r = RINGS.working.outer * radiusPx(size) + RIM_GAP_PX;
  const sin = Math.sin(a), up = -Math.cos(a), h = RIM_LINE_PX;
  const px = size / 2 + r * sin, py = size / 2 + r * up;
  const x = sin > 0.25 ? px : sin < -0.25 ? px - w : px - w / 2;
  const y = up < -0.25 ? py - h : up > 0.25 ? py : py - h / 2;
  return { x: clamp(x, 0, size - w), y: clamp(y, 0, size - h), w, h };
}

// The nearest point of a box to the radar's centre, as a distance in px.
function nearest(box, size) {
  const c = size / 2;
  const x = clamp(c, box.x, box.x + box.w), y = clamp(c, box.y, box.y + box.h);
  return Math.hypot(x - c, y - c);
}

// Where along its slice a name may sit, best first: the middle, then ever nearer the
// slice's two edges (kept a little inside them).
const RIM_STEPS = 12;
function rimAngles(s) {
  const mid = (s.a0 + s.a1) / 2;
  const reach = Math.max(0, (s.a1 - s.a0) / 2 - Math.min(0.08, (s.a1 - s.a0) * 0.1));
  const out = [mid];
  for (let k = 1; k <= RIM_STEPS; k++) out.push(mid + (reach * k) / RIM_STEPS, mid - (reach * k) / RIM_STEPS);
  return out;
}

// The slice names on the rim. slices: layoutRadar's (with names). blips: layoutRadar's.
// Each name goes wholly outside the working ring's line and inside the square, at its
// slice's middle angle or as near it inside the slice as frees it from every icon and
// every earlier name. A name that fits nowhere whole is tried cut with an ellipsis, down
// to a few characters, and is otherwise left out (the timeline and the hover still name
// the space). -> [{space, text, angle, x, y, w, h}].
export function placeRimNames(slices, blips, size) {
  const icons = blips.map((b) => iconBox(b, size));
  const r = RINGS.working.outer * radiusPx(size);
  const out = [];
  const free = (box) => inside(box, size) && nearest(box, size) >= r
    && !icons.some((t) => meet(box, t)) && !out.some((t) => meet(box, t));
  for (const s of slices) {
    const room = Math.min((s.a1 - s.a0) * r, RIM_NAME_MAX_PX);
    if (!s.name || room < RIM_NAME_MIN_PX) continue;
    const angles = rimAngles(s);
    let got = null;
    for (const text of versions(s.name, true)) {
      const w = textPx(text, RIM_FONT_PX);
      if (w > room) continue;
      const angle = angles.find((a) => free(rimBox(a, w, size)));
      if (angle !== undefined) {
        got = { space: s.space, text, angle, ...rimBox(angle, w, size) };
        break;
      }
    }
    if (got) out.push(got);
  }
  return out;
}

// blips: from layoutRadar. texts: Map<key, string>. size: the radar's width in px.
// mode: "auto" places blocked and done labels first (shortened if need be) and adds
// working and idle ones whole, only where they fit; "always" may shorten any label;
// "off" places none. obstacles: boxes no label may meet (the slice names); the centre is one always.
// A blip's and the centre's boxes count with their focus ring's border (`withRingBox`): they are
// drawn over the labels, so a label under that border would lose its edge to them.
// -> [{key, x, y, anchor, text}]; a label that cannot be placed is left out.
export function placeLabels(blips, texts, size, mode, obstacles = []) {
  if (mode === "off") return [];
  const taken = [...blips.map((b) => withRingBox(iconBox(b, size))), withRingBox(centreBox(size)), ...obstacles];
  const fits = (b) => b.x >= 0 && b.y >= 0 && b.x + b.w <= size && b.y + b.h <= size && !taken.some((t) => meet(b, t));

  const order = blips
    .filter((b) => texts.get(b.key))
    .sort((a, b) => (RANK[a.status] ?? 9) - (RANK[b.status] ?? 9) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  const labels = [];
  for (const blip of order) {
    const shorten = mode === "always" || RANK[blip.status] <= RANK.done;
    const where = spots(blip, size);
    let got = null;
    for (const text of versions(texts.get(blip.key), shorten)) {
      const s = where.find((spot) => fits(labelBox(spot, text)));
      if (s) { got = { key: blip.key, ...s, text }; break; }
    }
    if (got) {
      labels.push(got);
      taken.push(labelBox(got, got.text));
    }
  }
  return labels;
}

// The gap between the dish and a window opened beside it, in px.
const BESIDE_GAP_PX = 8;

// Where a window `win` {width, height} opens beside the dish {x, y, width, height}, inside a
// viewport {width, height}, all in window px: on the dish's side toward the viewport's middle
// (the side with more room), BESIDE_GAP_PX off it, its top at the dish's top, then held inside
// the viewport (a viewport too narrow for it beside the dish puts it over the dish; one smaller
// than the window puts it at the top left). -> {at: {x, y}, side: "left" | "right"}, side being
// the side of the dish it is on.
export function placeBeside(dish, win, viewport) {
  const side = dish.x + dish.width / 2 < viewport.width / 2 ? "right" : "left";
  const x = side === "right" ? dish.x + dish.width + BESIDE_GAP_PX : dish.x - BESIDE_GAP_PX - win.width;
  const hold = (v, room) => Math.max(0, Math.min(room, v));
  return { at: { x: hold(x, viewport.width - win.width), y: hold(dish.y, viewport.height - win.height) }, side };
}

// The status header's dish (draw-status.js): each space's mark on the rim, the same letter and
// colour as the space's mark in the list (timeline.js `spaceMarks`), so the list is the dish's key.
// Digits 9 px bold, on a line this high; the box's nearest point KEY_CLEAR_PX clear of the widest
// stroke on the outer ring's line (the current space's arc, half of it outside).
export const KEY_FONT_PX = 9;
const KEY_LINE_PX = 11;
const KEY_CLEAR_PX = 3;
// Kept between two marks.
const KEY_SPACE_PX = 1;

// Each slice's number at its middle angle, just outside the ring of radius `ring` px on a dish
// `size` px across, held inside the square. A number that would meet one already placed is left
// out (many thin slices): the space `first` (the one the person is in) is placed first, then the
// others in slice order, so it is never the one left out. slices: layoutRadar's. numberOf:
// Map<space, number>; a slice without one has none. -> [{space, text, x, y, w, h}] in slice order.
// square: the side of a square mark (each box that square), or null for the text alone. arc: the
// current space's arc's stroke, px.
export function placeRimNumbers(slices, numberOf, size, ring, first = null, square = null, arc = 2) {
  const c = size / 2;
  const boxes = new Map();
  for (const s of slices) {
    const n = numberOf.get(s.space);
    if (n == null) continue;
    const text = String(n), a = (s.a0 + s.a1) / 2;
    const w = square ?? textPx(text, KEY_FONT_PX), h = square ?? KEY_LINE_PX;
    // The box's centre on the middle angle, as near as it can be while the box's nearest point
    // stays KEY_CLEAR_PX outside the arc's outer edge (bisection: the box's distance grows with r).
    const want = ring + KEY_CLEAR_PX + arc / 2;
    const reach = (r) => Math.hypot(Math.max(0, Math.abs(r * Math.sin(a)) - w / 2), Math.max(0, Math.abs(r * Math.cos(a)) - h / 2));
    let lo = want, hi = want + w / 2 + h / 2;
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (reach(mid) >= want) hi = mid;
      else lo = mid;
    }
    const r = hi;
    const hold = (v, len) => Math.max(0, Math.min(size - len, v));
    boxes.set(s.space, { space: s.space, text, x: hold(c + r * Math.sin(a) - w / 2, w), y: hold(c - r * Math.cos(a) - h / 2, h), w, h });
  }
  const order = [...boxes.keys()].sort((a, b) => (a === first ? -1 : b === first ? 1 : 0));
  const placed = [];
  const grown = (b) => ({ x: b.x - KEY_SPACE_PX, y: b.y - KEY_SPACE_PX, w: b.w + 2 * KEY_SPACE_PX, h: b.h + 2 * KEY_SPACE_PX });
  for (const space of order) {
    const b = boxes.get(space);
    if (placed.some((p) => meet(grown(b), p))) continue;
    placed.push(b);
  }
  const kept = new Set(placed);
  return [...boxes.values()].filter((b) => kept.has(b));
}
