// Radar geometry: slice angles and blip positions. Pure: no host calls, no clock.
//
// Units: radii are fractions of the radar's radius, so x and y fall in -1..1.
// Angles are radians, 0 at the top, increasing clockwise: x = r*sin(a), y = -r*cos(a)
// (y grows downward, as on screen).

import { needsYou } from "./model.js";

const TAU = Math.PI * 2;

// Ring bounds, inner to outer. The core is the person at the centre.
export const RINGS = Object.freeze({
  core: 0.18,
  blocked: Object.freeze({ inner: 0.18, outer: 0.46 }),
  done: Object.freeze({ inner: 0.46, outer: 0.72 }),
  working: Object.freeze({ inner: 0.72, outer: 0.95 }),
  idle: 0.9,
});

// A waiting blip keeps this far inside its ring's edges.
export const WAIT_PAD = 0.04;

const byKey = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

// A waiting (blocked or done) blip starts at its ring's outer padded edge and drifts
// to the inner padded edge over driftMinutes. An unknown wait stays at the outer edge.
// Importance is a floor on that drift: an important wait starts that far in already,
// and the wait carries it the rest of the way.
function radiusOf(status, since, nowMs, driftMinutes, importance) {
  if (status === "working") return (RINGS.working.inner + RINGS.working.outer) / 2;
  if (!needsYou(status)) return RINGS.idle;
  const { inner, outer } = RINGS[status];
  const waited = since == null ? 0 : Math.min(1, Math.max(0, (nowMs - since) / 60_000) / driftMinutes);
  return outer - WAIT_PAD - (outer - inner - 2 * WAIT_PAD) * Math.max(waited, importance);
}

// One slice per space, in the given order, sized by max(1, count). Spaces held by an
// item but missing from the list follow, in first-seen order.
function slicesOf(items, spaces) {
  const order = [], names = new Map(), counts = new Map();
  const add = (space, name) => {
    if (names.has(space)) return;
    order.push(space);
    names.set(space, name);
  };
  for (const s of spaces ?? []) add(s.space, s.name);
  for (const it of items) {
    add(it.space, it.spaceName);
    counts.set(it.space, (counts.get(it.space) ?? 0) + 1);
  }
  const weight = (space) => Math.max(1, counts.get(space) ?? 0);
  const total = order.reduce((n, space) => n + weight(space), 0);
  let a = 0;
  return order.map((space) => {
    const a0 = a;
    a += (weight(space) / total) * TAU;
    return { space, name: names.get(space), a0, a1: a };
  });
}

// Agents spread evenly over a0..a1 in key order, half a step from each boundary.
function spread(items, a0, a1) {
  const sorted = [...items].sort(byKey), step = (a1 - a0) / sorted.length;
  return sorted.map((it, i) => [it, a0 + step * (i + 0.5)]);
}

// items: already filtered for the radar. waits: Map<key, epoch ms the wait began | null>.
// spaces: optional [{space, name}] in Herdr's order, so a space with no agent keeps a slice.
// An item's `importance` (0 to 1, from a provider: inbox.js `applyProviders`) is a floor on
// its drift; none is 0.
// all: optional, every agent the model knows (shown or not). Slices are sized by, and
// angle slots given to, all of them (sub-agents only when not "off"), so a blip keeps
// its place when another agent is hidden or shown; only `items` get blips.
// -> {slices: [{space, name, a0, a1}], blips: [{key, x, y, status, sub}]}.
export function layoutRadar(items, props, waits, nowMs, spaces, all = items) {
  const shown = new Map(items.map((it) => [it.key, it]));
  const known = new Set(all.map((it) => it.key));
  const slots = [...all.map((it) => shown.get(it.key) ?? it), ...items.filter((it) => !known.has(it.key))]
    .filter((it) => shown.has(it.key) || !(it.sub && props.subagents === "off"));
  const slices = props.groupBy === "none" ? [] : slicesOf(slots, spaces);
  const placed = (props.groupBy === "none"
    ? spread(slots, 0, TAU)
    : slices.flatMap((s) => spread(slots.filter((it) => it.space === s.space), s.a0, s.a1)))
    .filter(([it]) => shown.has(it.key));

  const blips = placed.map(([it, a]) => {
    const r = radiusOf(it.status, waits.get(it.key) ?? null, nowMs, props.driftMinutes, it.importance ?? 0);
    return { key: it.key, x: r * Math.sin(a), y: -r * Math.cos(a), status: it.status, sub: it.sub };
  });
  return { slices, blips };
}

// A message draws a line between its two blips for this long after it was sent.
export const MSG_ARC_MS = 30000;
const MAX_ARCS = 8;

// Lines for the messages at most MSG_ARC_MS old whose two agents both have blips, newest
// first, at most MAX_ARCS: [{x1, y1, x2, y2, type}] from sender to receiver, in blip units.
export function messageArcs(msgList, blips, nowMs) {
  const at = new Map(blips.map((b) => [b.key, b]));
  return msgList
    .filter((m) => nowMs - m.ts <= MSG_ARC_MS && at.has(m.from) && at.has(m.to))
    .sort((a, b) => b.ts - a.ts)
    .slice(0, MAX_ARCS)
    .map((m) => {
      const a = at.get(m.from), b = at.get(m.to);
      return { x1: a.x, y1: a.y, x2: b.x, y2: b.y, type: m.type };
    });
}
