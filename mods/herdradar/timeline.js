// Timeline model: history lines + items -> rows, bars and ticks, and a provider's activity
// and comms on those rows (lanes, clashes, handoffs, messages) with the legend for them.
// The layout is a generator that pauses as it goes (slices.js): `layoutTimelineSteps`;
// `layoutTimeline` runs it at once.
// Pure module: imports only history.js, model.js, words.js and slices.js.
import { segmentsSteps, DAY_MS } from "./history.js";
import { finish, pauseAt, rest, sortSteps, worked } from "./slices.js";
import { RANK } from "./model.js";
import { closedTip, hhmm, needText, rowName, SOMEONE, underSpace, WEEKDAYS } from "./words.js";

const MIN = 60000;
const HOUR = 60 * MIN;

const TICK_STEP_MIN = { "1h": 15, today: 120, "24h": 360, "72h": 720, "7d": 1440 };
const WINDOW_MS = { "1h": HOUR, "24h": 24 * HOUR, "72h": 72 * HOUR, "7d": 7 * 24 * HOUR };

// Where a window starts: local midnight for "today", else that long before now.
export function windowStart(name, nowMs) {
  if (name === "today") {
    const d = new Date(nowMs);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  }
  return nowMs - (WINDOW_MS[name] ?? HOUR);
}

// How far back a load reaches for the window `name`: never less than the start of yesterday
// (UTC), so waits stay right across a UTC midnight and the 1h, today and 24h windows always
// fit; a wider window ("72h", "7d") goes back to its own start.
export const loadReach = (name, nowMs) => Math.min(Math.floor(nowMs / DAY_MS) * DAY_MS - DAY_MS, windowStart(name, nowMs));

// Ticks every `step` minutes from `from` to `to`, each {ts, label: label(date)}.
function tickList(step, label, from, to) {
  const d = new Date(from);
  const ticks = [];
  // Walk local-clock multiples of the step from local midnight of the first day.
  for (let k = 0; ; k++) {
    const t = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, k * step);
    const ts = t.getTime();
    if (ts > to) break;
    if (ts >= from) ticks.push({ ts, label: label(t) });
  }
  return ticks;
}

const DAY = 24 * HOUR;
// A stretch picked by dragging is at least this long.
export const MIN_ZOOM_MS = MIN;
// A press that moves this far across is a drag, not a click.
export const DRAG_MIN_PX = 4;
const CUSTOM_STEPS_MIN = [1, 5, 15, 30, 60, 120, 360, 720, 1440];
const MAX_TICKS = 8;

// The tick step in minutes for a picked stretch: the smallest giving at most MAX_TICKS ticks.
export const tickStepFor = (spanMs) =>
  CUSTOM_STEPS_MIN.find((step) => Math.floor(spanMs / (step * MIN)) + 1 <= MAX_TICKS) ?? CUSTOM_STEPS_MIN.at(-1);

// "Mon 30": weekday and day of month on the local clock, from Date getters and a fixed table, so
// it reads the same on every machine.
const weekday = (d) => `${WEEKDAYS[d.getDay()]} ${d.getDate()}`;

// A picked stretch's ticks: "HH:MM" under a day, else "Mon 30"; when two labels would be equal,
// every label carries both ("Mon 30 14:00").
function rangeTicks(from, to) {
  const short = to - from < DAY ? hhmm : weekday;
  const ticks = tickList(tickStepFor(to - from), short, from, to);
  if (new Set(ticks.map((k) => k.label)).size === ticks.length) return ticks;
  return ticks.map((k) => ({ ts: k.ts, label: `${weekday(new Date(k.ts))} ${hhmm(new Date(k.ts))}` }));
}

// A window's ticks, no two labels alike: "HH:MM" ("Mon 30" on "7d"); on a window longer than a
// day each midnight reads as its day ("Mon 30"), and a clock time that still comes twice is left
// out there ("72h": the days alone). Should two labels still be alike (a window of exactly a
// day whose ends both fall on a tick), every label carries both ("Mon 30 14:00").
function windowTicks(name, from, to) {
  const ticks = tickList(TICK_STEP_MIN[name] ?? TICK_STEP_MIN["1h"], name === "7d" ? weekday : hhmm, from, to);
  if (to - from <= DAY) return unique(ticks) ? ticks : bothParts(ticks);
  const midnight = (k) => new Date(k.ts).getHours() === 0 && new Date(k.ts).getMinutes() === 0;
  let out = ticks.map((k) => (midnight(k) ? { ts: k.ts, label: weekday(new Date(k.ts)) } : k));
  const count = new Map();
  for (const k of out) count.set(k.label, (count.get(k.label) ?? 0) + 1);
  out = out.filter((k) => midnight(k) || count.get(k.label) === 1);
  return unique(out) ? out : bothParts(out);
}
const unique = (ticks) => new Set(ticks.map((k) => k.label)).size === ticks.length;
const bothParts = (ticks) => ticks.map((k) => ({ ts: k.ts, label: `${weekday(new Date(k.ts))} ${hhmm(new Date(k.ts))}` }));

// The time at x (0 to 1) across a track showing `from` to `to`, in whole ms.
export const timeAt = (x, from, to) => Math.round(from + x * (to - from));

// The stretch between two times, ordered and kept inside `bounds` ({from, to}), or null when it
// is shorter than minMs.
export function clampRange(a, b, bounds, minMs = MIN_ZOOM_MS) {
  const from = Math.max(bounds.from, Math.min(a, b));
  const to = Math.min(bounds.to, Math.max(a, b));
  return to - from < minMs ? null : { from, to };
}

// Whether a press that went from x0 to x1 (px) is a drag.
export const isDrag = (x0, x1) => Math.abs(x1 - x0) >= DRAG_MIN_PX;

// One move of a drag across the track. drag: {start, end, moved, row} in track columns, or null;
// col: the pointer's column, held to the track; held: whether the left button is still down
// (without it, it was let go outside the window: the drag is dropped). pick(a, b): the stretch
// between two columns, or null when too short to show. Returns {drag, redraw, spent}: the drag
// after the move; whether its band changed; and, for a drag begun on a row, whether the row's
// click is spent (true while the stretch it picks is long enough, so a wobbling click still
// clicks; undefined when this move says nothing about it).
export function dragStep(drag, col, held, pick) {
  if (!drag) return { drag: null, redraw: false };
  if (!held) return { drag: null, redraw: drag.moved };
  if (col === drag.end) return { drag, redraw: false };
  const moved = drag.moved || isDrag(drag.start, col);
  return { drag: { ...drag, end: col, moved }, redraw: moved, spent: moved && drag.row ? pick(drag.start, col) !== null : undefined };
}

// The time under the pointer, on a track showing spanMs: "14:05" up to a day ("14:05:09" under
// ten minutes), "Mon 30 14:05" beyond.
export function pointerLabel(ms, spanMs) {
  const d = new Date(ms);
  if (spanMs > DAY) return `${weekday(d)} ${hhmm(d)}`;
  return spanMs < 10 * MIN ? `${hhmm(d)}:${String(d.getSeconds()).padStart(2, "0")}` : hhmm(d);
}

// A tick's label is centred in a box this wide, kept inside the track.
export const TICK_LABEL_W = 36;
const TICK_LABEL_GAP_PX = 4;

// The tick labels to draw on a track `trackW` px wide, each {ts, label, x} with x its box's
// left edge. textW(label) is the label's drawn width. A label that would come within
// TICK_LABEL_GAP_PX of the last kept one is dropped; the first is kept (unless its box was
// pushed in from the left edge off a tick after the window's start and it meets the second),
// and the last (now's side) is kept in preference to those just before it. Tick marks are not
// affected: only their labels thin out.
export function placeTickLabels(ticks, from, to, trackW, textW) {
  const boxes = ticks.map((k) => {
    const x = Math.max(0, Math.min(trackW - TICK_LABEL_W, ((k.ts - from) / (to - from)) * trackW - TICK_LABEL_W / 2));
    const half = textW(k.label) / 2;
    const ideal = ((k.ts - from) / (to - from)) * trackW - TICK_LABEL_W / 2;
    return { ts: k.ts, label: k.label, x, pushed: ideal < x && k.ts > from, a: x + TICK_LABEL_W / 2 - half, b: x + TICK_LABEL_W / 2 + half };
  });
  const meets = (left, right) => right.a < left.b + TICK_LABEL_GAP_PX;
  const kept = [];
  boxes.forEach((box, i) => {
    // A first label pushed in from the left edge (its tick is not the window's start) has
    // moved off its tick; when it then meets the second, the second is kept instead.
    if (i === 1 && kept[0]?.pushed && meets(kept[0], box)) kept.pop();
    if (i === boxes.length - 1) while (kept.length > 1 && meets(kept.at(-1), box)) kept.pop();
    if (!kept.length || !meets(kept.at(-1), box)) kept.push(box);
  });
  return kept.map(({ ts, label, x }) => ({ ts, label, x }));
}

// The pointer's label at x on the track: its box {x, w} centred on x and kept inside the track,
// and the placed tick labels (placeTickLabels) it leaves, those it would meet hidden.
export function placePointerLabel(placed, x, label, trackW, textW) {
  const w = textW(label);
  const left = Math.max(0, Math.min(trackW - w, x - w / 2));
  const clear = (k) => {
    const mid = k.x + TICK_LABEL_W / 2, half = textW(k.label) / 2;
    return mid + half + TICK_LABEL_GAP_PX <= left || mid - half >= left + w + TICK_LABEL_GAP_PX;
  };
  return { x: left, w, ticks: placed.filter(clear) };
}

