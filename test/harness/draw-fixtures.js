// Fixed inputs for the draw modules, and an element as data to compare two drawings.
// Needs the fake gpui-kit mapped in (see test/draw.harness.test.js).
import { nodeOf } from "./gpui-kit.js";
import { layoutTimeline } from "../../mods/herdradar/timeline.js";

export { SENTINELS } from "./view.js";

// An element as data, once: every call with its arguments, nested elements as their own
// shape, handlers (also inside objects such as focus handles) as "fn"; an svg's path and a
// painted path's background.
export function shape(e) {
  const n = nodeOf(e);
  const arg = (a) => (Array.isArray(a) ? a.map(arg) : nodeOf(a) ? shape(a) : typeof a === "function" ? "fn"
    : a && typeof a === "object" ? Object.fromEntries(Object.entries(a).map(([k, v]) => [k, arg(v)])) : a);
  const out = { kind: n.kind, calls: n.calls.map(([k, args]) => [k, args.map(arg)]) };
  if (n.path !== undefined) out.path = n.path;
  if (n.background !== undefined) out.background = n.background;
  return out;
}

const FROM = Date.parse("2026-06-10T08:00:00.000Z");
const TO = FROM + 3600000;
const MIN = 60000;
const st = (ts, k, from, to) => ({ v: 1, t: "st", ts, k, space: null, tab: null, app: null, sub: false, from, to });
const it = (key, space, spaceName, tab, over = {}) => ({ key, space, spaceName, tab, app: null, status: "idle", sub: false, parent: null, ...over });

// The 1h window ending at TO, laid out by layoutTimeline, for two spaces and a sub-agent row:
// a1 not recorded for its first quarter, then working, then blocked from 0.7; a2 (a sub-agent
// of a1) done throughout; b1 idle throughout.
export const timelineModel = () => layoutTimeline([
  st(FROM - 60 * MIN, "a2", null, "done"),
  st(FROM - 60 * MIN, "b1", null, "idle"),
  st(FROM + 15 * MIN, "a1", null, "working"),
  st(FROM + 42 * MIN, "a1", "working", "blocked"),
], [
  it("a1", "sp1", "atlas", "api", { status: "blocked" }),
  it("a2", "sp1", "atlas", "web-app", { status: "done", sub: true, parent: "a1" }),
  it("b1", "sp2", "ops", "billing"),
], { window: "1h", groupBy: "space" }, TO);

// A radar layout as layoutRadar gives it, with labels and rim names already placed.
export const radarInput = () => ({
  layout: {
    slices: [{ space: "sp1", name: "atlas", a0: 0, a1: Math.PI }, { space: "sp2", name: "ops", a0: Math.PI, a1: 2 * Math.PI }],
    blips: [
      { key: "a1", x: 0.3, y: -0.1, status: "blocked", sub: false },
      { key: "a2", x: 0.5, y: 0.4, status: "working", sub: false },
      { key: "b1", x: -0.6, y: 0.2, status: "done", sub: false },
    ],
  },
  names: [{ space: "sp1", text: "atlas", x: 200, y: 10, w: 40, h: 12 }],
  labels: [{ key: "a1", text: "api", x: 220, y: 150, anchor: "start" }],
  tips: new Map([["a1", "api · atlas · blocked"], ["a2", "web-app"], ["b1", "billing"]]),
  size: 320,
});
