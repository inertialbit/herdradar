// Draws the timeline: a header with the window buttons, tick times and lines, a row for every
// space (a control that goes there, a chevron that folds it, its marks, a folded space's one
// track) and one row per agent under an open space, calm bars (only a blocked or done span reaching now in full colour
// and height), a thin line for time nobody recorded, and a line at now. A provider's activity
// and comms sit on the rows: thin area lanes under a bar, clashes outlined, handoffs and
// messages as ticks, and a legend under the rows. The header's title collapses the timeline to that one line. Wired to the View, a
// line under the pointer reads out the time, and a drag across the track picks a stretch.
// Positions come from timeline.js.
import { div, svg } from "gpui-kit";
import { icon, STATUS_ICON } from "./icons.js";
import { alpha, keepPress, pressable, RING_PX, statusColor } from "./draw-radar.js";
import { textPx } from "./labels.js";
import { areaColors, clampRange, drawnRows, placeEdgeLabels, placePointerLabel, pointerLabel, timeAt, TICK_LABEL_W , markFill, spaceMarks } from "./timeline.js";
import { backTo, duration, MORE_ROWS, NEW_SPACE, WINDOW_NAMES } from "./words.js";

// The name column fits the longest name, up to a cap; a longer name is cut with an ellipsis.
const LABEL_MAX_W = 96;
const LABEL_MAX_W_LARGE = 160;
const LABEL_MIN_W = 24;
const NAME_FONT_PX = 13;
const SUB_INDENT = 8;
// The rows under a space's row sit this far in, their lead lane and name; the name column is
// that much wider, so their tracks start where the space rows' do.
const ROW_INDENT = 8;
const PAD_X = 8;
const HEADER_H = 24;
const AXIS_H = 14;
// An agent's row and a space's row, Herdr's own list metrics: 24 px and 30 px high, 13 px names,
// rounded corners under the hover.
const ROW_H = 24;
const SPACE_ROW_H = 30;
const ROW_RADIUS = 6;
// Before the name column: a space row's chevron, an agent row's status glyph (blocked and done
// only, each its own silhouette), in a lane this wide.
const LEAD_W = 20;
const GLYPH_PX = 12;
// After the track: an agent's wait, a space's marks, in a column this wide, 11 px semibold.
const END_W = 44;
const END_FONT_PX = 11;
const MARK_GLYPH_PX = 10;
// A space's mark: its letter, 9.5 px bold white, on a 16 px square rounded 4.5 px in its colour.
const CHIP_PX = 16;
const CHIP_GAP = 6;
const CHIP_FONT_PX = 9.5;
const CHIP_RADIUS = 4.5;
const MARK_TEXT = "#ffffff";
const CHEVRON_FONT_PX = 9;
// The focused agent's row: an edge this wide at its left, in the accent colour.
const EDGE_W = 2;
const BAR_H = 10;
// A tick line on the axis: 1 px wide, this tall, at the axis's foot, in the border colour at 60%.
const AXIS_TICK_H = 3;
// How each bar looks, by its status, as [theme role, opacity, height in px]: only a blocked or
// done span that reaches now (`current`) has its status colour in full and the band's full
// height; the past fades and thins; working and idle, which need nothing, are neutral threads;
// a gap is no fill, only a 1 px line in the border colour. Height carries the meaning as well
// as colour. A status with no entry (unknown) looks like working, in its own colour.
const BAR_LOOKS = {
  blocked: { current: ["blocked", 1, BAR_H], past: ["blocked", 0.4, 6] },
  done: { current: ["done", 1, BAR_H], past: ["done", 0.4, 4] },
  working: ["muted", 0.35, 4],
  idle: ["dim", 0.35, 2],
  gap: ["border", 1, 1],
};
const OTHER_LOOK = [null, 0.35, 4];
// A blocked or done span reaching now is drawn at least this wide, so a fresh one can be found:
// it keeps its right edge and grows to the left, over the bars before it.
const CURRENT_MIN_W = 3;
const TICK_FONT_PX = 9;
// The least room between two times written on the axis (timeline.js keeps tick labels as far apart).
const AXIS_GAP_PX = 4;
// Under the bar: one strip per lane, LANE_H tall and LANE_GAP apart; above it, message ticks.
const LANE_H = 4;
const LANE_GAP = 1;
const MSG_H = 6;
const TICK_W = 2;
const CLASH_H = 2;
const MORE_FONT_PX = 9;
const LEGEND_FONT_PX = 10;
const SWATCH = 8;
const SWATCH_GAP = 3;
const WINDOWS = Object.entries(WINDOW_NAMES);
// A header button's padding either side.
const BUTTON_PX = 6;
// A picked stretch is a band in the accent colour at this opacity.
const BAND_ALPHA = 0.2;
// The away line's stretch, while the line rests, is a band in the foreground colour at this
// opacity, with 1 px edge lines in it at the second: faint and neutral, apart from the drag's.
const MARK_ALPHA = 0.06;
const MARK_EDGE_ALPHA = 0.35;
const MARK_MIN_PX = 3;
// A band that would cover more than this share of what is shown is not drawn: a timeline lighter
// almost everywhere marks nothing (and a stretch reaching to the return never quite reaches the
// view's right edge once now has moved on).
const MARK_MAX_SHARE = 0.8;

function windowButton(id, text, on, t, onWindow, pad = BUTTON_PX) {
  return keepPress(div().id(`window:${id}`)).flex_none().px(pad).h(16).rounded(4).flex().items_center()
    .cursor_pointer().text_size(10)
    .bg(on ? t.selected : t.surface).text_color(on ? t.foreground : t.muted)
    .hover((s) => s.bg(t.hover))
    .on_click((_e, cx) => onWindow(id, cx))
    .child(text);
}