// The tick labels of a track `trackW` px wide (placeTickLabels) with, for a zoomed view, its edge
// times (layoutTimeline's `edges`, [start, end]) at the ends: {ticks, edges: [{label, x, w}]},
// the start's box at the left edge and the end's at the right. A tick whose label would meet an
// edge time is left out first (the pointer's rule), then the rest thin out as usual. An end that
// would meet the start is left out. No edges: placeTickLabels alone.
export function placeEdgeLabels(ticks, from, to, edges, trackW, textW) {
  if (!edges) return { ticks: placeTickLabels(ticks, from, to, trackW, textW), edges: [] };
  const each = ticks.map((k) => ({ k, box: placeTickLabels([k], from, to, trackW, textW)[0] }));
  const boxes = each.map((e) => e.box);
  const start = placePointerLabel(boxes, 0, edges[0], trackW, textW);
  const end = placePointerLabel(start.ticks, trackW, edges[1], trackW, textW);
  const first = { label: edges[0], x: start.x, w: start.w };
  const last = { label: edges[1], x: end.x, w: end.w };
  const apart = first.x + first.w + TICK_LABEL_GAP_PX <= last.x;
  const clear = new Set(apart ? end.ticks : start.ticks);
  const kept = each.filter((e) => clear.has(e.box)).map((e) => e.k);
  return { ticks: placeTickLabels(kept, from, to, trackW, textW), edges: apart ? [first, last] : [first] };
}

// A row's bars from its segments: [{x0, x1, status, ms}] from 0 to 1, "gap" where nothing was
// recorded, at most one per column of a track `columns` wide (columnSpansSteps: a shared column
// shows the status with the most time in it, a tie going to the more urgent, gap last).
// The bars meet: the room a column's losers leave is given back to the neighbour on that
// side, so a bar keeps its true edges. `ms` is the time the bar stands for. While now is shown,
// the column holding it always shows the status at now, so a fresh change is seen at once.
// With `until` before `to` (a closed agent's end), nothing is laid out after it: no gap.
// The bars are `barsAt(piecesFor(segs, ...), ...)`.
//
// A row's segments as pieces in time order from `from` to its end ({from, to, status}, "gap"
// between), the part of the bars that does not depend on the columns.
function piecesFor(segs, from, to, until = to) {
  const pieces = [];
  const add = (a, b, status) => {
    if (b <= a) return;
    const last = pieces.at(-1);
    if (last && last.status === status) last.to = b;
    else pieces.push({ from: a, to: b, status });
  };
  let cursor = from;
  const sorted = [...(segs ?? [])].sort((p, q) => p.from - q.from);
  for (const seg of sorted) {
    const a = Math.min(to, Math.max(from, seg.from));
    const b = Math.min(to, Math.max(from, seg.to));
    const start = Math.max(a, cursor);
    add(cursor, start, "gap");
    add(start, b, seg.status);
    cursor = Math.max(cursor, b);
  }
  add(cursor, Math.min(to, until), "gap");
  return pieces;
}

// A row's bars from its pieces (`piecesFor`); a generator that pauses as it goes.
function* barsAt(pieces, from, to, columns, nowShown, until = to) {
  const end = Math.min(to, until);
  const x = (ts) => (ts - from) / (to - from);
  const spans = [];
  for (let i = 0; i < pieces.length; i++) {
    const q = pieces[i];
    if (pauseAt(i)) yield;
    spans.push({ x0: x(q.from), x1: x(q.to), status: q.status, ms: q.to - q.from });
  }
  rest(pieces.length);
  yield;
  const bars = yield* columnSpansSteps(spans, columns, "status", moreUrgent);
  // The passes below read each bar a few times.
  worked(3 * bars.length);
  const msOf = (dx) => Math.round(dx * (to - from));
  // Where p and n meet: room inside p's last column goes to n, room inside n's first column to
  // p, and room across the boundary between them is split there.
  for (let i = 1; i < bars.length; i++) {
    const p = bars[i - 1], n = bars[i];
    if (n.x0 <= p.x1) continue;
    const end = Math.ceil(p.x1 * columns - 1e-9) / columns, start = Math.floor(n.x0 * columns + 1e-9) / columns;
    const meet = n.x0 <= end ? p.x1 : p.x1 >= start ? n.x0 : end;
    p.ms += msOf(meet - p.x1);
    n.ms += msOf(n.x0 - meet);
    p.x1 = meet;
    n.x0 = meet;
  }
  if (bars.length) {
    bars[0].ms += msOf(bars[0].x0);
    bars[0].x0 = 0;
    const last = bars.at(-1), xEnd = x(end);
    if (last.x1 < xEnd) {
      last.ms += msOf(xEnd - last.x1);
      last.x1 = xEnd;
    }
  }
  const present = pieces.at(-1);
  if (nowShown && present && bars.at(-1).status !== present.status) {
    const start = (columns - 1) / columns;
    const ms = present.to - Math.max(present.from, from + start * (to - from));
    while (bars.length && bars.at(-1).x0 >= start) bars.pop();
    // Trimmed to the now column, a bar narrower than a column gives way to the one before it.
    if (bars.length > 1 && start - bars.at(-1).x0 < 1 / columns - 1e-9) bars.pop();
    const last = bars.at(-1);
    if (last) {
      last.ms = Math.max(0, last.ms - msOf(Math.max(0, last.x1 - start)));
      last.x1 = start;
    }
    if (last?.status === present.status) {
      last.x1 = 1;
      last.ms += ms;
    } else bars.push({ x0: last ? start : 0, x1: 1, status: present.status, ms });
  }
  // Each meet is one number, shared by the bars on both sides, so the drawing rounds it once.
  for (let i = 1; i < bars.length; i++) bars[i].x0 = bars[i - 1].x1;
  return bars;
}

// Parents first in item order; each sub-agent directly after its parent
// (and after the parent's earlier sub-agents).
function orderRows(items) {
  const keys = new Set(items.map((it) => it.key));
  const children = new Map();
  const roots = [];
  for (const it of items) {
    if (it.parent && keys.has(it.parent)) {
      if (!children.has(it.parent)) children.set(it.parent, []);
      children.get(it.parent).push(it);
    } else roots.push(it);
  }
  const out = [];
  const seen = new Set();
  const visit = (it) => {
    if (seen.has(it.key)) return;
    seen.add(it.key);
    out.push(it);
    for (const c of children.get(it.key) ?? []) visit(c);
  };
  roots.forEach(visit);
  items.forEach(visit); // parent cycles: keep every item
  return out;
}

// A row shows at most this many lanes: the agent's own, then its first sub-agents.
export const MAX_LANES = 4;
// The legend names at most this many areas, then counts the rest.
export const LEGEND_MAX = 16;
// Theme colour names for areas, in order; names the theme lacks are skipped.
const AREA_COLORS = ["ansi2", "ansi3", "ansi4", "ansi5", "ansi6", "ansi9", "ansi10", "ansi11", "ansi12", "ansi13", "ansi14"];

// Map<area, theme colour name>: by the area's place in `areas` (sorted), cycling through the
// AREA_COLORS that `theme` has, or "accent" when it has none of them.
export function areaColors(areas, theme) {
  const names = AREA_COLORS.filter((n) => theme?.[n]);
  const use = names.length ? names : ["accent"];
  return new Map(areas.map((area, i) => [area, use[i % use.length]]));
}

// At most this many collapsed spaces are kept.
export const MAX_COLLAPSED_GROUPS = 200;

