// Draws the radar: rings, slices with their names on the rim, the centre, the
// blips (status icons tinted with the theme's status colours) and their labels, and under
// those a line between two blips for each recent message (radar.js `messageArcs`).
// Positions come from radar.js and labels.js; this file only turns them into elements.
import { div, svg, PathBuilder, Background } from "gpui-kit";
import { RINGS } from "./radar.js";
import { LABEL_FONT_PX, ICON_PX, RIM_FONT_PX, RING_PX, centreBox, iconBox, labelBox, radiusPx, thinTextPx, toPx, withRingBox } from "./labels.js";
import { icon, statusIcon } from "./icons.js";
import { needsYou } from "./model.js";
import { ALL_CLEAR, centreHover, statusCounts } from "./words.js";

// One swing of the centre's pulse, there and back, in ms (the kit loops it natively, forever,
// so the pulse is drawn only while it is wanted: `PULSE_MS`).
export const CENTRE_PULSE_MS = 1600;
// How long the centre pulses when an interrupt begins or the away line is clicked: three swings.
export const PULSE_MS = 3 * CENTRE_PULSE_MS;
// The still ring a live interrupt keeps in the centre once the pulse has ended.
export const RING_OPACITY = 0.6;
// One slow turn of the working icon, in ms: the only icon that moves, and only with `motion`
// on. The kit spins it natively, only while drawn.
export const WORKING_TURN_MS = 12000;
// An idle blip's opacity: its beacon has more ink than the working blip, so it is drawn
// fainter to stay the quietest mark on the radar.
export const IDLE_OPACITY = 0.35;
// The centre's word under its count or spark: the first of these sizes that fits the core
// (`centreWordPx`), with at least CENTRE_CLEAR_PX between it and the core's edge on each side.
const CENTRE_WORD_PX = [11, 9];
const CENTRE_CLEAR_PX = 3;
const COUNT_PX = 18;
const SPARK_PX = 16;
const CENTRE_GAP_PX = 1;

// The size the centre's word is drawn at, or null. The count (or spark) and the word are set one
// line high and stacked, 1 px apart, in the middle of the core (diameter d), so the word's
// middle lies (top + 1) / 2 below the core's. The word fits when its estimated width
// (`thinTextPx`), with CENTRE_CLEAR_PX each side, is no wider than the disc at its middle.
export function centreWordPx(word, d, counted) {
  const r = d / 2, top = counted ? COUNT_PX : SPARK_PX;
  const dy = (top + CENTRE_GAP_PX) / 2;
  const chord = dy < r ? 2 * Math.sqrt(r * r - dy * dy) : 0;
  return CENTRE_WORD_PX.find((px) => thinTextPx(word, px) + 2 * CENTRE_CLEAR_PX <= chord) ?? null;
}

// A theme colour ("#rrggbb" or "#rrggbbaa") at an opacity from 0 to 1.
export const alpha = (color, a) =>
  typeof color === "string" && /^#[0-9a-fA-F]{6}/.test(color)
    ? color.slice(0, 7) + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, "0")
    : color;

export const statusColor = (t, status) => t[status] ?? t.unknown;

// A control's focus ring: a border this wide, clear at rest, that turns the accent colour while
// the control has the keyboard's focus (the kit's `focus` style). Focus changes only the
// border's colour, so it moves and resizes nothing; each ringed control takes the border into
// its resting geometry once: inside its padding or margins, or, for a fixed box (a blip, the
// centre, a slice name), around it, the box growing RING_PX on every side and moving out by as
// much, so what it holds keeps its place and size.
export { RING_PX };
export const withRing = (el, t) => el.border(RING_PX).border_color(alpha(t.accent, 0)).focus((s) => s.border_color(t.accent));
// A fixed box {x, y, w, h} with room for the ring around it when it has one (labels.js
// `withRingBox`, which label placement keeps clear).
const ringed = (box, has) => (has ? withRingBox(box) : box);

// A control's hover: the hover background, in rounded corners.
const HOVER_RADIUS = 4;

// A control's press stays its own: no handler around it (such as the timeline's drag) hears it.
export const keepPress = (el) => el.on_mouse_down("left", (_e, cx) => cx.stop_propagation());

// Makes an element a control: a click calls open(key, null, cx); with a `focus` handle, Enter
// calls open(key, {local}, cx), `local` being a point in the copy's own box or null. With
// `press`, every left and right press first calls press(key, position, button) (position in
// window px: a click event carries none, so the View keeps the press; a left press also gives
// its point in the control's own box, `local_position`, in window px). With `secondary`, a
// right press then calls secondary(key, {at}, cx), `at` null when unknown. Presses are kept.
// With `ring` (the theme) and a focus handle, it has its focus ring (`withRing`). With `keys`,
// every key first goes to keys(key, cx, modifiers); one it says it took (true) goes no further.
export function pressable(el, key, open, { local = null, focus = null, secondary = null, press = null, ring = null, keys = null } = {}) {
  let clickable = el.cursor_pointer()
    .on_mouse_down("left", (e, cx) => {
      cx.stop_propagation();
      press?.(key, e?.position ?? null, "left", e?.local_position ?? null);
    })
    .on_click((_e, cx) => open(key, null, cx));
  if (secondary) {
    clickable = clickable.on_mouse_down("right", (e, cx) => {
      cx.stop_propagation();
      press?.(key, e?.position ?? null, "right");
      secondary(key, { at: e?.position ?? null }, cx);
    });
  }
  if (!focus) return clickable;
  if (ring) clickable = withRing(clickable, ring);
  return clickable
    .tab_index(0)
    .track_focus(focus)
    .on_key_down((e, cx) => {
      if (keys?.(e.key, cx, e.modifiers ?? null)) {
        cx.stop_propagation();
        return;
      }
      if (e.key !== "enter") return;
      cx.stop_propagation();
      open(key, { local }, cx);
    });
}