// The title as a control: a click or Enter collapses or expands the timeline. Its focus ring sits
// in a margin as deep, so the title takes the room it took without one.
function toggleEl(collapsed, t, onToggle, focus) {
  const r = focus ? RING_PX : 0;
  // It clips, with an ellipsis, before any control after it gives up a px (`headerFit`).
  const el = div().id("timeline-toggle").flex_initial().min_w(0).overflow_hidden().m(-r).flex().flex_row().items_center().gap(4)
    .text_size(11).text_color(t.muted).hover((s) => s.text_color(t.foreground))
    .child(div().flex_none().child(collapsed ? "▸" : "▾"))
    .child(div().min_w(0).overflow_hidden().whitespace_nowrap().text_ellipsis().child("timeline"));
  return pressable(el, "timeline", (_key, _local, cx) => onToggle(cx), { focus, ring: t });
}

// While zoomed: the way back, named for the window it returns to ("back to today"), highlighted
// as the shown window would be; a click or Enter goes back.
function zoomOutEl(windowName, t, zoom) {
  const tip = backTo(windowName);
  const r = zoom.focus ? RING_PX : 0;
  const el = div().id("zoom-out").tooltip(tip).accessibility_label(tip).flex_none().px(BUTTON_PX - r).h(16).rounded(4).flex().items_center()
    .text_size(10).bg(t.selected).text_color(t.foreground).hover((s) => s.bg(t.hover))
    .child(tip);
  return pressable(el, "zoom-out", (_key, _place, cx) => zoom.onZoomOut(cx), { focus: zoom.focus, ring: t });
}

// The new-space button (the `newSpace` prop): a plain 16 px "+" right after the title, with no
// chip at rest (it makes a space; it picks no window), highlighted under the pointer; a click or
// Enter makes a new space (`newSpace.onNewSpace`). Its press is its own, so no drag starts.
const NEW_SPACE_PX = 16;
const TITLE_GAP_PX = 4;
function newSpaceEl(t, newSpace) {
  const el = div().id("space-new").tooltip(NEW_SPACE).accessibility_label(NEW_SPACE).flex_none().w(NEW_SPACE_PX).h(16).rounded(4)
    .flex().items_center().justify_center().text_size(13).text_color(t.muted)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .child("+");
  return pressable(el, "space-new", (_key, _place, cx) => newSpace.onNewSpace(cx), { focus: newSpace.focus, ring: t });
}

// What the header gives up, in this order, so its controls stay whole and inside from 240 px:
// first the title's width (it clips), then the history icon, then half of each window button's
// side padding. By the mod's text estimate (`textPx`), which is wider than Herdr draws. The
// header's parts are 4 px apart. -> {icon, pad}.
const HEADER_GAP_PX = 4;
const HEADER_ICON_PX = 12;
const TIGHT_BUTTON_PX = 3;
export function headerFit(width, { collapsed = false, zoom = null, newSpace = null, windowName = "today" } = {}) {
  const need = (pad, icon) => {
    const controls = collapsed ? [] : zoom ? [2 * BUTTON_PX + textPx(backTo(windowName), 10)]
      : WINDOWS.map(([, text]) => 2 * pad + textPx(text, 10));
    return 2 * PAD_X + (icon ? HEADER_ICON_PX + HEADER_GAP_PX : 0) + (newSpace ? NEW_SPACE_PX + TITLE_GAP_PX : 0)
      + controls.reduce((a, b) => a + b, 0) + HEADER_GAP_PX * controls.length;
  };
  if (need(BUTTON_PX, true) <= width) return { icon: true, pad: BUTTON_PX };
  if (need(BUTTON_PX, false) <= width) return { icon: false, pad: BUTTON_PX };
  return { icon: false, pad: TIGHT_BUTTON_PX };
}

// With rows below the list's bottom edge (`more`), the rows' area in a box that also holds a
// small dim mark pinned at its bottom, on the chrome colour, taking no press; else the area alone.
function moreEl(rows, more, t) {
  if (!more) return rows;
  return div().relative().flex().flex_col().flex_1().min_h(0).child(rows)
    .child(div().id("timeline-more").absolute().left(0).right(0).bottom(0).h(MORE_H).flex().justify_center()
      .child(div().px(6).h(MORE_H).rounded(4).bg(t.chrome).flex().items_center().text_size(9).text_color(t.dim).child(MORE_ROWS)));
}
export const MORE_H = 12;

// The header: the icon, then the title (the toggle, then the new-space button when there is one,
// then the summary when collapsed) taking the free width and clipping first, then when expanded
// the window buttons together at the right, or only the way back while zoomed (all six do not fit
// a column). Takes drawTimeline's own options.
function headerEl(t, width, { windowName, onWindow, collapsed, summary, onToggle, toggleFocus, zoom, newSpace }) {
  const fit = headerFit(width, { collapsed, zoom, newSpace, windowName });
  let title = div().flex_1().min_w(0).overflow_hidden().flex().flex_row().items_center().gap(TITLE_GAP_PX)
    .child(toggleEl(collapsed, t, onToggle, toggleFocus));
  if (newSpace) title = title.child(newSpaceEl(t, newSpace));
  if (collapsed) {
    title = title.child(div().flex_1().min_w(0).overflow_hidden().whitespace_nowrap().text_ellipsis()
      .text_size(11).text_color(t.dim).child(summary));
  }
  return div().flex().flex_row().items_center().gap(HEADER_GAP_PX).px(PAD_X).h(HEADER_H).flex_none()
    .children(fit.icon ? [svg(icon("history")).size(HEADER_ICON_PX).flex_none().text_color(t.muted)] : [])
    .child(title)
    .children(collapsed ? [] : zoom ? [zoomOutEl(windowName, t, zoom)]
      : WINDOWS.map(([id, text]) => windowButton(id, text, id === windowName, t, onWindow, fit.pad)));
}

const xOf = (ts, model, trackW) => ((ts - model.from) / (model.to - model.from)) * trackW;
// A place on the track in whole px: every edge the track draws (bars, tick lines, strips, marks,
// the away band, the hover box) is rounded the same way, so boxes that meet share a whole-px
// edge and nothing sits half a pixel off another.
const pxOf = (x) => Math.round(x);
// A span {x0, x1} (0 to 1) as a box on the track in whole px: at least 1 px wide.
const spanBox = (s, trackW) => {
  const left = pxOf(s.x0 * trackW);
  return { left, w: Math.max(1, pxOf(s.x1 * trackW) - left) };
};