// The collapsed spaces from their stored text (a JSON array of space ids): the string ids, each
// once, the latest MAX_COLLAPSED_GROUPS; anything else reads as none. Ids of spaces not there
// (yet) are kept: only laying out looks at which spaces exist.
export function readCollapsedGroups(text) {
  let list;
  try {
    list = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  return [...new Set(list.filter((id) => typeof id === "string"))].slice(-MAX_COLLAPSED_GROUPS);
}

// The folded spaces after a click on a space's header: `space` folded, or unfolded when it was;
// an id leaves only by unfolding, or past the newest MAX_COLLAPSED_GROUPS. A new set.
export function toggleCollapsedGroup(groups, space) {
  const next = new Set(groups);
  if (!next.delete(space)) next.add(space);
  return new Set([...next].slice(-MAX_COLLAPSED_GROUPS));
}

// The folded spaces with `space` folded (`fold` true) or open: a new set, the same ids when it
// already was (a key that opens or folds a space).
export function setCollapsedGroup(groups, space, fold) {
  if (groups.has(space) === fold) return new Set(groups);
  return toggleCollapsedGroup(groups, space);
}

// With spaces folded by default (the `folded` prop), which are folded, as a set-like `{has}` for
// laying out: every space id but the one the person is in (`current`), those passed through
// while the pointer was over the block (`passed`) and those opened by hand (`opens`); a space
// folded by hand (`folds`) is folded whatever else holds, the one the person is in included.
// Ids no space has (a closed-only heading's `closed:<name>`) are folded unless opened by hand.
export function defaultFolds({ folds, opens, passed, current }) {
  const open = (id) => !folds.has(id) && (opens.has(id) || id === current || passed.has(id));
  return { has: (id) => !open(id) };
}

// The choices kept with spaces folded by default, after the person folds (`fold` true) or opens
// `space` by hand: it joins one list and leaves the other. New sets, the newest
// MAX_COLLAPSED_GROUPS of each.
export function chooseFold({ folds, opens }, space, fold) {
  const into = new Set(fold ? folds : opens), out = new Set(fold ? opens : folds);
  out.delete(space);
  into.delete(space);
  into.add(space);
  const capped = new Set([...into].slice(-MAX_COLLAPSED_GROUPS));
  return fold ? { folds: capped, opens: out } : { folds: out, opens: capped };
}

// Whether a space's rows are folded into its header: never with groupBy "none".
export const folded = (space, groupBy, collapsed) => groupBy !== "none" && collapsed.has(space);

// Marks closer than one column of the track merge: the track is this many columns wide
// unless the caller knows better (the draw layer's track width in px).
const DEFAULT_COLUMNS = 280;

// What the timeline may draw in one render, in rectangle units: a plain box (a bar, the now line,
// a lane strip, a clash, a handoff or message tick, a "+n") counts one. Each row is also priced a
// tick line per tick, and a gap three units with twenty more for a row that has any, though a row
// draws no tick lines and a gap is one plain line: the count stays above what is drawn, so the
// steps it picks keep that headroom. The host abandons a render that runs too long, so a view
// that would pass this is drawn in wider steps (`coarsen`). Only rows bound it from below: at one
// column per row, a view with very many rows can still pass it.
export const RECT_LIMIT = 2400;
export const HATCH_RECT_UNITS = 3;
export const HATCH_LAYER_UNITS = 20;

// The units a row's bars cost drawn.
function barUnits(bars) {
  let solid = 0, gaps = 0;
  for (const b of bars) {
    if (!(b.x1 > b.x0)) continue;
    if (b.status === "gap") gaps++;
    else solid++;
  }
  return solid + (gaps ? HATCH_LAYER_UNITS + HATCH_RECT_UNITS * gaps : 0);
}

// The units a row's activity costs drawn: each strip, clash and tick a box, and its "+n".
const activityUnits = (t) => t.lanes.reduce((n, l) => n + l.spans.length, 0) + t.clashes.length + t.handoffs.length
  + t.messages.length + (t.moreLanes ? 1 : 0);

// Every row the model draws a track for, in order: a folded space's one track, then the rows.
export const drawnRows = (model) => model.groups.flatMap((g) => (g.track ? [g.track, ...g.rows] : g.rows));

// The units the timeline `model` is counted at (RECT_LIMIT's prices): every laid-out row's drawn
// bars, activity, tick lines and now line, a folded space's track included. What is drawn is
// never more. A terminal's plain row (`withTerminals`) draws none of them and costs nothing.
export const drawUnits = (model) => drawnRows(model).reduce((n, r) => r.plain ? n :
  n + barUnits(r.drawn ?? r.bars) + activityUnits(r) + model.ticks.length + (model.nowShown ? 1 : 0), 0);

// Clashes in time order, those less than a column apart joined: `count` summed, `ms` the time
// they cover together, the newest's other words kept. Used when a view is drawn in wider steps.
// A generator that pauses as it goes: a row may hold any number of clashes.
function* clashesPerColumn(clashes, columns, spanMs) {
  const out = [];
  const sorted = yield* sortSteps(clashes, (a, b) => a.x0 - b.x0);
  for (let i = 0; i < sorted.length; i++) {
    const c = sorted[i];
    if (pauseAt(i)) yield;
    const last = out.at(-1);
    if (last && c.x0 - last.x1 < 1 / columns) {
      // The time the joined clashes cover: what this one adds past the ones before.
      const overlap = Math.min(c.ms, Math.max(0, Math.round((last.x1 - c.x0) * spanMs)));
      out[out.length - 1] = { ...c, x0: last.x0, x1: Math.max(last.x1, c.x1), ms: last.ms + c.ms - overlap, count: (last.count ?? 1) + 1 };
    } else out.push(c);
  }
  rest(sorted.length);
  return out;
}

// Point marks in time order, one per column: each {x, count} with the newest mark's fields.
function perColumn(points, columns) {
  const out = [];
  let col = -1;
  for (const p of points) {
    const c = Math.min(columns - 1, Math.floor(p.x * columns));
    if (c === col) out[out.length - 1] = { ...p, count: out.at(-1).count + 1 };
    else out.push({ ...p, count: 1 });
    col = c;
  }
  return out;
}

// Gap ranks after every status.
const rankOf = (status) => RANK[status] ?? Object.keys(RANK).length;
const moreUrgent = (a, b) => rankOf(a) < rankOf(b);

// Spans {x0, x1, ms, [field]} in time order, at most one per column, in one pass: a lane's
// (field "area") and a row's bars (field "status"). A column several spans share shows the
// value with the most time in it, with that time; a tie goes to the later, or to the one
// better(a, b) prefers. One value's spans less than a column apart join, `ms` summing the time
// they cover inside the window; a span over whole columns keeps its true outer edges, and one
// under a column is drawn as the column holding its middle (`columnSpansSteps`).
// A generator that pauses as it goes; a span counts SPAN_UNITS.
const SPAN_UNITS = 4;
function* columnSpansSteps(spans, columns, field, better = () => true) {
  const col = 1 / columns;
  const colOf = (x) => Math.min(columns - 1, Math.max(0, Math.floor(x * columns + 1e-9)));
  const out = [];
  const add = (s) => {
    const last = out.at(-1);
    if (last && last[field] === s[field] && s.x0 - last.x1 < col) {
      last.x1 = Math.max(last.x1, s.x1);
      last.ms += s.ms;
    } else out.push(s);
  };
  // The column being filled and its pieces; settled when a piece of a later column comes.
  let at = -1, pieces = [];
  const settle = () => {
    if (!pieces.length) return;
    const time = new Map();
    for (const p of pieces) time.set(p[field], (time.get(p[field]) ?? 0) + p.ms);
    let win = null;
    for (const p of pieces) {
      const tp = time.get(p[field]), tw = time.get(win);
      if (win === null || tp > tw || (tp === tw && better(p[field], win))) win = p[field];
    }
    const won = pieces.filter((p) => p[field] === win);
    add({ x0: won[0].x0, x1: won.at(-1).x1, [field]: win, ms: time.get(win) });
    pieces = [];
  };
  const piece = (c, x0, x1, value, ms) => {
    if (c !== at) settle();
    at = c;
    pieces.push({ x0, x1, [field]: value, ms });
  };
  for (let i = 0; i < spans.length; i++) {
    const s = spans[i];
    if (pauseAt(i, SPAN_UNITS)) yield;
    const c0 = colOf(s.x0);
    const c1 = Math.max(c0, Math.min(columns - 1, Math.ceil(s.x1 * columns - 1e-9) - 1));
    if (c0 === c1) {
      piece(c0, s.x0, s.x1, s[field], s.ms);
      continue;
    }
    // Whole ms for the head and the middle, the rest to the tail: the parts sum to s.ms exactly.
    const part = (a, b) => Math.round((s.ms * (b - a)) / (s.x1 - s.x0));
    const head = (c0 + 1) * col, tail = c1 * col;
    const headMs = part(s.x0, head), midMs = tail > head ? part(head, tail) : 0;
    piece(c0, s.x0, head, s[field], headMs);
    if (tail > head) {
      settle();
      at = -1;
      add({ x0: head, x1: tail, [field]: s[field], ms: midMs });
    }
    piece(c1, tail, s.x1, s[field], s.ms - headMs - midMs);
  }
  settle();
  rest(spans.length, SPAN_UNITS);
  yield;
  for (const s of out) {
    if (s.x1 - s.x0 >= col) continue;
    const c = colOf((s.x0 + s.x1) / 2);
    s.x0 = c * col;
    s.x1 = Math.min(1, s.x0 + col);
  }
  return out;
}

// One row's activity and comms in the window, x from 0 to 1 like bars, merged per column, is
// `tracksAt(trackInputs(key, indexTracks(tracks), ...), columns, ...)`; nameOf(key) is the row
// name of any agent, drawn or not. All three are generators that pause as they go.

// The items of `list` that `keep`, mapped by `shape`: a pause every chunk of the list.
function* pick(list, keep, shape) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    if (pauseAt(i)) yield;
    if (keep(list[i])) out.push(shape(list[i]));
  }
  rest(list.length);
  yield;
  return out;
}

// The provider's lists by agent, each list read once: clashes under both agents, handoffs under
// the receiver, messages under the sender; lanes are already by agent.
function* indexTracks(tracks) {
  const index = new Map();
  const at = (k) => {
    if (!index.has(k)) index.set(k, { clashes: [], handoffs: [], messages: [] });
    return index.get(k);
  };
  yield* pick(tracks.clashList ?? [], (c) => { for (const k of new Set(c.agents)) at(k).clashes.push(c); }, null);
  yield* pick(tracks.handoffList ?? [], (h) => { at(h.to).handoffs.push(h); }, null);
  yield* pick(tracks.msgList ?? [], (m) => { at(m.from).messages.push(m); }, null);
  return { lanes: tracks.lanes, index };
}

// One row's activity inside the window, placed (x from 0 to 1) and named but not yet merged per
// column: the part that does not depend on the columns.
function* trackInputs(key, indexed, from, to, nameOf) {
  const x = (ts) => Math.min(1, Math.max(0, (ts - from) / (to - from)));
  const inside = (ts) => ts >= from && ts <= to;
  const own = indexed.index.get(key) ?? { clashes: [], handoffs: [], messages: [] };
  const lanes = [];
  for (const lane of indexed.lanes?.get(key) ?? []) {
    lanes.push({
      sub: lane.sub,
      spans: yield* pick(lane.spans, (s) => s.to > from && s.from < to,
        (s) => ({ x0: x(s.from), x1: x(s.to), area: s.area, ms: Math.min(s.to, to) - Math.max(s.from, from) })),
    });
  }
  return {
    lanes,
    clashes: yield* pick(own.clashes, (c) => c.to >= from && c.from <= to, (c) => ({
      x0: x(c.from), x1: x(c.to), area: c.area, other: nameOf(c.agents.find((a) => a !== key)),
      ms: Math.max(0, Math.min(c.to, to) - Math.max(c.from, from)),
    })),
    handoffs: yield* pick(own.handoffs, (h) => inside(h.ts), (h) => ({ x: x(h.ts), area: h.area, from: nameOf(h.from) })),
    messages: yield* pick(own.messages, (m) => inside(m.ts), (m) => ({ x: x(m.ts), type: m.type, to: nameOf(m.to) })),
  };
}

