// Reading a row's bars back from what the timeline draws: each bar a plain box, a gap a 1 px line
// in the border colour; a bar's hover is shown for the bar under the pointer.
import * as kit from "./gpui-kit.js";
import { SENTINELS } from "./view.js";

// The rectangles of a painted path's calls: {x0, x1, y0, y1}.
export function rectsOf(shape) {
  const out = [];
  let pts = [];
  const flush = () => {
    if (pts.length) {
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      out.push({ x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) });
    }
    pts = [];
  };
  for (const [name, args] of shape) {
    if (name === "move_to") {
      flush();
      pts = [args];
    } else if (name === "line_to") pts.push(args);
    else if (name === "close") flush();
  }
  flush();
  return out;
}

// A bar's status by its colour's theme role (with any opacity): working is drawn in the muted
// colour, idle in the dim one, a gap in the border colour.
const ROLES = [["blocked", "blocked"], ["done", "done"], ["muted", "working"], ["dim", "idle"], ["unknown", "unknown"], ["border", "gap"]];

// A row's track: the second child of its row.
const trackOf = (tree, key) => kit.nodeOf(kit.nodeOf(kit.byId(tree, `row:${key}`)).kids[1]);
const arg = (n, name) => n.calls.find(([k]) => k === name)?.[1][0];

// A row's bars as drawn, left to right: [{status, x0, x1, bg, top, h}] in track px. Each is a
// plain box with no id, in its status's colour (the colour may carry an opacity).
export function barsOf(tree, key, t = SENTINELS) {
  const out = [];
  for (const n of trackOf(tree, key).kids.map(kit.nodeOf)) {
    if (kit.idOf(n)) continue;
    const bg = arg(n, "bg");
    const status = typeof bg === "string" ? ROLES.find(([role]) => t[role] === bg.slice(0, 7))?.[1] : undefined;
    if (status) out.push({ status, x0: arg(n, "left"), x1: arg(n, "left") + arg(n, "w"), bg, top: arg(n, "top"), h: arg(n, "h") });
  }
  return out.sort((a, b) => a.x0 - b.x0);
}

// The tick lines on the axis: 1 px boxes in the border colour.
export const ticksOf = (tree, t = SENTINELS) => kit.nodeOf(kit.byId(tree, "timeline-axis")).kids.map(kit.nodeOf)
  .filter((n) => arg(n, "bg") === `${t.border}99` && arg(n, "w") === 1);

// Every element a row's track holds: none of them is a tick line or a painted path.
export const trackKids = (tree, key) => trackOf(tree, key).kids.map(kit.nodeOf);

// What the rows' tracks of a timeline model draw, in plain boxes: each drawn bar (a gap's line
// too), each strip, clash, handoff and message tick, each "+n", and the now line.
export const boxesOf = (model) => model.groups.flatMap((g) => g.rows).reduce((n, r) =>
  n + (r.drawn ?? r.bars).filter((b) => b.x1 > b.x0).length
  + r.lanes.reduce((m, l) => m + l.spans.length, 0) + r.clashes.length + r.handoffs.length + r.messages.length
  + (r.moreLanes ? 1 : 0) + (model.nowShown ? 1 : 0), 0);

// What a row's track draws, in plain boxes (bars, gap lines, the now line, strips, clashes, ticks,
// and the "+n" by its name); a painted path would count twenty and three a rectangle. The
// pointer's hover box is not counted.
export function unitsOf(tree, key) {
  let n = kit.byId(tree, `lanes-more:${key}`) ? 1 : 0;
  for (const k of trackOf(tree, key).kids.map(kit.nodeOf)) {
    if (k.kind === "paint_path") n += 20 + 3 * rectsOf(k.shape).length;
    else if (!/^bar:/.test(kit.idOf(k) ?? "")) n += 1;
  }
  return n;
}