// A picked stretch's band, `h` tall, or from top to bottom with h null. It has no handler, so it
// takes no pointer events.
const bandEl = (band, t, h) => {
  const el = div().absolute().left(band.x0).w(band.x1 - band.x0).top(0).bg(alpha(t.accent, BAND_ALPHA));
  return h === null ? el.bottom(0) : el.h(h);
};

// A time written on the axis in its own box (the pointer's, an edge's), in the muted colour.
const axisTag = (x, w, label, t) => div().absolute().left(x).top(0).w(w).flex().justify_center()
  .text_size(TICK_FONT_PX).text_color(t.muted).child(label);

// The tick labels; for a zoomed view its start and end at the axis ends (timeline.js
// `placeEdgeLabels`); while the pointer is on the track, its time over them (those it would meet
// hidden); and the band of a drag.
function axisEl(model, left, trackW, t, col = null, band = null) {
  const textW = (s) => textPx(s, TICK_FONT_PX);
  const placed = placeEdgeLabels(model.ticks, model.from, model.to, model.edges ?? null, trackW, textW);
  let ticks = placed.ticks;
  let edges = placed.edges;
  const extra = [];
  if (band) extra.push(bandEl(band, t, AXIS_H));
  if (col !== null) {
    const label = pointerLabel(timeAt(col / trackW, model.from, model.to), model.to - model.from);
    const tag = placePointerLabel(ticks, col, label, trackW, textW);
    ticks = tag.ticks;
    edges = edges.filter((e) => e.x + e.w + AXIS_GAP_PX <= tag.x || e.x >= tag.x + tag.w + AXIS_GAP_PX);
    extra.push(axisTag(tag.x, tag.w, label, t));
  }
  extra.push(...edges.map((e) => axisTag(e.x, e.w, e.label, t)));
  const kids = ticks.map((k) => div().absolute().left(k.x).top(0).w(TICK_LABEL_W).flex().justify_center()
    .text_size(TICK_FONT_PX).text_color(t.dim).child(k.label));
  // A tick line at each tick whose label is placed: a label left out for want of room takes its
  // line with it (the pointer's time hiding a label leaves the line). On the axis only, never
  // through the rows.
  const lines = placed.ticks.map((k) => div().absolute().left(pxOf(xOf(k.ts, model, trackW))).top(AXIS_H - AXIS_TICK_H)
    .w(1).h(AXIS_TICK_H).bg(alpha(t.border, 0.6)));
  return div().id("timeline-axis").relative().flex_none().h(AXIS_H).ml(left).w(trackW).children([...lines, ...kids, ...extra]);
}

// The away line's stretch on the track ({from, to} in ms), clipped to what is shown: {x0, x1,
// left, right} in px, left and right saying whether that edge is inside; null when none of it is,
// and when it would cover more than MARK_MAX_SHARE of what is shown. A stretch
// narrower than MARK_MIN_PX is drawn that wide, centred on it and kept inside the track, so its
// two edge lines stay apart.
function markSpan(mark, model, trackW) {
  if (!mark || mark.to <= model.from || mark.from >= model.to) return null;
  let x0 = Math.max(0, xOf(mark.from, model, trackW)), x1 = Math.min(trackW, xOf(mark.to, model, trackW));
  if (x1 - x0 > MARK_MAX_SHARE * trackW) return null;
  x0 = pxOf(x0);
  x1 = pxOf(x1);
  if (x1 - x0 < MARK_MIN_PX) {
    x0 = Math.max(0, Math.min(trackW - MARK_MIN_PX, pxOf((x0 + x1) / 2 - MARK_MIN_PX / 2)));
    x1 = x0 + MARK_MIN_PX;
  }
  return { x0, x1, left: mark.from >= model.from, right: mark.to <= model.to };
}

// The away line's band from top to bottom, with a 1 px line at each edge that is shown.
function markEls(m, t) {
  const els = [div().absolute().left(m.x0).w(m.x1 - m.x0).top(0).bottom(0).bg(alpha(t.foreground, MARK_ALPHA))];
  const edge = (x) => div().absolute().left(x).top(0).bottom(0).w(1).bg(alpha(t.foreground, MARK_EDGE_ALPHA));
  if (m.left) els.push(edge(m.x0));
  if (m.right) els.push(edge(m.x1 - 1));
  return els;
}

// Over the rows, from the first to the bottom of the last: the away line's stretch, the band of
// a drag and the pointer's line, 1 px in the muted colour. No id and no handler, so bars, lanes
// and marks keep their hovers and presses.
function overlayEl(left, trackW, t, col, band, mark = null) {
  const kids = mark ? markEls(mark, t) : [];
  if (band) kids.push(bandEl(band, t, null));
  if (col !== null) kids.push(div().absolute().left(col).top(0).bottom(0).w(1).bg(t.muted));
  return div().absolute().left(left).top(0).bottom(0).w(trackW).children(kids);
}

// An event's point in the px the layout is written in: Herdr's event positions are window px,
// `scale` (Herdr's zoom) times larger.
const localOf = (e, scale) => {
  const p = e?.local_position;
  return p ? { x: p.x / scale, y: p.y / scale } : null;
};

// The pointer's track column (whole px from the track's left edge) from an event on the
// timeline, or null off the track (the name column, the header).
function columnOf(e, left, trackW, scale) {
  const p = localOf(e, scale);
  if (!p || p.y < HEADER_H) return null;
  const x = p.x - left;
  return x >= 0 && x <= trackW ? Math.round(x) : null;
}