// A row's activity merged per column of a track `columns` px wide.
function* tracksAt(input, columns) {
  const lanes = [];
  for (const lane of input.lanes) {
    const spans = yield* columnSpansSteps(lane.spans, columns, "area");
    if (spans.length) lanes.push({ sub: lane.sub, spans });
  }
  worked(input.handoffs.length + input.messages.length);
  return {
    lanes: lanes.slice(0, MAX_LANES),
    moreLanes: Math.max(0, lanes.length - MAX_LANES),
    clashes: input.clashes,
    handoffs: perColumn(input.handoffs, columns),
    messages: perColumn(input.messages, columns),
  };
}

// ---- wider steps, from per-column tallies ----
// A row is laid out from its segments once, at 1 px, and that pass keeps its pieces and its
// activity as placed. A view that needs a wider step tallies them once per 1 px column: what
// each status holds of it, what each lane's areas hold of it, and the room between its clashes.
// A wider step is worked out from the tallies alone, by merging whole columns into groups, so
// trying a step costs a pass over the groups, not over the history. A view within the limit
// tallies nothing.

// The edges, in whole px columns, of the groups a track `cols` px wide falls into at `step`:
// floor(cols / step) groups of nearly one width (cols / groups px, never under `step`, each
// edge rounded to a whole px, so two groups differ by a px at most), the same on every row.
// Every group is a set of whole 1 px columns, so what it holds is exactly the sum of what they
// hold, and neighbours share an edge.
// `of[c]` is the group column c is in.
export function groupEdges(cols, step) {
  const groups = Math.max(1, Math.floor(cols / step));
  const edges = Array.from({ length: groups + 1 }, (_, k) => Math.round((k * cols) / groups));
  edges.of = new Array(cols);
  for (let k = 0; k < groups; k++) for (let c = edges[k]; c < edges[k + 1]; c++) edges.of[c] = k;
  return edges;
}

// What each status holds of each 1 px column, from a row's pieces: Map<status, {sums}>,
// sums[c] its time in the columns before c.
// A generator that pauses as it goes.
export function* statusTally(pieces, from, to, cols) {
  const per = (to - from) / cols;
  const tally = new Map();
  let filled = 0;
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    if (pauseAt(i)) yield;
    let held = tally.get(p.status);
    if (!held) tally.set(p.status, held = { sums: new Array(cols + 1).fill(0) });
    let t = p.from;
    for (let c = Math.min(cols - 1, Math.max(0, Math.floor((p.from - from) / per))); t < p.to; c++) {
      const edge = c >= cols - 1 ? p.to : Math.min(p.to, from + (c + 1) * per);
      if (edge > t) {
        held.sums[c + 1] += edge - t;
      }
      t = Math.max(t, edge);
      // A piece over many columns counts them.
      if (++filled % 1000 === 0) {
        worked(1000);
        yield;
      }
    }
  }
  rest(pieces.length);
  worked(filled % 1000);
  yield;
  for (const { sums } of tally.values()) {
    for (let c = 1; c <= cols; c++) sums[c] += sums[c - 1];
    worked(cols);
    yield;
  }
  return tally;
}

// Times closer than this (ms) are the same: sums of a column's parts differ in their last digits.
const SAME_MS = 1e-6;

// The parts a row is drawn in at the groups of `edges`, each [a, b) in 1 px columns: the groups,
// and while now is shown (`atNow`) the last one split before the column at now, which is a part
// of its own; the rest of that group stays one part.
function partsOf(edges, atNow) {
  const parts = [];
  for (let k = 0; k + 1 < edges.length; k++) parts.push([edges[k], edges[k + 1]]);
  if (atNow && parts.length) {
    const [a, b] = parts.pop();
    if (b - 1 > a) parts.push([a, b - 1]);
    parts.push([b - 1, b]);
  }
  return parts;
}

// The status with the most time in columns a to b of a tally, a tie going to the more urgent,
// gap last; null when nothing was laid out there.
function tallyWinner(tally, a, b) {
  let win = null, most = 0;
  for (const [status, { sums }] of tally) {
    const t = sums[b] - sums[a];
    if (t <= SAME_MS) continue;
    if (t > most + SAME_MS || (t >= most - SAME_MS && moreUrgent(status, win))) {
      win = status;
      most = t;
    }
  }
  return win;
}

// Adds columns a to b of `status` to `runs`, joining the run before when it is the same.
function addRun(runs, status, a, b, current) {
  if (status === null || b <= a) return;
  const last = runs.at(-1);
  if (last && last.status === status && last.current === current && last.to === a) last.to = b;
  else runs.push(current === undefined ? { status, from: a, to: b } : { status, current, from: a, to: b });
}

// A row's parts at a wider step (`partsOf`) as runs of one status, from its tally `l` ({tally,
// present, endX}) and the groups' `edges`: each part shows the status with the most time in its
// columns (`tallyWinner`); the column at now shows the status at now (`present`, null when now is
// not shown or the row is closed), so the rest of its group keeps its own; a part nothing was
// laid out in (after a closed agent's end) is in no run. Each run is {status, from, to} in 1 px
// columns.
export function runsFromTally(l, edges) {
  const runs = [];
  const parts = partsOf(edges, l.present !== null);
  parts.forEach(([a, b], i) => addRun(runs, l.present !== null && i === parts.length - 1 ? l.present : tallyWinner(l.tally, a, b), a, b));
  return runs;
}

// The units a row's bars cost drawn at a wider step (`barUnits`), from its runs alone.
function runUnits(runs) {
  const gaps = runs.filter((r) => r.status === "gap").length;
  return runs.length - gaps + (gaps ? HATCH_LAYER_UNITS + HATCH_RECT_UNITS * gaps : 0);
}

// ---- a folded space's one track ----
// Per 1 px column, the most urgent of what its live agents' rows show there (each row's own
// column winner: what its bars show at the column's middle, `barsAt`): blocked, then done, then
// working, then idle (a status with no rank after those), not recorded only when every row shows
// that. At a wider step and in coarse mode, per part the rows are drawn in (`partsOf`), the most
// urgent of each agent's own winner there (`runsFromAgents`). So folding and opening agree at
// every step, and the track costs no more than its rows. A state that loses its column or part in
// its row (a block shorter than a column, say) shows in neither. While now is shown, the column at
// now shows the most urgent state at now, as each row's column at now shows its state at now.
const urgency = (status) => (status === "gap" ? Infinity : rankOf(status));
const urgentOf = (a, b) => (a === null || urgency(b) < urgency(a) ? b : a);

// What a row's bars show at the middle of each 1 px column (null where none is).
function cellsOfBars(bars, cols) {
  const cells = new Array(cols).fill(null);
  let i = 0;
  for (let c = 0; c < cols; c++) {
    const x = (c + 0.5) / cols;
    while (i < bars.length && bars[i].x1 <= x) i++;
    if (i < bars.length && bars[i].x0 <= x) cells[c] = bars[i].status;
  }
  return cells;
}

// A row's cells with its current span: {cells, cur, curFrom}, `cur` the status at now when it is
// blocked or done and now is shown (else null), `curFrom` the first column of the run of it that
// reaches now: the columns its row draws in the current look.
const WAITING = new Set(["blocked", "done"]);
function withCurrent(cells, present) {
  const cols = cells.length;
  if (!WAITING.has(present) || cells[cols - 1] !== present) return { cells, cur: null, curFrom: cols };
  let c = cols - 1;
  while (c > 0 && cells[c - 1] === present) c--;
  return { cells, cur: present, curFrom: c };
}

// Per column, the most urgent of the rows' cells, and whether that column is in the current look
// (`now`): only where a row whose current span covers it shows the status the track shows. A
// generator that pauses after each row.
function* urgentCells(lists, cols) {
  const cells = new Array(cols).fill(null);
  for (const list of lists) {
    for (let c = 0; c < cols; c++) if (list.cells[c] !== null) cells[c] = urgentOf(cells[c], list.cells[c]);
    worked(cols);
    yield;
  }
  const now = new Array(cols).fill(false);
  for (const list of lists) {
    if (list.cur === null) continue;
    for (let c = list.curFrom; c < cols; c++) if (cells[c] === list.cur) now[c] = true;
    worked(cols - list.curFrom);
  }
  return { cells, now };
}

// A track's runs at 1 px from its cells, {status, current, from, to} in columns, `current` where
// a row whose current span covers the column shows what the track shows (`now`).
function runsFromCells(l) {
  const runs = [];
  for (let c = 0; c < l.cells.length; c++) addRun(runs, l.cells[c], c, c + 1, l.now[c]);
  return runs;
}

// A track's runs at the groups of `edges`, drawn in the parts its agents' rows are (`partsOf`):
// each part the most urgent of what each agent's row shows in it (its `runsFromTally` winner,
// the state at now in the column at now), so folding and opening agree at every step. A part is
// in the current look where an agent's row draws its current span (the run of its state at now
// that reaches now) and the track shows that state.
function runsFromAgents(l, edges) {
  const parts = partsOf(edges, l.nowShown);
  const last = parts.length - 1;
  const wins = l.agents.map((ag) => parts.map(([a, b], i) => (l.nowShown && i === last ? ag.present : tallyWinner(ag.tally, a, b))));
  const curFrom = l.agents.map((ag, j) => {
    if (!l.nowShown || !WAITING.has(ag.present)) return parts.length;
    let i = last;
    while (i > 0 && wins[j][i - 1] === ag.present) i--;
    return i;
  });
  const runs = [];
  parts.forEach(([a, b], i) => {
    let win = null;
    for (const w of wins) if (w[i] !== null) win = urgentOf(win, w[i]);
    addRun(runs, win, a, b, win !== null && l.agents.some((ag, j) => i >= curFrom[j] && ag.present === win));
  });
  return runs;
}