// A point at angle a (0 at the top, clockwise) and radius r (fraction of the drawn radius).
const pointAt = (a, r, size) => ({ x: size / 2 + r * Math.sin(a) * radiusPx(size), y: size / 2 - r * Math.cos(a) * radiusPx(size) });

function ringEl(r, size, color) {
  const d = 2 * r * radiusPx(size);
  return div().absolute().left(size / 2 - d / 2).top(size / 2 - d / 2).w(d).h(d).rounded_full().border(1).border_color(color);
}

// One stroked path for every slice boundary, from the core to the outer ring.
function boundariesEl(slices, size, color) {
  const pb = PathBuilder.stroke(1);
  for (const s of slices) {
    const a = pointAt(s.a0, RINGS.core, size), b = pointAt(s.a0, RINGS.working.outer, size);
    pb.move_to(a.x, a.y).line_to(b.x, b.y);
  }
  return window.paint_path(pb.build(), Background.solid(color)).absolute().left(0).top(0).w(size).h(size);
}

// One stroked path for every message line, in the accent colour at 60%. No motion: a line
// goes when its message ages out, at a later render.
function arcsEl(arcs, size, t) {
  const pb = PathBuilder.stroke(1);
  for (const a of arcs) {
    const p = toPx({ x: a.x1, y: a.y1 }, size), q = toPx({ x: a.x2, y: a.y2 }, size);
    pb.move_to(p.x, p.y).line_to(q.x, q.y);
  }
  return window.paint_path(pb.build(), Background.solid(alpha(t.accent, 0.6))).absolute().left(0).top(0).w(size).h(size);
}

// A slice's name on the rim, in the box labels.js `placeRimNames` gave it. With onSpace it is a
// control: a click or Enter calls onSpace(space); its hover holds the full name.
function rimNameEl(name, full, t, onSpace, focus) {
  const box = ringed(name, onSpace && focus);
  const el = div().id(`rim:${name.space}`)
    .absolute().left(box.x).top(box.y).w(box.w).h(box.h).overflow_hidden().whitespace_nowrap().text_ellipsis()
    .flex().items_center().justify_center()
    .text_size(RIM_FONT_PX).text_color(t.muted).child(name.text);
  if (!onSpace) return el;
  const tip = `go to ${full}`;
  return pressable(el.tooltip(tip).accessibility_label(tip), name.space, onSpace, { focus, ring: t });
}

// The centre names the most urgent group among the shown blips: how many are blocked, else how
// many are done, else the spark over "All clear". The word is 11 px where it fits the core with
// room to spare (`centreWordPx`), else 9 px, and left out when it does not fit at 9 px either.
// pulse: a disc in the blocked colour pulses behind it; else interrupt: a still ring in that
// colour surrounds it. opens: {tip, open, focus, press} makes the centre a control (it opens a
// mod, or goes to the most urgent agent), or null; press(position, local, box), if given, hears
// each left press: its window point, its point in the centre's box (gpui-kit.d.ts
// `MouseButtonEvent`), and the centre's box in the radar.
function centreEl(blips, size, t, interrupt, pulse, opens) {
  const d = 2 * RINGS.core * radiusPx(size);
  const { blocked, done } = statusCounts(blips);
  const [n, word, color] = blocked ? [blocked, "blocked", t.blocked] : done ? [done, "done", t.done] : [0, ALL_CLEAR, t.done];
  const box = ringed(centreBox(size), opens?.focus);
  let el = div().id("radar-centre").absolute().left(box.x).top(box.y).w(box.w).h(box.h).rounded_full()
    .flex().flex_col().items_center().justify_center().gap(CENTRE_GAP_PX);
  if (pulse) {
    el = el.child(div().absolute().left(0).top(0).w(d).h(d).rounded_full().bg(t.blocked)
      .loop("opacity", { from: 0.1, to: 0.35, period: CENTRE_PULSE_MS }));
  } else if (interrupt) {
    el = el.child(div().absolute().left(0).top(0).w(d).h(d).rounded_full().border(2).border_color(t.blocked)
      .opacity(RING_OPACITY));
  }
  el = el.child(n
    ? div().text_size(COUNT_PX).line_height(1).font_weight(700).text_color(color).child(n > 99 ? "99+" : String(n))
    : svg(icon("spark")).size(SPARK_PX).flex_none().text_color(color));
  const wordPx = centreWordPx(word, d, n > 0);
  if (wordPx) el = el.child(div().text_size(wordPx).line_height(1).text_color(t.muted).child(word));
  const tip = centreHover(blips, interrupt, opens?.tip);
  if (tip) el = el.tooltip(tip).accessibility_label(tip);
  if (!opens) return el;
  const press = opens.press ? (_key, position, button, local) => {
    if (button === "left") opens.press(position, local, box);
  } : null;
  return pressable(el, "centre", opens.open, { focus: opens.focus, ring: t, press });
}