// The timeline's own handlers. Moves over it give the pointer's column. A left press on the
// track that no row or control kept starts a drag there, and is kept. A drag follows the pointer
// anywhere in the window, held to the track's edges, until the left button is let go; a move
// without it means it was let go outside the window.
// pick(a, b) is the stretch between two columns (timeline.js `clampRange`), or null when too short.
function wire(el, pointer, model, left, trackW) {
  const scale = pointer.scale ?? 1;
  const edge = (e) => Math.max(0, Math.min(trackW, Math.round((localOf(e, scale)?.x ?? left) - left)));
  const at = (col) => timeAt(col / trackW, model.from, model.to);
  const pick = (a, b) => clampRange(at(a), at(b), { from: model.from, to: model.to });
  return el
    .on_mouse_move((e, cx) => pointer.move(columnOf(e, left, trackW, scale), cx))
    .on_hover((hovered, cx) => {
      if (!hovered) pointer.move(null, cx);
    })
    .on_mouse_down("left", (e, cx) => {
      const col = columnOf(e, left, trackW, scale);
      if (col === null) return;
      cx.stop_propagation();
      pointer.down(col, cx);
    })
    .on_window_mouse_move((e, cx) => pointer.dragTo(edge(e), e?.pressed_button === "left", pick, cx))
    .on_window_mouse_up("left", (_e, cx) => pointer.up(pick, cx));
}

// A bar's box on the track: its edges on whole px (`spanBox`), so bars that meet share an edge.
const barBox = spanBox;

// A bar's colour and height (BAR_LOOKS). `current`: it reaches now on a live row.
function barLook(t, status, current) {
  const look = BAR_LOOKS[status] ?? OTHER_LOOK;
  const [role, a, h] = Array.isArray(look) ? look : current ? look.current : look.past;
  const color = role ? t[role] : statusColor(t, status);
  return { color: a < 1 ? alpha(color, a) : color, h };
}

// A row's bars as drawn (`row.drawn` when the view is drawn in wider steps, else `row.bars`):
// each a plain box with no id, handler or hover (the hover is the pointer's box, `barHoverEl`),
// its look from barLook, centred on whole px in the bar band at `top`. The last bar reaches
// now when it ends at the track's end while now is shown on a live row (on a folded space's
// track, each bar marked `current`); a blocked or done one ending at now is drawn at least
// CURRENT_MIN_W wide, over the bars before it, which keep their own edges.
function barsEls(row, model, trackW, t, top) {
  const kids = [];
  const bars = row.drawn ?? row.bars;
  const live = model.nowShown && !row.closed;
  bars.forEach((bar, i) => {
    if (!(bar.x1 > bar.x0)) return;
    let { left, w } = barBox(bar, trackW);
    // A folded space's track says which of its bars are current: those its agents' rows draw so.
    const current = live && (row.track ? bar.current === true : i === bars.length - 1 && bar.x1 >= 1);
    if (current && bar.x1 >= 1 && BAR_LOOKS[bar.status]?.current && w < CURRENT_MIN_W) {
      const right = Math.min(trackW, left + w);
      left = Math.max(0, right - CURRENT_MIN_W);
      w = right - left;
    }
    const { color, h } = barLook(t, bar.status, current);
    kids.push(div().absolute().left(left).top(top + Math.floor((BAR_H - h) / 2)).w(w).h(h).bg(color));
  });
  return kids;
}

// The index of the bar under track column `col`, or -1, by the bars' whole-px edges (`barBox`).
export function barAt(bars, col, trackW) {
  let lo = 0, hi = bars.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (pxOf(bars[mid].x0 * trackW) <= col) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (found < 0) return -1;
  const b = bars[found], { left, w } = barBox(b, trackW);
  return col < left + w || (b.x1 >= 1 && col <= trackW) ? found : -1;
}

// A bar's hover: its status (or "not recorded" for a gap) and how long it lasted in what is shown.
export const barTip = (bar) => `${bar.status === "gap" ? "not recorded" : bar.status} · ${duration(bar.ms)}`;

// While the pointer is on the track: a box over the bar under it, with nothing drawn, that holds
// the bar's hover. A new bar under the pointer is a new box, so its hover is its own.
function barHoverEl(row, col, trackW, top) {
  const i = barAt(row.bars, col, trackW);
  if (i < 0) return [];
  const bar = row.bars[i];
  const { left, w } = barBox(bar, trackW);
  return [div().id(`bar:${row.key}:${i}`).absolute().left(left).top(top).w(w).h(BAR_H).tooltip(barTip(bar))];
}

// Where a row's parts sit, top to bottom: message ticks, the bar, the lane block (one strip per
// lane, or one strip's height for a handoff on a row without lanes), then the clash strip.
// A row without activity is the bar alone.
function rowGeometry(row) {
  const has = (k) => row[k].length > 0;
  const top = has("messages") ? MSG_H : 0;
  const laneCount = has("lanes") ? row.lanes.length : has("handoffs") ? 1 : 0;
  const laneTop = top + BAR_H + LANE_GAP;
  const blockH = laneCount ? laneCount * (LANE_H + LANE_GAP) - LANE_GAP : 0;
  const clashTop = laneCount ? laneTop + blockH + LANE_GAP : laneTop;
  const h = has("clashes") ? clashTop + CLASH_H : laneCount ? laneTop + blockH : top + BAR_H;
  return { top, laneTop, blockH, clashTop, h };
}

// A tick's left edge: centred on x, kept inside the track.
const tickLeft = (x, trackW) => Math.max(0, Math.min(trackW - TICK_W, pxOf(x * trackW - TICK_W / 2)));