// A track's bars from its runs; `ms` the time a bar's columns show.
const barsOfRuns = (runs, cols, spanMs) => runs.map((r) => ({
  x0: r.from / cols, x1: r.to / cols, status: r.status, current: r.current, ms: Math.round(((r.to - r.from) * spanMs) / cols),
}));

// A row's runs at a wider step, from its tally, or from its agents' tallies for a space's track.
const runsOf = (l, edges) => (l.track ? runsFromAgents(l, edges) : runsFromTally(l, edges));

// A row's bars at a wider step (`runsFromTally`), each run one bar from the first edge of its
// first part to the last edge of its last, so every bar edge of every row lies on the one
// grid of `edges` and the column at now, and bars that meet share an edge. The one edge off that
// grid is where a closed agent went (`endX`): its last bar ends there. `ms` is the time the bar's columns hold.
function barsFromTally(l, cols, edges) {
  const runs = runsFromTally(l, edges);
  if (!runs.length) return [];
  const span = [...l.tally.values()].reduce((n, { sums }) => n + sums[cols], 0);
  const laid = l.endX * cols;
  return runs.map((r) => {
    const x0 = r.from, x1 = Math.min(r.to, laid);
    return { x0: x0 / cols, x1: x1 === laid ? l.endX : x1 / cols, status: r.status, ms: Math.round(((x1 - x0) * span) / laid) };
  });
}

// What each area holds of each 1 px column of one lane: Map<area, {sums}>, sums[c]
// its time in the columns before c. A generator that pauses as it goes.
function* areaTally(spans, cols) {
  const tally = new Map();
  let filled = 0;
  for (let i = 0; i < spans.length; i++) {
    const s = spans[i];
    if (pauseAt(i)) yield;
    if (!(s.x1 > s.x0)) continue;
    let held = tally.get(s.area);
    if (!held) tally.set(s.area, held = { sums: new Array(cols + 1).fill(0) });
    const c0 = Math.min(cols - 1, Math.floor(s.x0 * cols + 1e-9));
    const c1 = Math.max(c0, Math.min(cols - 1, Math.ceil(s.x1 * cols - 1e-9) - 1));
    for (let c = c0; c <= c1; c++) {
      const a = Math.max(s.x0 * cols, c), b = Math.min(s.x1 * cols, c + 1);
      if (b > a) {
        held.sums[c + 1] += (s.ms * (b - a)) / ((s.x1 - s.x0) * cols);
      }
      if (++filled % 1000 === 0) {
        worked(1000);
        yield;
      }
    }
  }
  rest(spans.length);
  worked(filled % 1000);
  yield;
  for (const { sums } of tally.values()) {
    for (let c = 1; c <= cols; c++) sums[c] += sums[c - 1];
    worked(cols);
    yield;
  }
  return tally;
}

// One lane's strips at a wider step, from its tally: each group shows the area with the most
// time in its columns (a tie going to the later), with that time; groups of one area in a row
// are one strip, from the first edge of its first group to the last edge of its last (on the
// grid of `edges`, like the bars); a group the lane has nothing in is empty. A generator: it counts a unit for each area of
// each group and pauses every chunk of them.
function* laneFromTally(tally, cols, edges) {
  const out = [];
  let done = 0;
  for (let k = 0; k + 1 < edges.length; k++) {
    const a = edges[k], b = edges[k + 1];
    let win = null, most = 0;
    for (const [area, held] of tally) {
      const ms = held.sums[b] - held.sums[a];
      if (ms > SAME_MS && ms >= most) {
        win = area;
        most = ms;
      }
    }
    done += tally.size;
    if (done >= 1000) {
      worked(done);
      done = 0;
      yield;
    }
    if (win === null) continue;
    const last = out.at(-1);
    if (last && last.area === win && last.to === k) {
      last.to = k + 1;
      last.ms += most;
    } else out.push({ area: win, ms: most, from: k, to: k + 1 });
  }
  worked(done + out.length);
  return out.map((s) => ({ x0: edges[s.from] / cols, x1: edges[s.to] / cols, area: s.area, ms: Math.round(s.ms) }));
}

// Point marks already one per 1 px column (`perColumn`), one per group of columns: the newest's
// fields, the counts summed.
function marksFromColumns(points, cols, edges) {
  const out = [];
  let at = -1;
  for (const p of points) {
    const k = edges.of[Math.min(cols - 1, Math.floor(p.x * cols))];
    if (k === at) out[out.length - 1] = { ...p, count: out.at(-1).count + p.count };
    else out.push(p);
    at = k;
  }
  return out;
}

// The room between each clash and the ones before it, in time order (`clashesPerColumn` joins
// two clashes with less room than a column): how many strips a step leaves is counted from
// these alone. A generator that pauses as it goes.
function* clashGaps(clashes) {
  const gaps = [];
  let reach = -Infinity;
  const sorted = yield* sortSteps(clashes, (a, b) => a.x0 - b.x0);
  for (let i = 0; i < sorted.length; i++) {
    const c = sorted[i];
    if (pauseAt(i)) yield;
    gaps.push(c.x0 - reach);
    reach = Math.max(reach, c.x1);
  }
  rest(sorted.length);
  return gaps;
}

// A row's activity at a wider step, from what its one layout kept (`l`): lane strips from the
// tallies, handoffs and messages one per group, clashes less than a group apart joined.
// With `count` only the units it would cost drawn (`activityUnits`). A generator (`laneFromTally`).
function* tracksFromTally(l, cols, edges, spanMs, count = false) {
  const groups = edges.length - 1;
  const lanes = [];
  for (let i = 0; i < l.lanes.length; i++) lanes.push({ sub: l.subs[i], spans: yield* laneFromTally(l.lanes[i], cols, edges) });
  // Handoffs and messages are one per px column at most: a piece each.
  worked(l.handoffs.length);
  const handoffs = marksFromColumns(l.handoffs, cols, edges);
  yield;
  worked(l.messages.length);
  const messages = marksFromColumns(l.messages, cols, edges);
  yield;
  if (count) {
    let strips = 0;
    for (let i = 0; i < l.gaps.length; i++) {
      if (pauseAt(i)) yield;
      if (l.gaps[i] >= 1 / groups) strips++;
    }
    rest(l.gaps.length);
    return lanes.reduce((n, lane) => n + lane.spans.length, 0) + strips + handoffs.length + messages.length + (l.moreLanes ? 1 : 0);
  }
  return { lanes, moreLanes: l.moreLanes, clashes: yield* clashesPerColumn(l.clashes, groups, spanMs), handoffs, messages };
}

// The areas with a lane span drawn, in the order of `areas`: at most LEGEND_MAX, the rest counted.
function legendOf(rows, areas) {
  const shown = new Set(rows.flatMap((r) => r.lanes.flatMap((l) => l.spans.map((s) => s.area))));
  const list = areas.filter((a) => shown.has(a));
  return { areas: list.slice(0, LEGEND_MAX), more: Math.max(0, list.length - LEGEND_MAX) };
}

// Each recorded key's last st line and where its recorded time ends, in one pass over the lines:
// Map<key, {last, end}>. A gone line ends it at its ts. A key whose last line is a status ends
// where history.js `segments` ends it at the next start: the record's last line before that
// start; with no start after it, the record's last line.
function* endsOf(lines) {
  const out = new Map();
  let open = new Set();
  let lastTs = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (pauseAt(i)) yield;
    if (l.t === "start") {
      for (const k of open) out.get(k).end = lastTs;
      open = new Set();
    } else if (l.t === "st") {
      out.set(l.k, { last: l, end: l.ts });
      if (l.to === null) open.delete(l.k);
      else open.add(l.k);
    }
    lastTs = l.ts;
  }
  rest(lines.length);
  for (const k of open) out.get(k).end = lastTs;
  return out;
}

// The share of the drawing limit kept for the status bars (with the tick lines and the now line):
// three quarters; the rest is the activity's (lane strips, clashes, handoff and message ticks).
export const BAR_SHARE = 3 / 4;

// The smallest step in [2, cols] whose `cost(step)` (a generator's result) fits `share`, by
// halving (step 1 is known not to fit); `cols` (one column per row) when none does.
function* smallestStep(cols, share, cost) {
  let lo = 1, hi = Math.max(2, cols);
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((yield* cost(mid)) <= share) hi = mid;
    else lo = mid;
  }
  return hi;
}

// The step a coarse layout draws every row at (layoutTimeline's `coarse`).
export const COARSE_STEP = 8;