// A blip's icon: the whole file; a working agent's (not a sub-agent's) turns with `motion` on.
function glyphEl(blip, t, motion) {
  const glyph = svg(icon(statusIcon(blip))).size(ICON_PX).flex_none().text_color(statusColor(t, blip.status));
  return motion && !blip.sub && blip.status === "working" ? glyph.spin(WORKING_TURN_MS) : glyph;
}

// on: {open, card, press}, as drawRadar takes them.
function blipEl(blip, size, t, tip, offset, focus, on, motion) {
  const box = iconBox(blip, size);
  const outer = ringed(box, focus);
  let el = div().id(`blip:${blip.key}`).absolute().left(outer.x).top(outer.y).w(outer.w).h(outer.h)
    .flex().items_center().justify_center().rounded(HOVER_RADIUS).hover((s) => s.bg(t.hover))
    .tooltip(tip).accessibility_label(tip)
    .child(glyphEl(blip, t, motion));
  if (blip.status === "idle") el = el.opacity(IDLE_OPACITY);
  const local = { x: offset.x + box.x + box.w, y: offset.y + box.y };
  return pressable(el, blip.key, on.open, { local, focus, secondary: on.card, press: on.press, ring: t });
}

// A label is a control like its blip: same hover, click and presses (no focus stop of its own: the
// blip is the agent's one, and its accessibility label). Its hit area is its text box. It is drawn
// before the centre and the blips, so they take any press where one lies over it.
function labelEl(label, status, t, tip, on) {
  const box = labelBox(label, label.text);
  const el = div().id(`label:${label.key}`).absolute().left(box.x).top(box.y).w(box.w).h(box.h)
    .overflow_hidden().whitespace_nowrap().flex().items_center().rounded(HOVER_RADIUS).hover((s) => s.bg(t.hover))
    .text_size(LABEL_FONT_PX).text_color(needsYou(status) ? t.foreground : t.muted)
    .child(label.text);
  const placed = label.anchor === "start" ? el.justify_start() : label.anchor === "end" ? el.justify_end() : el.justify_center();
  return pressable(placed.tooltip(tip), label.key, on.open, { secondary: on.card, press: on.press });
}

// layout: layoutRadar's result. names: placeRimNames' result. labels: placeLabels' result.
// tips: Map<key, text>.
// open(key, place, cx) opens the card (or goes to the agent), place as `pressable` gives it;
// card(key, place, cx), on a right press, always opens the card; press(key, position, button)
// hears every press on a blip; focusOf(key) is that agent's focus handle. offset: where this
// radar sits in the copy's box.
// onSpace(space) makes slice names controls; spaceFocusOf(space) is a name's focus handle.
// interrupt: true while a shown agent has a live interrupt (a still ring). pulse: true while the
// centre pulses (the caller ends it after PULSE_MS, and never sets it with `motion` off).
// opens: see centreEl. motion: false stills the working icon.
// arcs: radar.js `messageArcs`, drawn under the labels, the centre and the blips.
export function drawRadar({
  layout, names = [], labels, tips, size, t, open, focusOf = () => null, offset = { x: 0, y: 0 }, interrupt = false, pulse = false, opens = null,
  arcs = [], card = null, press = null, onSpace = null, spaceFocusOf = () => null, motion = true,
}) {
  // The rings are furniture, in the border colour: status colour is the blips' alone.
  const kids = [RINGS.working.outer, RINGS.done.outer, RINGS.blocked.outer, RINGS.core].map((r) => ringEl(r, size, t.border));
  if (layout.slices.length > 1) kids.push(boundariesEl(layout.slices, size, t.border));
  const fullName = new Map(layout.slices.map((s) => [s.space, s.name]));
  for (const n of names) kids.push(rimNameEl(n, fullName.get(n.space) ?? n.text, t, onSpace, spaceFocusOf(n.space)));
  if (arcs.length) kids.push(arcsEl(arcs, size, t));
  const statusOf = new Map(layout.blips.map((b) => [b.key, b.status]));
  const on = { open, card, press };
  for (const l of labels) kids.push(labelEl(l, statusOf.get(l.key), t, tips.get(l.key) ?? "", on));
  kids.push(centreEl(layout.blips, size, t, interrupt, pulse, opens));
  for (const b of layout.blips) kids.push(blipEl(b, size, t, tips.get(b.key) ?? "", offset, focusOf(b.key), on, motion));
  return div().id("radar").relative().flex_none().w(size).h(size).children(kids);
}