// The activity and comms on a row, as children of its track. Hover durations are the time
// inside the window; merged marks say how many they hold.
function activityEls(row, trackW, t, g, colors) {
  const kids = [];
  row.lanes.forEach((lane, li) => {
    lane.spans.forEach((s, si) => {
      const sub = lane.sub === null ? "" : " · sub-agent";
      const { left, w } = spanBox(s, trackW);
      kids.push(div().id(`lane:${row.key}:${li}:${si}`).absolute().left(left).top(g.laneTop + li * (LANE_H + LANE_GAP))
        .w(w).h(LANE_H).bg(t[colors.get(s.area) ?? "accent"])
        .tooltip(`${s.area} · ${duration(s.ms)}${sub}`));
    });
  });
  row.clashes.forEach((c, i) => {
    const box = spanBox(c, trackW);
    const left = Math.min(trackW - 1, box.left);
    kids.push(div().id(`clash:${row.key}:${i}`).absolute().left(left).top(g.clashTop)
      .w(Math.max(1, Math.min(trackW - left, box.w))).h(CLASH_H).bg(t.blocked)
      .tooltip(c.count > 1 ? `${c.count} clashes · ${duration(c.ms)}` : `clash in ${c.area} with ${c.other} · ${duration(c.ms)}`));
  });
  row.handoffs.forEach((h, i) => {
    kids.push(div().id(`handoff:${row.key}:${i}`).absolute().left(tickLeft(h.x, trackW)).top(g.laneTop)
      .w(TICK_W).h(g.blockH).bg(t.foreground).tooltip(h.count > 1 ? `${h.count} handoffs` : `handoff from ${h.from} · ${h.area}`));
  });
  row.messages.forEach((m, i) => {
    kids.push(div().id(`msg:${row.key}:${i}`).absolute().left(tickLeft(m.x, trackW)).top(0)
      .w(TICK_W).h(MSG_H).bg(t.accent).tooltip(m.count > 1 ? `${m.count} messages` : `${m.type} to ${m.to}`));
  });
  return kids;
}

const hasActivity = (row) => ["lanes", "clashes", "handoffs", "messages"].some((k) => row[k].length);

// g: rowGeometry(row) for a row with activity, null for a plain one. col: the pointer's track
// column, or null.
function trackEl(row, model, trackW, t, colors, g, col) {
  const { top, h } = g ?? { top: 0, h: BAR_H };
  const kids = barsEls(row, model, trackW, t, top);
  if (model.nowShown) kids.push(div().absolute().left(trackW - 1).top(top).w(1).h(BAR_H).bg(t.accent));
  if (col !== null) kids.push(...barHoverEl(row, col, trackW, top));
  if (g) kids.push(...activityEls(row, trackW, t, g, colors));
  return div().relative().flex_none().w(trackW).h(h).children(kids);
}

// A terminal's mark in the lead lane: a shell prompt, ">_" in 9 px bold `dim` text. A shape of
// its own, beside the blocked glyph's dot and halo and the done glyph's ticked circle.
const PROMPT = ">_";
const PROMPT_FONT_PX = 9;

// The lead lane and the name column: a blocked or done agent's status glyph, or a terminal's
// prompt mark, then the row's name (13 px, semibold while it waits), then "+n" when it has more lanes than are drawn. A
// closed agent's name is muted, has no glyph, and carries its hover (`row.tip`); it is no
// control.
function nameEl(row, labelW, t, indent = 0) {
  const color = row.closed || row.plain ? t.muted : t.foreground;
  const waiting = !row.closed && !row.plain && (row.status === "blocked" || row.status === "done");
  let text = div().flex_1().min_w(0).overflow_hidden().whitespace_nowrap().text_ellipsis().text_size(NAME_FONT_PX).text_color(color);
  if (waiting) text = text.font_weight(600);
  text = text.child(row.tab);
  const lead = div().flex_none().w(LEAD_W).flex().items_center().justify_center();
  let name = div().flex_none().w(LEAD_W + labelW).flex().flex_row().items_center()
    .children(indent ? [div().flex_none().w(indent)] : [])
    .child(waiting ? lead.child(svg(icon(STATUS_ICON[row.status])).size(GLYPH_PX).flex_none().text_color(statusColor(t, row.status)))
      : row.plain ? lead.child(div().flex_none().text_size(PROMPT_FONT_PX).font_weight(700).text_color(t.dim).child(PROMPT)) : lead)
    .child(div().flex_1().min_w(0).pl(row.sub ? SUB_INDENT : 0).flex().flex_row().items_center().gap(3).child(text)
      .children(row.moreLanes ? [div().id(`lanes-more:${row.key}`).flex_none().text_size(MORE_FONT_PX).text_color(t.muted)
        .tooltip(`${row.moreLanes} more sub-agent lanes`).child(`+${row.moreLanes}`)] : []));
  if (row.closed) name = name.id(`closed:${row.key}`).tooltip(row.tip).accessibility_label(row.tip);
  return name;
}

// The column after the track: the wait while the agent is blocked or done, in its status colour.
function waitEl(row, t, wait) {
  const el = div().flex_none().w(END_W).flex().flex_row().items_center().justify_end();
  if (!wait || row.closed || row.plain || (row.status !== "blocked" && row.status !== "done")) return el;
  return el.text_size(END_FONT_PX).font_weight(600).whitespace_nowrap().text_color(statusColor(t, row.status)).child(wait);
}

// A terminal's plain row (timeline.js `withTerminals`): the prompt mark in the lead lane and its
// muted name, then the track's room left empty and an empty wait column; with Herdr's focus on
// its pane (`focused`), the accent edge an agent's row has. A control that goes to the terminal
// (`on.goTerminal`) whatever `click` says; a right press is heard and does nothing.
function plainRowEl(row, labelW, trackW, t, focus, on, keys, focused, indent) {
  const r = focus ? RING_PX : 0;
  let el = div().id(`row:${row.key}`).relative().flex().flex_row().rounded(ROW_RADIUS).items_center().gap(PAD_X).px(PAD_X - r)
    .h(ROW_H).flex_none().hover((s) => s.bg(t.hover))
    .child(nameEl(row, labelW, t, indent))
    .child(div().flex_none().w(trackW).h(BAR_H))
    .child(div().flex_none().w(END_W));
  if (focused) el = el.child(div().absolute().left(0).top(0).bottom(0).w(EDGE_W).bg(t.accent));
  return pressable(el, row.key, on.goTerminal ?? (() => {}), { focus, secondary: () => {}, press: on.press, ring: t, keys });
}