// A view that would cost more than `limit` units (`drawUnits`) to draw is drawn in wider steps.
// The limit is shared: three quarters (BAR_SHARE) for the bars, the tick lines and the now line, a
// quarter for the activity; a share the 1 px layout leaves partly unused lends the rest to the
// other. The bars are drawn in wider steps only when they alone pass their share, and the
// activity only when it alone passes its own, each at its own step, the same for every row so
// rows stay comparable, the smallest that fits. Both come from tallies of what each row's one
// layout kept (`laid`: `barsFromTally`, `tracksFromTally`), never from the history again. A coarse row's
// `drawn` is the bars drawn; its `bars` stay the 1 px ones, so a bar's hover still gives the time
// each status really took. When even one column per row does not fit, the view is drawn at that,
// over the limit. forced: {bars, activity}, steps to draw at whatever they cost (for tests); at
// 1 the bars, lanes and marks are the 1 px ones.
// A generator: it pauses after each row of each step tried, and after each row drawn at the
// step found; a row counts a unit for each status, and each lane's area, of each group.
function* coarsen(model, cols, limit, laid, forced = {}) {
  let rows = drawnRows(model);
  const fixed = rows.length * (model.ticks.length + (model.nowShown ? 1 : 0));
  let barsAt1 = fixed, activityAt1 = 0;
  for (const r of rows) {
    barsAt1 += barUnits(r.bars);
    activityAt1 += activityUnits(r);
    worked(r.bars.length + r.lanes.length);
    yield;
  }
  if (forced.bars == null && forced.activity == null && barsAt1 + activityAt1 <= limit) return;
  const barBase = Math.round(limit * BAR_SHARE), activityBase = limit - barBase;
  const barShare = barBase + Math.max(0, activityBase - activityAt1);
  const activityShare = activityBase + Math.max(0, barBase - barsAt1);
  const spanMs = model.to - model.from;
  // One row's bars read from its tally at the groups of `edges`: what that counts.
  const barWork = (l, edges) => worked(l.track ? l.agents.reduce((n, ag) => n + edges.length * (ag.tally.size + 1), cols)
    : edges.length * (l.tally.size + 1));
  if (forced.bars != null || barsAt1 > barShare) {
    for (const r of rows) {
      const l = laid.get(r.key);
      if (!l.track) l.tally = yield* statusTally(l.pieces, model.from, model.to, cols);
      else for (const ag of l.agents) ag.tally ??= yield* statusTally(ag.pieces, model.from, model.to, cols);
    }
    const step = forced.bars ?? (yield* smallestStep(cols, barShare, function* cost(at) {
      const edges = groupEdges(cols, at);
      let n = fixed;
      for (const r of rows) {
        const l = laid.get(r.key);
        n += runUnits(runsOf(l, edges));
        barWork(l, edges);
        yield;
      }
      return n;
    }));
    const edges = groupEdges(cols, step);
    for (const r of rows) {
      const l = laid.get(r.key);
      r.drawn = step === 1 ? r.bars : l.track ? barsOfRuns(runsFromAgents(l, edges), cols, spanMs) : barsFromTally(l, cols, edges);
      if (step !== 1) barWork(l, edges);
      yield;
    }
    model.step = step;
  }
  if (forced.activity != null || activityAt1 > activityShare) {
    // A space's track has no activity.
    rows = rows.filter((r) => !r.track);
    for (const r of rows) {
      const l = laid.get(r.key);
      l.lanes = [];
      for (const spans of l.laneSpans) l.lanes.push(yield* areaTally(spans, cols));
      l.gaps = yield* clashGaps(l.clashes);
      yield;
    }
    const step = forced.activity ?? (yield* smallestStep(cols, activityShare, function* cost(at) {
      const edges = groupEdges(cols, at);
      let n = 0;
      for (const r of rows) {
        n += yield* tracksFromTally(laid.get(r.key), cols, edges, spanMs, true);
        yield;
      }
      return n;
    }));
    const edges = groupEdges(cols, step);
    for (const r of rows) {
      const l = laid.get(r.key);
      Object.assign(r, step === 1 ? { clashes: yield* clashesPerColumn(l.clashes, cols, spanMs) } : yield* tracksFromTally(l, cols, edges, spanMs));
      yield;
    }
    model.activityStep = step;
  }
}

// The rows, bars and ticks of the window `props.window` (or of `range`) for `items`.
// Options:
//   merge: (segs, fromMs, toMs) -> segs, to lay other segments (a provider's) over the
//     recorded ones before the bars are built; it may give a generator that pauses as it goes
//     (inbox.js `mergeSegmentsSteps`);
//   tracks: {lanes, clashList, handoffList, msgList, areas} (tracks.js `liveTracks`). Each row
//     gets {lanes, moreLanes, clashes, handoffs, messages}: spans {x0, x1, area, ms}, clashes
//     {x0, x1, area, other, ms}, handoffs {x, count, area, from} and messages {x, count, type,
//     to}, merged per column of a track `columns` wide; the model gets `areas` (for colours)
//     and `legend`;
//   known: every agent the View knows, to name a clash's other agent when its row is not drawn;
//   columns: the track's width in columns (DEFAULT_COLUMNS), or a function that gives it from
//     the names of the rows drawn ([{tab, sub}] in order, closed rows included): asked once,
//     before any bar is built;
//   spaces: Herdr's spaces in its order, [{id, name}]: each is a group, in that order, even with
//     no agents ({empty: true}); then any space an item is in that the list lacks. Without it
//     the groups are the spaces the items are in, in item order. Every group of a space has
//     `number` (1, 2, 3, ... in order), `marks` {blocked, done} and `summary` (needText), counting
//     its live agents;
//   collapsed: the space ids whose rows are folded into their row (groupBy "space" only): such a
//     group, when it has live agents, is {..., rows: [], collapsed: true, track}; its rows are
//     not laid out, and `track` is one row for the space (`urgentCells`);
//   range: {from, to}, a stretch picked by dragging, laid out instead of the window, with its
//     own ticks (tickStepFor);
//   stitched: Map<live key, recorded keys oldest first> (history.js `predecessors`): a row shows
//     those keys' recorded segments (Herdr's own, never a provider's) before its own, each cut
//     where the next one's begin. A closed head (`predecessors` with `closed`) takes its keys
//     the same way;
//   limit: the rectangle units the drawing may use (RECT_LIMIT, `coarsen`); step and
//     activityStep: steps for the bars and the activity to draw at whatever they cost, for tests
//     (null: the smallest that fits each one's share);
//   coarse: a cheaper layout for a history too large for the full one: every row's bars at
//     COARSE_STEP from its tally alone (they are also its `bars`, so a hover reads a group's
//     time), and no activity.
// Closed agents: a recorded key that is not live (in `items` or `known`), not a sub-agent by its
// last line and not taken into a chain by `stitched` gets a row when its segments (with its
// chain's) hold a status, not a gap, inside what is laid out. The row is {closed: true, tip}, its
// name and label from its last line; nothing is laid out after its end (endsOf), and the column
// at now never shows its status. It goes in the space its last line names (matched by name),
// after that space's live rows, newest end first; a space with only closed rows is a group
// {closedOnly: true, space: "closed:<name>"} after the others, folded like a space under that
// key (no rows, no track); with groupBy "none", after every live row. A folded space
// lays out none of them, and its marks, summary and track count only live agents.
// `heads` are the names the track's width was measured from (`columns`): every space's heading
// and every agent's name, folded or not, so folding moves no track.
// `nowShown` says whether now lies inside what is laid out. `edges` names a range's start and end
// as the pointer's time reads them ([start, end], `pointerLabel`), null for a window.
// `layoutTimelineSteps` is the same as a generator that pauses as it goes: after each pass over
// the lines' chunks, after each row laid out, and after each row of each step tried.
// A space's mark, as Herdr's own spaces list draws it: its name's leading emoji whole, else its
// first character upper-cased, else "?".
const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;
export function spaceLetter(name) {
  if (typeof name !== "string") return "?";
  return EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?");
}

// A space's colour, as Herdr's spaces list keeps it: the shared value `space.colors`, {space id:
// a palette token or "#rrggbb"}. A space without one takes the palette colour least used by the
// others (the first on a tie); a space named "~" (home) is given none and shows the first. The
// palette's tokens are filled with these colours (a token outside it with the theme's own).
export const SPACE_COLORS_KEY = "space.colors";
export const MARK_PALETTE = Object.freeze(["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"]);
const MARK_HEX = Object.freeze({ ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" });
const HOME = "~";
export const markFill = (color, t) => (typeof color === "string" && color.startsWith("#") ? color : MARK_HEX[color] ?? t?.[color] ?? MARK_HEX[MARK_PALETTE[0]]);

// The least-used palette colour among `taken` (colours), the first on a tie, avoiding `avoid`
// (the colours of the spaces with the same letter) while any other is left.
function leastUsed(taken, avoid = new Set()) {
  const uses = (c) => taken.filter((v) => v === c).length;
  const open = MARK_PALETTE.filter((c) => !avoid.has(c));
  return (open.length ? open : MARK_PALETTE).reduce((best, c) => (uses(c) < uses(best) ? c : best));
}

// The colours to keep for Herdr's spaces (`spaces`, [{id, name}]) from the stored ones: those of
// spaces still listed, and one for each listed space without one but "~" (`leastUsed`, away
// from its letter's colours). -> the new value, or null when it is the stored one, and always
// null while Herdr lists no space (a moment at start-up must not drop every colour).
export function assignColors(spaces, stored) {
  if (!spaces?.length) return null;
  const ids = new Set((spaces ?? []).map((sp) => sp.id));
  const all = stored && typeof stored === "object" ? stored : {};
  const kept = Object.fromEntries(Object.entries(all).filter(([id, c]) => ids.has(id) && typeof c === "string"));
  let changed = Object.keys(kept).length !== Object.keys(all).length;
  for (const sp of spaces ?? []) {
    if (kept[sp.id] || sp.name === HOME) continue;
    const letter = spaceLetter(sp.name);
    const avoid = new Set((spaces ?? []).filter((o) => o.id !== sp.id && kept[o.id] && spaceLetter(o.name) === letter).map((o) => kept[o.id]));
    kept[sp.id] = leastUsed(Object.values(kept), avoid);
    changed = true;
  }
  return changed ? kept : null;
}

// Each space's mark, the one source for the list's squares and the status header's rim: Herdr's
// spaces (`spaces`, [{id, name}]) in its order, then any space an item is in that the list lacks
// (named by the item's `spaceName`), in item order. Its letter (`spaceLetter`) and its colour:
// the stored one (`stored`, the shared `space.colors`), or for a listed space without one the one
// `assignColors` gives it (as it will be stored), else for "~" the palette's first, else, for a
// space Herdr does not list, as Herdr would give it (`leastUsed`, not stored). Two spaces with one letter never share a
// colour: the later takes the next palette colour its letter has not used.
// -> Map<space id, {letter, color}>.
export function spaceMarks(spaces, items = [], stored = {}) {
  // A listed space without a colour yet is shown in the one it will be given and kept.
  const kept = assignColors(spaces, stored) ?? stored ?? {};
  const named = new Map();
  for (const sp of spaces ?? []) if (!named.has(sp.id)) named.set(sp.id, sp.name);
  for (const it of items) if (!named.has(it.space)) named.set(it.space, it.spaceName);
  const marks = new Map();
  const colors = [];
  for (const [id, name] of named) {
    const letter = spaceLetter(name);
    const own = typeof kept[id] === "string" ? kept[id] : null;
    const same = new Set([...marks.values()].filter((m) => m.letter === letter).map((m) => m.color));
    let color = own ?? (name === HOME ? MARK_PALETTE[0] : leastUsed(colors, same));
    if (same.has(color)) {
      const from = Math.max(0, MARK_PALETTE.indexOf(color));
      color = [1, 2, 3, 4, 5].map((k) => MARK_PALETTE[(from + k) % MARK_PALETTE.length]).find((c) => !same.has(c)) ?? color;
    }
    colors.push(color);
    marks.set(id, { letter, color });
  }
  return marks;
}

// Each space's number, in the order of the list: Herdr's
// spaces (`spaces`, [{id}]) in its order, then any space an item is in that the list lacks, in
// item order, numbered 1, 2, 3. -> Map<space id, number>.
export function spaceNumbers(spaces, items = []) {
  const numbers = new Map();
  const add = (id) => {
    if (!numbers.has(id)) numbers.set(id, numbers.size + 1);
  };
  for (const sp of spaces ?? []) add(sp.id);
  for (const it of items) add(it.space);
  return numbers;
}

// A model laid out from an older list of Herdr's spaces, brought up to `spaces` ([{id, name}]) at
// once, until the next build lays it out again: each listed space in that order under its name
// now, a new one as a bare group, a space no longer listed dropped unless it still has rows or a
// track, all numbered again. A model with no space headings (groupBy none) is kept as it is.
export function respaced(model, spaces) {
  // groupBy none: one group with no space, which no closed-only group is (its space is "closed:<name>").
  if (!spaces?.length || model.groups.some((g) => g.space === "" && !g.closedOnly)) return model;
  const byId = new Map(model.groups.filter((g) => !g.closedOnly).map((g) => [g.space, g]));
  const ids = new Set(spaces.map((sp) => sp.id));
  const listed = spaces.map((sp) => {
    const g = byId.get(sp.id);
    if (!g) return { space: sp.id, name: sp.name, marks: { blocked: 0, done: 0 }, summary: needText([]), empty: true, rows: [] };
    return g.track ? { ...g, name: sp.name, track: { ...g.track, tab: sp.name } } : { ...g, name: sp.name };
  });
  const rest = model.groups.filter((g) => !g.closedOnly && !ids.has(g.space) && (g.rows.length || g.track));
  const numbers = spaceNumbers(spaces, rest);
  const numbered = [...listed, ...rest].map((g) => ({ ...g, number: numbers.get(g.space) }));
  const groups = [...numbered, ...model.groups.filter((g) => g.closedOnly)];
  // The same spaces under the same names: the model as it is.
  const same = groups.length === model.groups.length && groups.every((g, i) => g.space === model.groups[i].space && g.name === model.groups[i].name);
  if (same) return model;
  // The names measured (`heads`), each space's heading and its agents', follow the groups.
  const under = new Map();
  let at = null;
  for (const h of model.heads ?? []) {
    if (h.track && h.space !== undefined) under.set(at = h.space, []);
    else under.get(at)?.push(h);
  }
  const heads = model.heads ? groups.flatMap((g) => [...(g.name ? [{ tab: g.name, sub: false, track: true, space: g.space }] : []), ...(under.get(g.space) ?? [])]) : undefined;
  return { ...model, groups, heads };
}

// The model with each open space's terminals that are not agents (model.js `toTerminals`, all of
// them in Herdr's order) as plain rows, at once and outside any build: {key, tab: its name, plain:
// true, pane, tabId, space} with no bars and no activity. A terminal is plain only while its pane
// reports no agent status and the model draws no live row for it, by its key or by its pane
// (`paneOf`: a live row's key to its agent's pane, where Herdr gives one): a terminal is never
// both. One whose agent the model does not have yet is in neither until a build lays the agent's
// row out; an agent's row stays until a build drops it. A closed row for a terminal still there
// is left out. A row that is a child (a pane-less sub-agent, or a key in `children`: an agent with
// a pane of its own started by another) follows its parent and places nothing: each plain row goes
// before the first parent row (a row that is not a child) whose pane comes after it, so before
// that row's whole block, else after the space's live rows, before its closed ones. A folded space
// gets none. A space with no live agents but terminals is no longer `empty`: open, it has the
// rows; folded (`folds.has`, the fold now), {collapsed: true, rows: []} and no track. Marks,
// summaries and the measured names stay as they are. A model with no space headings (groupBy none)
// is kept as it is.
export function withTerminals(model, terms, folds, { children = new Set(), paneOf = new Map() } = {}) {
  if (!terms?.length || model.groups.some((g) => g.space === "" && !g.closedOnly)) return model;
  const liveKeys = new Set(), livePanes = new Set();
  for (const g of model.groups) {
    for (const r of g.rows) {
      if (r.closed) continue;
      liveKeys.add(r.key);
      if (paneOf.has(r.key)) livePanes.add(paneOf.get(r.key));
    }
  }
  const at = new Map(terms.map((t, i) => [t.key, i]));
  const atPane = new Map(terms.map((t, i) => [t.pane, i]));
  const placeOf = (key) => at.get(key) ?? (paneOf.has(key) ? atPane.get(paneOf.get(key)) : undefined);
  const bySpace = new Map();
  terms.forEach((t, i) => {
    if (t.agent || liveKeys.has(t.key) || livePanes.has(t.pane)) return;
    if (!bySpace.has(t.space)) bySpace.set(t.space, []);
    bySpace.get(t.space).push({ i, row: { key: t.key, tab: t.name, sub: false, plain: true, pane: t.pane, tabId: t.tab, space: t.space } });
  });
  // A terminal's row under its space drops the space's name too (`underSpace`), unless it would
  // then read as another row of the space does.
  for (const g of model.groups) {
    const mine = bySpace.get(g.space);
    if (!mine || g.closedOnly) continue;
    const short = underSpace(g.name, mine.map((m) => m.row.tab));
    const taken = new Set(g.rows.map((r) => r.tab));
    mine.forEach((m, i) => {
      if (!taken.has(short[i]) || short[i] === m.row.tab) m.row = { ...m.row, tab: short[i] };
    });
  }
  let changed = false;
  const groups = model.groups.map((g) => {
    const rows = g.rows.filter((r) => !(r.closed && at.has(r.key)));
    const mine = g.closedOnly ? [] : bySpace.get(g.space) ?? [];
    if (!mine.length || g.collapsed) {
      if (rows.length === g.rows.length) return g;
      changed = true;
      return { ...g, rows };
    }
    changed = true;
    if (g.empty && folds?.has(g.space)) return { ...g, empty: false, collapsed: true, rows: [] };
    const out = [];
    let next = 0;
    for (const r of rows) {
      const here = !r.closed && !r.sub && !children.has(r.key) ? placeOf(r.key) : undefined;
      if (here !== undefined) while (next < mine.length && mine[next].i < here) out.push(mine[next++].row);
      if (r.closed) while (next < mine.length) out.push(mine[next++].row);
      out.push(r);
    }
    while (next < mine.length) out.push(mine[next++].row);
    return { ...g, empty: false, rows: out };
  });
  return changed ? { ...model, groups } : model;
}

export const layoutTimeline = (...args) => finish(layoutTimelineSteps(...args));
export function* layoutTimelineSteps(lines, items, props, nowMs, {
  merge, tracks = {}, known = [], columns = DEFAULT_COLUMNS, collapsed = new Set(), range = null, stitched = new Map(),
  limit = RECT_LIMIT, step = null, activityStep = null, coarse = false, spaces = null,
} = {}) {
  const name = props.window;
  const from = range ? range.from : windowStart(name, nowMs);
  const to = range ? range.to : nowMs;
  const recorded = yield* segmentsSteps(lines, from, to, nowMs);
  let segs = recorded;
  if (merge) {
    const merged = merge(recorded, from, to);
    segs = typeof merged?.next === "function" ? yield* merged : merged;
    yield;
  }
  const byNone = props.groupBy === "none";
  const nameFor = (it) => rowName(it, props.groupBy);
  const names = new Map([...known, ...items].map((it) => [it.key, nameFor(it)]));
  const nameOf = (key) => names.get(key) ?? SOMEONE;
  let cols; // the track's width in columns, once the drawn rows are known

  // A row's segments: its own, after those of the keys it was restarted from.
  const earliest = (list, t) => list.reduce((m, s) => Math.min(m, s.from), t);
  const segsOf = (key, until = Infinity) => {
    let out = segs.get(key) ?? [];
    if (until !== Infinity) out = out.filter((s) => s.from < until).map((s) => (s.to > until ? { ...s, to: until } : s));
    let cut = earliest(out, Infinity);
    for (const k of [...(stitched.get(key) ?? [])].reverse()) {
      const mine = (recorded.get(k) ?? []).filter((s) => s.from < cut).map((s) => (s.to > cut ? { ...s, to: cut } : s));
      out = [...mine, ...out];
      cut = earliest(mine, cut);
    }
    return out;
  };

  // What each row's one layout keeps for wider steps, by key (its pieces and its lanes' spans
  // placed; `coarsen` tallies them per column, once, when a wider step is needed), and how many
  // rows were laid out from their segments.
  const laid = new Map();
  let layouts = 0;
  const indexed = coarse ? null : yield* indexTracks(tracks);
  const none = { lanes: [], moreLanes: 0, clashes: [], handoffs: [], messages: [] };
  // One row: `head` its fields before the bars, `segsOf()` its segments, laid end to end up to
  // `until` (a closed agent's end), `nowShown` whether its last column is the one at now. It
  // pauses between its stages (the pieces, the tally, the bars, each lane) and inside them.
  const lay = function* layRow(head, rowSegs, nowShown, until) {
    const pieces = piecesFor(rowSegs, from, to, until);
    worked(2 * (rowSegs?.length ?? 0) + pieces.length);
    yield;
    const l = { pieces, present: nowShown ? pieces.at(-1)?.status ?? null : null, endX: (Math.min(to, until) - from) / (to - from) };
    laid.set(head.key, l);
    if (coarse) {
      l.tally = yield* statusTally(pieces, from, to, cols);
      const edges = groupEdges(cols, COARSE_STEP);
      worked(edges.length * (l.tally.size + 1));
      return { ...head, bars: barsFromTally(l, cols, edges), ...none };
    }
    layouts++;
    const bars = yield* barsAt(pieces, from, to, cols, nowShown, until);
    yield;
    const inputs = yield* trackInputs(head.key, indexed, from, to, nameOf);
    const row = { ...head, bars, ...(yield* tracksAt(inputs, cols)) };
    const drawn = inputs.lanes.filter((lane) => lane.spans.length).slice(0, MAX_LANES);
    Object.assign(l, {
      laneSpans: drawn.map((lane) => lane.spans), subs: drawn.map((lane) => lane.sub), moreLanes: row.moreLanes,
      clashes: inputs.clashes, handoffs: row.handoffs, messages: row.messages,
    });
    return row;
  };
  // The name a row draws: under a space's row, without the space's name (`underSpace`).
  const shown = new Map();
  const rowOf = (it) => lay({ key: it.key, tab: shown.get(it.key) ?? nameFor(it), sub: it.sub, status: it.status }, segsOf(it.key), to >= nowMs, to);

  // A folded space's one track, from what its live agents' rows would show (`urgentCells`):
  // {key: "space:<id>", tab: its name, track: true, bars}, with no activity.
  const spaceTrack = function* spaceTrack(g, its) {
    const nowShown = to >= nowMs;
    const key = `space:${g.space}`;
    const l = { track: true, nowShown, agents: [] };
    laid.set(key, l);
    const lists = [];
    for (const it of its) {
      const segsHere = segsOf(it.key);
      const pieces = piecesFor(segsHere, from, to, to);
      worked(2 * segsHere.length + pieces.length);
      yield;
      const ag = { pieces, present: nowShown ? pieces.at(-1)?.status ?? null : null };
      l.agents.push(ag);
      // Coarse: its tally, read at the coarse groups. Else its bars at 1 px; a tally only when a
      // wider step is needed (`coarsen`).
      if (coarse) ag.tally = yield* statusTally(pieces, from, to, cols);
      else lists.push(withCurrent(cellsOfBars(yield* barsAt(pieces, from, to, cols, nowShown), cols), ag.present));
      worked(cols);
      yield;
    }
    if (coarse) {
      const edges = groupEdges(cols, COARSE_STEP);
      worked(l.agents.reduce((n, ag) => n + edges.length * (ag.tally.size + 1), cols));
      return { key, tab: g.name, sub: false, track: true, bars: barsOfRuns(runsFromAgents(l, edges), cols, to - from), ...none };
    }
    Object.assign(l, yield* urgentCells(lists, cols));
    worked(cols);
    return { key, tab: g.name, sub: false, track: true, bars: barsOfRuns(runsFromCells(l), cols, to - from), ...none };
  };

  // Closed agents with a status inside what is laid out, newest end first.
  const live = new Set([...known, ...items].map((it) => it.key));
  const taken = new Set([...stitched.values()].flat());
  const closed = [];
  for (const [key, { last, end }] of yield* endsOf(lines)) {
    if (live.has(key) || taken.has(key) || last.sub) continue;
    const own = segsOf(key, end);
    worked(own.length);
    yield;
    if (own.some((s) => s.status !== "gap")) closed.push({ key, last, end, segs: own });
  }
  closed.sort((a, b) => b.end - a.end || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const closedTab = (c) => nameFor({ spaceName: c.last.space, tab: c.last.tab || c.last.app || SOMEONE });
  const closedRowOf = (c) => {
    const tab = closedTab(c);
    return lay({ key: c.key, tab: shown.get(c.key) ?? tab, sub: false, closed: true, tip: closedTip(tab, nowMs - c.end) }, c.segs, false, c.end);
  };

  // The groups with their rows as {it} (live) or {c} (closed) first: the track's width may
  // depend on the names drawn; then each row is laid out.
  const asRows = (its, cs) => [...orderRows(its).map((it) => ({ it })), ...cs.map((c) => ({ c }))];
  let groups;
  if (byNone) {
    groups = [{ space: "", name: "", rows: asRows(items, closed) }];
  } else {
    // Herdr's spaces in its order, each listed even with no agents; then any space an item is in
    // that the list does not have (yet), in item order.
    const bySpace = new Map();
    const spaceOf = (id, name) => {
      if (!bySpace.has(id)) bySpace.set(id, { name, items: [], closed: [] });
      return bySpace.get(id);
    };
    for (const sp of spaces ?? []) spaceOf(sp.id, sp.name);
    for (const it of items) spaceOf(it.space, it.spaceName).items.push(it);
    // Matched by name, as the restart rule matches; a name no space has is a group of its own.
    const byName = new Map();
    for (const g of bySpace.values()) if (!byName.has(g.name)) byName.set(g.name, g);
    const closedOnly = new Map();
    for (const c of closed) {
      const name = c.last.space ?? "";
      const g = byName.get(name);
      if (g) g.closed.push(c);
      else {
        if (!closedOnly.has(name)) closedOnly.set(name, []);
        closedOnly.get(name).push(c);
      }
    }
    const marksOf = (its) => ({ blocked: its.filter((it) => it.status === "blocked").length, done: its.filter((it) => it.status === "done").length });
    const numbers = spaceNumbers(spaces, items);
    groups = [...bySpace].map(([space, g]) => {
      const head = { space, name: g.name, number: numbers.get(space), marks: marksOf(g.items), summary: needText(g.items) };
      if (!g.items.length) return { ...head, empty: true, rows: asRows([], g.closed) };
      if (folded(space, props.groupBy, collapsed)) return { ...head, rows: [], collapsed: true, folds: orderRows(g.items), hidden: asRows(g.items, g.closed) };
      return { ...head, rows: asRows(g.items, g.closed) };
    });
    // A space known only from its closed agents folds under a key of its own.
    for (const [name, list] of closedOnly) {
      const space = `closed:${name}`;
      groups.push(folded(space, props.groupBy, collapsed)
        ? { space, name, rows: [], collapsed: true, closedOnly: true, hidden: asRows([], list) }
        : { space, name, rows: asRows([], list), closedOnly: true });
    }
  }
  // Under a space's row each row's name without the space's, decided over all its rows, live and
  // closed, folded or not.
  if (!byNone) {
    for (const g of groups) {
      const all = g.hidden ?? g.rows;
      const names = underSpace(g.name, all.map((r) => (r.it ? nameFor(r.it) : closedTab(r.c))));
      all.forEach((r, i) => shown.set(r.it ? r.it.key : r.c.key, names[i]));
    }
  }
  // The name column holds every space's heading and every agent's name as drawn, live and
  // closed, folded or not, so folding moves no track.
  const heads = groups.flatMap((g) => [
    ...(g.name ? [{ tab: g.name, sub: false, track: true, space: g.space }] : []),
    ...(g.hidden ?? g.rows).map((r) => (r.it ? { tab: shown.get(r.it.key) ?? nameFor(r.it), sub: r.it.sub } : { tab: shown.get(r.c.key) ?? closedTab(r.c), sub: false })),
  ]);
  cols = Math.max(1, Math.floor(typeof columns === "function" ? columns(heads) : columns));
  for (const g of groups) {
    if (g.folds) {
      g.track = yield* spaceTrack(g, g.folds);
      delete g.folds;
    }
    delete g.hidden;
    const rows = [];
    for (const r of g.rows) {
      rows.push(yield* (r.it ? rowOf(r.it) : closedRowOf(r.c)));
      yield;
    }
    g.rows = rows;
  }
  const areas = coarse ? [] : tracks.areas ?? [];
  const ticks = range ? rangeTicks(from, to) : windowTicks(name, from, to);
  const model = {
    from, to, nowShown: to >= nowMs, ticks, groups, areas, legend: legendOf(groups.flatMap((g) => g.rows), areas), heads,
    edges: range ? [pointerLabel(from, to - from), pointerLabel(to, to - from)] : null,
    // The bars' and the activity's steps in track px per column (`coarsen`), and how many rows
    // were laid out from their segments (one each, whatever the steps): for the tests and the
    // docs; nothing draws from them.
    step: coarse ? COARSE_STEP : 1, activityStep: 1, layouts,
  };
  if (coarse) return model;
  yield* coarsen(model, cols, limit, laid, { bars: step, activity: activityStep });
  if (model.activityStep !== 1) model.legend = legendOf(groups.flatMap((g) => g.rows), areas);
  return model;
}