// on: {open, card, press, keys}, as drawTimeline takes them. focused: Herdr's focus is on this
// agent (an accent edge at the row's left). wait: its wait as written, or null. indent: the room
// before its lead lane under a space's row (ROW_INDENT), inside the name column; the edge stays
// at the row's far left.
function rowEl(row, model, labelW, trackW, t, focus, colors, on, col, focused, wait, keys, indent = 0) {
  if (row.plain) return plainRowEl(row, labelW, trackW, t, focus, on, keys, focused, indent);
  const g = hasActivity(row) ? rowGeometry(row) : null;
  let name = nameEl(row, labelW, t, indent);
  let end = waitEl(row, t, wait);
  let track = trackEl(row, model, trackW, t, colors, g, col);
  let el = div().id(`row:${row.key}`).relative().flex().flex_row().rounded(ROW_RADIUS);
  // A live row's focus ring lies inside its padding and its fixed height: what it holds keeps
  // its place.
  const r = !row.closed && focus ? RING_PX : 0;
  if (g) {
    // A taller row: everything from the top; the name and the wait keep the row's text height
    // and are centred on the status bar, as on a plain row.
    name = name.mt(g.top - r).h(ROW_H);
    end = end.mt(g.top - r).h(ROW_H);
    track = track.mt((ROW_H - BAR_H) / 2 - r);
    el = el.items_start().gap(PAD_X).px(PAD_X - r).h(Math.max(ROW_H, g.h + ROW_H - BAR_H));
  } else el = el.items_center().gap(PAD_X).px(PAD_X - r).h(ROW_H);
  el = el.flex_none();
  // A closed agent's row has nothing to go to: no hover, no press, no focus stop. A press on its
  // track is the timeline's, as on empty track.
  if (row.closed) return el.child(name).child(track).child(end);
  // The hover background covers the whole row, the name and the track; no fill for its status.
  el = el.hover((s) => s.bg(t.hover)).child(name).child(track).child(end);
  if (focused) el = el.child(div().absolute().left(0).top(0).bottom(0).w(EDGE_W).bg(t.accent));
  return pressable(el, row.key, on.open, { focus, secondary: on.card, press: on.press, ring: t, keys });
}

// The name column and the track fit the width: the lead lane, the name column (the longest
// name, rows [{tab, sub, track}], up to its cap; a folded space's heading, `track`, with its
// mark before it), the track, then the wait's column, PAD_X apart. With space headings
// among the rows, every other row sits ROW_INDENT in, its name after that room, and the cap
// grows by it, so no name is cut that was not before. The View passes trackW to layoutTimeline
// as its columns; `left` is where the track begins.
export function columnsFor(rows, width, large) {
  const indent = rows.some((r) => r.track) ? ROW_INDENT : 0;
  const fit = Math.max(LABEL_MIN_W, ...rows.map((r) => textPx(r.tab, NAME_FONT_PX) + (r.sub ? SUB_INDENT : 0) + (r.track ? CHIP_PX + CHIP_GAP : indent)));
  const labelW = Math.min(fit, (large ? LABEL_MAX_W_LARGE : LABEL_MAX_W) + indent);
  // Whole px, so the track's edges and every edge on it fall on whole px.
  const trackW = Math.max(40, Math.floor(width - LEAD_W - labelW - END_W - 4 * PAD_X));
  return { labelW, trackW, left: LEAD_W + labelW + 2 * PAD_X };
}

// A space's marks in the wait's column: a blocked glyph and count, a done glyph and count, each
// only when not zero, in its status colour.
function marksEl(marks, t) {
  const kids = [];
  for (const status of ["blocked", "done"]) {
    const n = marks?.[status] ?? 0;
    if (!n) continue;
    const glyph = svg(icon(STATUS_ICON[status])).size(MARK_GLYPH_PX).flex_none().text_color(statusColor(t, status));
    kids.push(kids.length ? div().flex_none().ml(3).child(glyph) : glyph);
    kids.push(div().flex_none().text_size(END_FONT_PX).font_weight(600).text_color(statusColor(t, status)).child(String(n)));
  }
  return div().flex_none().w(END_W).flex().flex_row().items_center().justify_end().gap(2).children(kids);
}

// A space's chevron: open or fold the space without going there. It keeps its press and its
// click, so the row's own click does not follow.
function chevronEl(g, t, onGroup) {
  const tip = `${g.collapsed ? "unfold" : "fold"} ${g.name}`;
  return keepPress(div().id(`fold:${g.space}`)).flex_none().w(LEAD_W).h(LEAD_W).flex().items_center().justify_center()
    .cursor_pointer().text_size(CHEVRON_FONT_PX).text_color(t.dim).hover((s) => s.text_color(t.foreground))
    .tooltip(tip).accessibility_label(tip)
    .on_click((_e, cx) => {
      cx.stop_propagation();
      onGroup(g.space, cx);
    })
    .child(g.collapsed ? "▸" : "▾");
}

// A space's row, 30 px: the chevron (none for a space with no agents), its mark (its letter on a square of its colour), its
// name (13 px semibold; muted for a space with no agents), a folded space's one track, then its
// marks. The selected background marks the space the person is in. The row is a control that
// goes to the space (`on.onSpace`); a press on it may start a drag (`on.spacePress`). A space
// with only closed agents and no space of its own (`closedOnly`) is a heading laid out the same
// way, muted, with no number and no control but its chevron.
function spaceEl(g, ctx, focus, keys) {
  const { t, labelW, trackW, model, colors, col, on, current } = ctx;
  if (g.closedOnly) {
    // Laid out as a space's row, its name where a space's name is: the chevron while it has
    // rows to show (or is folded), no mark in the mark's place, the name muted; no control.
    const fold = on.onGroup && (g.rows.length || g.collapsed);
    return div().id(`group:${g.space}`).flex_none().flex().flex_row().items_center().gap(PAD_X).px(PAD_X).h(SPACE_ROW_H).rounded(ROW_RADIUS)
      .child(div().flex_1().min_w(0).flex().flex_row().items_center()
        .child(fold ? chevronEl(g, t, on.onGroup) : div().flex_none().w(LEAD_W))
        .child(div().flex_none().w(CHIP_PX).mr(CHIP_GAP))
        .child(div().flex_1().min_w(0).overflow_hidden().whitespace_nowrap().text_ellipsis()
          .text_size(NAME_FONT_PX).font_weight(500).text_color(t.muted).child(g.name)));
  }
  const r = focus ? RING_PX : 0;
  // The space's mark: its letter, bold, white, on a rounded square of its colour (`spaceMarks`).
  const mark = ctx.marks?.get(g.space) ?? { letter: "?", color: null };
  const chip = div().id(`mark:${g.space}`).flex_none().w(CHIP_PX).h(CHIP_PX).mr(CHIP_GAP).rounded(CHIP_RADIUS).bg(markFill(mark.color, t))
    .flex().items_center().justify_center().text_size(CHIP_FONT_PX).font_weight(700).text_color(MARK_TEXT).child(mark.letter);
  const name = div().flex_1().min_w(0).overflow_hidden().whitespace_nowrap().text_ellipsis().text_size(NAME_FONT_PX)
    .font_weight(g.empty ? 500 : 600).text_color(g.empty ? t.muted : t.foreground).child(g.name);
  let head = div().flex().flex_row().items_center()
    .child(g.empty || !on.onGroup ? div().flex_none().w(LEAD_W) : chevronEl(g, t, on.onGroup)).child(chip).child(name);
  head = g.track ? head.flex_none().w(LEAD_W + labelW) : head.flex_1().min_w(0);
  const kids = [head];
  if (g.track) kids.push(trackEl(g.track, model, trackW, t, colors, null, col));
  kids.push(marksEl(g.marks, t));
  const tip = [`go to ${g.name}`, g.summary].filter(Boolean).join(" · ");
  let el = div().id(`group:${g.space}`).relative().flex_none().flex().flex_row().items_center().gap(PAD_X).px(PAD_X - r)
    .h(SPACE_ROW_H).rounded(ROW_RADIUS);
  if (current === g.space) el = el.bg(t.selected);
  el = el.hover((s) => s.bg(t.hover)).tooltip(tip).accessibility_label(tip).children(kids);
  if (!on.onSpace) return el;
  // A right press is heard (`spacePress`) and kept, so a click it may bring goes nowhere; it opens
  // the space's menu (`on.spaceMenu`) when there is one.
  return pressable(el, g.space, on.onSpace, { focus, press: on.spacePress, secondary: on.spaceMenu ?? (() => {}), ring: t, keys });
}

// The rows' scroll area, given the View's handle (`track_scroll`) when there is one.
const scrolled = (el, scroll) => (scroll ? el.track_scroll(scroll) : el);

// One wrapping line under the last row: a swatch and the slug for each area in the legend, then "+n".
function legendEl(legend, width, t, colors) {
  const maxW = Math.max(0, width - 2 * PAD_X - SWATCH - SWATCH_GAP);
  const entry = (area) => div().flex().flex_row().items_center().gap(SWATCH_GAP).flex_none()
    .child(div().w(SWATCH).h(SWATCH).flex_none().bg(t[colors.get(area) ?? "accent"]))
    .child(div().w(Math.min(textPx(area, LEGEND_FONT_PX), maxW)).overflow_hidden().whitespace_nowrap().text_ellipsis()
      .text_size(LEGEND_FONT_PX).text_color(t.muted).child(area));
  const kids = legend.areas.map(entry);
  if (legend.more > 0) kids.push(div().flex_none().text_size(LEGEND_FONT_PX).text_color(t.muted).child(`+${legend.more}`));
  return div().id("timeline-legend").flex().flex_row().flex_wrap().items_center().gap(6).px(PAD_X).py(2).flex_none()
    .w(width).children(kids);
}

// model: layoutTimeline's result. width: the copy's width in px. windowName: the
// shown window; onWindow(name, cx) switches it. open(key, place, cx) opens the card (or goes
// to the agent); card(key, place, cx), on a right press, always opens the card;
// press(key, position, button) hears every press on a row;
// focusOf(key) is that agent's focus handle. note: a quiet storage line, or null.
// large: a copy opened large, whose name column may be wider.
// collapsed: only the header, with `summary` after the title. onToggle(cx) collapses or
// expands; toggleFocus is the title's focus handle. onSpace(space, place, cx) goes to a space
// (a click or Enter on its row); spacePress(space, position, button) hears every press on a
// space row; onGroup(space, cx) folds or opens a space (its chevron), setGroup(space, fold, cx)
// folds it (fold true) or opens it (Left and Right on its row); groupFocusOf(space) is that row's
// focus handle. Up and Down on a row move the focus to the row shown above or below; Left on an
// agent's row moves it to its space's row; an arrow with a modifier held is not taken.
// current: the id of the space the person is in, or null; focused: the agent Herdr's focus is
// on, or null; waitOf(key): an agent's wait as written ("6m"), or null.
// pointer: null, or the pointer line and the drag: {col, drag, scale, move, down, dragTo, up}.
// `col` is the pointer's track column or null; `drag` is {start, end, moved} in track columns,
// or null; `scale` is Herdr's zoom (event positions are divided by it). move(col | null, cx)
// hears every move over the timeline; down(col, cx) a left press on the track that nothing
// else kept; dragTo(col, held, pick, cx) every move in the window, col held to the track;
// up(pick, cx) the left release anywhere. pick(a, b) is the stretch {from, to} between two
// columns, inside what is shown, or null when it is under a minute.
// zoom: null, or {focus, onZoomOut(cx)} while a picked stretch is shown in place of the window.
// mark: null, or the away line's stretch {from, to} in ms, drawn as a faint band over the rows
// (clipped to what is shown; nothing when none of it is).
// goTerminal(key, place, cx): a click or Enter on a terminal's plain row (timeline.js
// `withTerminals`) goes to it.
// newSpace: null, or {focus, onNewSpace(cx)}: the header's new-space button, in every state.
// spaceMenu(space, place, cx): null, or what a right press on a space's row does.
// scroll: null, or the rows' ScrollHandle: a key that moves the focus to a row reveals it
// (`scroll_to_item`). It names the scroll area's own children, so while the pointer line, a
// band or the away mark puts the rows in one box, nothing is revealed.
// more: rows go on below the list (`moreEl`). onReveal(cx): told after a key moved the focus to
// another row, so the View reads the scroll again.
export function drawTimeline({
  model, width, windowName, t, onWindow, open, card = null, press = null, focusOf = () => null, note = null, large = false,
  collapsed = false, summary = "", onToggle = () => {}, toggleFocus = null, onGroup = null, groupFocusOf = () => null,
  onSpace = null, spacePress = null, setGroup = null, current = null, focused = null, waitOf = () => null,
  pointer = null, zoom = null, mark = null, scroll = null, goTerminal = null, newSpace = null, spaceMenu = null, more = false,
  onReveal = null, marks = null,
}) {
  const header = headerEl(t, width, { windowName, onWindow, collapsed, summary, onToggle, toggleFocus, zoom, newSpace });
  if (collapsed) return div().id("timeline").flex().flex_col().flex_none().w(width).child(header);
  const colors = areaColors(model.areas, t);
  // The names the model's track width was measured from (`heads`): the same whatever is folded.
  const { labelW, trackW, left } = columnsFor(model.heads ?? drawnRows(model), width, large);
  const rows = [];
  const on = { open, card, press, onSpace, spacePress, onGroup, goTerminal, spaceMenu };
  const col = pointer?.col ?? null;
  const ctx = { t, labelW, trackW, model, colors, col, on, current, marks: marks ?? spaceMarks(model.groups.filter((g) => g.name && !g.closedOnly).map((g) => ({ id: g.space, name: g.name }))) };
  // Every row that takes the keyboard, in the order shown: {focus, space, head, at, headAt} (head:
  // the focus of an agent row's space row; at, headAt: their places among the rows). A row's keys
  // look up its neighbours here once all are built.
  const stops = [];
  // Whether the rows are the scroll area's own children (no overlay box around them), so a row's
  // place among them is the index `scroll` reveals.
  let direct = true;
  const reveal = (at, cx) => {
    if (direct && at != null) scroll?.scroll_to_item(at);
    onReveal?.(cx);
  };
  const keysAt = (i) => (key, cx, mods) => {
    // An arrow with a modifier held is someone else's.
    if (mods && (mods.shift || mods.control || mods.alt || mods.platform)) return false;
    const s = stops[i];
    if (key === "up" || key === "down") {
      const n = stops[i + (key === "up" ? -1 : 1)];
      if (n) {
        n.focus.focus();
        reveal(n.at, cx);
      }
      return true;
    }
    if (s.head === undefined) {
      if (s.foldable && (key === "left" || key === "right")) {
        setGroup?.(s.space, key === "left", cx);
        return true;
      }
    } else if (key === "left" && s.head) {
      s.head.focus();
      reveal(s.headAt, cx);
      return true;
    }
    return false;
  };
  const stop = (focus, s) => {
    if (!focus) return null;
    stops.push({ focus, at: rows.length, ...s });
    return keysAt(stops.length - 1);
  };
  let agentRows = 0;
  for (const g of model.groups) {
    // A space's row; a space with only closed agents has a plain heading: no space to go to.
    const head = g.name && !g.closedOnly && onSpace ? groupFocusOf(g.space) ?? null : null;
    const headAt = rows.length;
    if (g.name) rows.push(spaceEl(g, ctx, head, stop(head, { space: g.space, foldable: !g.empty })));
    for (const r of g.rows) {
      const focus = r.closed ? null : focusOf(r.key);
      rows.push(rowEl(r, model, labelW, trackW, t, focus, colors, on, col, !r.closed && r.key === focused, waitOf(r.key),
        stop(focus, { space: g.space, head, headAt }), g.name ? ROW_INDENT : 0));
      if (!r.plain) agentRows++;
    }
    if (g.track) agentRows++;
  }
  if (agentRows === 0) rows.push(div().px(PAD_X).py(6).text_size(11).text_color(t.muted).child("no agents"));
  const d = pointer?.drag;
  const band = d?.moved ? { x0: Math.min(d.start, d.end), x1: Math.max(d.start, d.end) } : null;
  const marked = markSpan(mark, model, trackW);
  // While the line, a band or the away mark shows, the rows sit in a box that also holds them, so
  // each reaches from the first row to the bottom of the last.
  direct = col === null && !band && !marked;
  const flow = direct ? rows
    : [div().relative().flex().flex_col().flex_none().children(rows).child(overlayEl(left, trackW, t, col, band, marked))];
  if (model.legend.areas.length) flow.push(legendEl(model.legend, width, t, colors));
  // While the mark shows, the rows end with room as tall as it, so at the end of the list it
  // never covers the last row (after the rows, so the rows keep their places as `scroll` counts).
  if (more) flow.push(div().id("timeline-more-room").flex_none().h(MORE_H));
  let el = div().id("timeline").flex().flex_col().flex_1().min_h(0).w(width);
  if (pointer) el = wire(el, pointer, model, left, trackW);
  el = el
    .child(header)
    .child(axisEl(model, left, trackW, t, col, band))
    .child(moreEl(scrolled(div().id("timeline-rows").flex().flex_col().flex_1().min_h(0).overflow_y_scrollbar(), scroll).children(flow), more, t));
  if (!note) return el;
  return el.child(div().id("timeline-note").flex_none().px(PAD_X).py(2).text_size(9).text_color(t.dim)
    .overflow_hidden().whitespace_nowrap().text_ellipsis().child(note));
}
