// Draws the status header (view "status"): a small dish at the left and three lines of words (two
// in the small size) to its right, the whole header one control, and a small `tab` control at its right edge. Static:
// a few paths for the rings and the muted dots whatever the size of the herd, and in the tall
// size one icon per waiting agent. Positions in the dish come from
// radar.js (`layoutRadar`) and labels.js (`placeRimNumbers`); the words from words.js
// (`statusLines`); this file only turns them into elements.
import { div, svg, PathBuilder, Background } from "gpui-kit";
import { RINGS } from "./radar.js";
import { KEY_FONT_PX, textPx } from "./labels.js";
import { markFill } from "./timeline.js";
import { icon, statusIcon } from "./icons.js";
import { CENTRE_PULSE_MS, RING_OPACITY, RING_PX, alpha, pressable, statusColor, withRing } from "./draw-radar.js";
import { button } from "./card.js";
import { NEXT, SEPARATOR } from "./words.js";

// The three sizes of the header, picked by the block's height (`statusSize`): the least header
// height under the strip it is picked for, and how much less a fractional zoom may leave it (only
// where its dish and lines still fit inside the focus ring's border), the dish's side, the room between its drawn radius and its
// edge (the rim marks' room in the tall one: a lettered square or a two-character number beside
// the ring, 3 px clear of the arc by labels.js KEY_CLEAR_PX), the header's padding left of the dish,
// the dots' and marks' radii, and how many lines of words it draws.
export const STATUS_SIZES = Object.freeze({
  tall: Object.freeze({ name: "tall", height: 148, slack: 2, dish: 132, pad: 17, left: 8, numbers: true, dot: 2, mark: 5, arc: 2, lines: 3 }),
  short: Object.freeze({ name: "short", height: 62, slack: 0, dish: 52, pad: 1, left: 12, numbers: false, dot: 1.5, mark: 2.4, arc: 1.5, lines: 3 }),
  small: Object.freeze({ name: "small", height: 46, slack: 0, dish: 40, pad: 1, left: 12, numbers: false, dot: 1.5, mark: 2, arc: 1.5, lines: 2 }),
});
// The tall size wherever the block is at least its height and the strip's (less its slack: 146 px
// leave 142 inside the ring for the 132 px dish) and TALL_MIN_W wide, so the words keep room beside
// the dish; else the short one from its own height up (62 px: its three lines' 56 inside the ring,
// and 2 px to spare); else the small one, with no line for who is next.
// The grip strip across the block's top, above the header, as tall as Herdr's tab bar so the two
// line up: no control of its own, so a drag that starts on it moves the window (a `window_drag`
// block); a dim grip mark at its middle and the `tab` button at its right end. No fill and no
// border: the block's chrome, one surface with the header.
export const STRIP_H = 30;
const GRIP_W = 24;
const GRIP_H = 2;
export const TALL_MIN_W = 300;
// `height` is the block's: the grip strip (STRIP_H) and the header under it.
const fits = (size, height) => height >= size.height + STRIP_H - size.slack;
// The tall size's dish follows the height (the person may drag the block's lower edge). Beside the
// words: 132 px at 176 px and up to 178, then the block's height less the strip, the ring's border
// and 6 px over and under it, up to the largest that leaves the words LEAST_COLUMN_PX. Stacked, over
// the three lines: the height less the strip, the border, 6 px over the dish, 8 px under it, the
// lines and 6 px under them, no wider than the block less 12 px a side. Stacked wherever that is
// at least 132 px and at least the beside dish at the same height, so the dish never shrinks as the
// block grows; under 300 px wide no beside dish is over 52 px, so stacked from 132 px. Whole px.
const LEAST_COLUMN_PX = 136;
const EDGE_PX = 6;
const STACK_GAP_PX = 8;
const LINES_PX = 18 + 14 + 14 + 2 * 5;
const RING_BORDER = 2;
const SIDE_PX = 12;
const besideDish = (height, width) => Math.floor(Math.min(width - STATUS_SIZES.tall.left - LEAST_COLUMN_PX - 2 * SIDE_PX,
  Math.max(STATUS_SIZES.tall.dish, height - STRIP_H - 2 * RING_BORDER - 2 * EDGE_PX)));
const stackedDish = (height, width) => Math.floor(Math.min(width - 2 * SIDE_PX,
  height - STRIP_H - 2 * RING_BORDER - 2 * EDGE_PX - STACK_GAP_PX - LINES_PX));
// A tall dish over 132 px: its dots, marks, arc and centre ring grow by the square root of the
// dish's growth (x1.5 at 296 px, so the largest does not read heavy); its ring lines stay 1 px, its
// rim squares 13 px, its padding 17 px.
const grown = (dish, stacked = false) => {
  const k = Math.sqrt(dish / STATUS_SIZES.tall.dish), tall = STATUS_SIZES.tall;
  return { ...tall, dish, stacked, scale: k, dot: tall.dot * k, mark: tall.mark * k, arc: tall.arc * k };
};
export const statusSize = (height, width = TALL_MIN_W) => {
  const beside = fits(STATUS_SIZES.tall, height) && width >= TALL_MIN_W ? besideDish(height, width) : 0;
  const stacked = stackedDish(height, width);
  if (stacked >= STATUS_SIZES.tall.dish && stacked >= beside) return grown(stacked, true);
  if (beside) return beside === STATUS_SIZES.tall.dish ? STATUS_SIZES.tall : grown(beside);
  return fits(STATUS_SIZES.short, height) ? STATUS_SIZES.short : STATUS_SIZES.small;
};
// The words' column: beside the dish, what the dish, the padding and the gap leave; stacked, the
// block less 12 px a side.
export const wordsColumn = (size, width) => (size.stacked ? width - 2 * SIDE_PX : width - size.left - size.dish - GAP_PX - RIGHT_PX);
// The dish's drawn radius in px: radius 1 of radar.js.
export const dishRadius = (size) => size.dish / 2 - size.pad;

// Between the dish and the words, and at the header's right.
const GAP_PX = 12;
const RIGHT_PX = 12;
// The words: the headline, then the split and the next line. Line heights are px strings: a bare
// number is a multiple of the font size in the kit.
export const HEAD_FONT_PX = 15;
export const LINE_FONT_PX = 11.5;
const HEAD_LINE_PX = 18;
const LINE_LINE_PX = 14;
const px = (n) => `${n}px`;
// The next line's agent keeps this many letters before it is cut; its space gives way first.
const NAME_KEEP = 5;
const SPACE_SHRINK = 1000;
const NEXT_GAP_PX = 5;
const MORE = "›";
// The least of a space worth drawing: one letter and its ellipsis.
const SPACE_LEAST_PX = 12;

// What the next line draws in a words column `column` px wide, by the text estimate (labels.js
// `textPx`), so the wait is never cut: the space, cut first, is left out once it has no room;
// then `›`; then the word Next; then the name gives up the few letters it keeps and is cut as far
// as it must be. -> {word, space, wait (its text), more, agentMin, whole: a name no longer than
// the letters it keeps, drawn at its own width and never cut}.
export function fitNext({ agent, space, wait }, column) {
  const w = (s) => textPx(s, LINE_FONT_PX);
  const chars = [...agent];
  const keep = chars.length > NAME_KEEP ? `${chars.slice(0, NAME_KEEP).join("")}…` : agent;
  const need = (widths) => widths.reduce((a, b) => a + b, 0) + NEXT_GAP_PX * (widths.length - 1);
  const waitText = (withSpace) => (wait ? (withSpace ? `${SEPARATOR.trim()} ${wait}` : wait) : null);
  const tail = (withSpace) => (wait ? [w(waitText(withSpace))] : []);
  if (space && need([w(NEXT), w(agent), w(space), ...tail(true), w(MORE)]) - w(space) + SPACE_LEAST_PX <= column) {
    return { word: true, space: true, wait: waitText(true), more: true, agentMin: w(keep), whole: keep === agent };
  }
  if (need([w(NEXT), w(keep), ...tail(false), w(MORE)]) <= column) return { word: true, space: false, wait: waitText(false), more: true, agentMin: w(keep), whole: keep === agent };
  if (need([w(NEXT), w(keep), ...tail(false)]) <= column) return { word: true, space: false, wait: waitText(false), more: false, agentMin: w(keep), whole: keep === agent };
  const rest = column - need([...tail(false), 0]);
  return { word: false, space: false, wait: waitText(false), more: false, agentMin: Math.max(0, Math.min(w(keep), rest)), whole: false };
}
const LINES_GAP_PX = 5;
// The `tab` control, in the strip's right end, 8 px in: 16 px high and centred in the strip, its
// focus ring a clear border inside those 16 px (drawn only when focused, so nothing moves), its
// 10 px text on the 12 px line left inside.
const TAB_H = 16;
const TAB_FONT_PX = 10;
const TAB_INSET_PX = 8;
// A waiting mark's backing disc (tall): its icon's box and a little more, in the chrome colour,
// so a ring's line does not run through the mark.
const MARK_BACK_PX = 1.5;
// The opacity of a working agent's dot and an idle one's (of muted): idle the quieter, both
// quieter than a waiting agent's mark.
export const DOT_OPACITY = Object.freeze({ working: 0.9, idle: 0.6 });

const TAU = Math.PI * 2;

// A rim mark (tall): the space's letter, bold, white, on a rounded square of its colour
// (timeline.js `spaceMarks`), as the list's mark, smaller. It is drawn where the square fits
// outside the ring with labels.js's clearance, else the letter alone.
export const RIM_SQUARE_PX = 13;
const RIM_SQUARE_RADIUS = 3.5;
const RIM_LETTER_PX = 8.5;
export const MARK_TEXT = "#ffffff";
const RIM_CLEAR_PX = 4;
export const rimSquareFits = (size, ring) => ring + RIM_CLEAR_PX + RIM_SQUARE_PX <= size.dish / 2;

// A full circle as two arcs, into the path being built.
// A round box of whole-pixel side `d` centred as near (x, y) as whole pixels allow.
const roundBox = (x, y, d) => div().absolute().left(Math.round(x - d / 2)).top(Math.round(y - d / 2)).w(d).h(d).rounded_full();
// A circle about the dish's centre as a round box: left = round(c − r), side = D − 2·left, so every
// such circle is concentric, its box on whole pixels.
const ringBox = (D, r) => {
  const left = Math.round(D / 2 - r);
  return div().absolute().left(left).top(left).w(D - 2 * left).h(D - 2 * left).rounded_full();
};
// The side of ringBox's box; its 1 px border line runs half a pixel inside half of it.
const ringSide = (D, r) => D - 2 * Math.round(D / 2 - r);
// All of one kind of circle in one box over the whole dish.
const layer = (D, kids) => div().absolute().left(0).top(0).w(D).h(D).children(kids);

const pathEl = (pb, colour, side) => window.paint_path(pb.build(), Background.solid(colour)).absolute().left(0).top(0).w(side).h(side);

// The tall dish's marks, each agent's its own control: a box about its mark, on whole pixels inside
// the dish, holding the mark (a dot, or the status icon on its chrome disc), lit under the pointer,
// with the agent's hover; a press goes to the agent (on.go) and stops there, so the header's own
// press does not run. Drawn least urgent first (on.rank, the model's urgency order), so where two
// marks' drawn shapes overlap the more urgent is on top. The boxes come from `markBoxes`, worked
// out once per picture and dish size (render reads them back).
const MARK_HIT_PX = 16;
// Each mark's press box, from its drawn square ({l, t, v}: whole-pixel left, top and side; the
// mark is the circle inscribed in it) in a dish D px across: the largest side, from max(16, v + 4)
// down by 2 px (so the mark stays exactly centred), whose box comes no nearer to another mark's
// centre than that mark's radius, so it reaches no other drawn circle; where even v + 4 does not
// fit, the mark's own square. -> [{l, t, side}], in the marks' order. About n² tests to find each
// mark's neighbours, then at most a few sizes against those.
export function markBoxes(marks, D) {
  const boxAt = (m, side) => {
    const hold = (n) => Math.max(0, Math.min(D - side, n));
    return { l: hold(m.l - (side - m.v) / 2), t: hold(m.t - (side - m.v) / 2), side };
  };
  // Box b stays off o's circle: its nearest point to o's centre is no nearer than o's radius,
  // so no pixel of b has its centre inside the circle.
  const clear = (b, o) => {
    const cx = o.l + o.v / 2, cy = o.t + o.v / 2, r = o.v / 2;
    const dx = Math.max(b.l - cx, 0, cx - (b.l + b.side)), dy = Math.max(b.t - cy, 0, cy - (b.t + b.side));
    return dx * dx + dy * dy >= r * r;
  };
  return marks.map((m, i) => {
    const full = Math.max(MARK_HIT_PX, m.v + 4) + ((Math.max(MARK_HIT_PX, m.v + 4) - m.v) % 2);
    const big = boxAt(m, full);
    const near = marks.filter((o, j) => j !== i && !clear(big, o));
    for (let side = full; side >= m.v + 4; side -= 2) {
      const b = boxAt(m, side);
      if (near.every((o) => clear(b, o))) return b;
    }
    return boxAt(m, m.v);
  });
}
// The boxes kept per picture (the layout object) and dish: a render with nothing changed, as on a
// pointer move, works nothing out.
const boxesKept = new WeakMap();
function keptBoxes(layout, key, work) {
  let byKey = boxesKept.get(layout);
  if (!byKey) boxesKept.set(layout, (byKey = new Map()));
  if (!byKey.has(key)) byKey.set(key, work());
  return byKey.get(key);
}
function tallMarks(layout, at01, size, D, dotSide, t, on) {
  const iconSide = Math.round(2 * size.mark);
  // The icon at whole px (a glyph drawn at a fractional size blurs), on a disc 1.5 px wider on
  // each side (times the dish's growth), its diameter rounded to whole px.
  const disc = Math.round(iconSide + 2 * MARK_BACK_PX * (size.scale ?? 1));
  const rank = (b) => on?.rank?.get(b.key) ?? Infinity;
  const plan = keptBoxes(layout, `${D}:${dotSide}:${disc}:${on ? "on" : ""}`, () => {
    const ordered = layout.blips.map((b, i) => [b, i]).sort(([a, i], [b, j]) => rank(b) - rank(a) || j - i).map(([b]) => b);
    const squares = ordered.map((b) => {
      const p = at01(b), v = b.status === "done" || b.status === "blocked" ? disc : dotSide;
      return { l: Math.round(p.x - v / 2), t: Math.round(p.y - v / 2), v };
    });
    return { ordered, squares, boxes: markBoxes(squares, D) };
  });
  return plan.ordered.map((b, k) => {
    const p = at01(b), waits = b.status === "done" || b.status === "blocked";
    const { l: lv, t: tv, v } = plan.squares[k];
    const { l: lh, t: th, side } = plan.boxes[k];
    const look = waits ? t.chrome : alpha(t.muted, DOT_OPACITY[b.status] ?? DOT_OPACITY.working);
    // An absolute child is placed inside its parent's border: the control drawn as the mark has one.
    const glyph = (inset = 0) => {
      const li = Math.round(p.x - iconSide / 2), ti = Math.round(p.y - iconSide / 2);
      return svg(icon(statusIcon(b))).absolute().left(li - lv - inset).top(ti - tv - inset).size(iconSide).flex_none().text_color(statusColor(t, b.status));
    };
    let el = div().id(`mark:${b.key}`).absolute().left(lh).top(th).w(side).h(side);
    if (side === v) {
      // No room past the mark: the control is the mark itself, its ring a 2 px border over its edge
      // in the accent colour under the keyboard, its look the hover background under the pointer.
      el = el.rounded_full().bg(look).hover((s) => s.bg(t.hover));
      if (waits) el = el.child(glyph(RING_PX));
    } else {
      const mark = waits ? div().relative().flex_none().w(disc).h(disc).rounded_full().bg(look).child(glyph())
        : div().flex_none().w(dotSide).h(dotSide).rounded_full().bg(look);
      el = el.flex().items_center().justify_center().rounded(MARK_HOVER_RADIUS).hover((s) => s.bg(t.hover)).child(mark);
    }
    const tip = on?.tips?.get(b.key) ?? "";
    el = withRing(el, t).tooltip(tip).accessibility_label(tip);
    if (!on) return el;
    const go = (key, place, cx) => {
      cx?.stop_propagation?.();
      on.go(key, place);
    };
    return pressable(el, b.key, go, { focus: on.focusOf?.(b.key) ?? null, press: on.press });
  });
}
const MARK_HOVER_RADIUS = 4;

// The dish: its rings and slice lines in the border colour (one path), the space the person is
// in as one stroked arc on the rim in the foreground colour, every working or idle agent a small
// muted dot (one path each), a blocked or done agent a mark in its status colour (tall: its status
// icon on a chrome disc; short: a filled dot for blocked, an open ring for done), the rim marks
// (tall), and the centre's pulse or still ring. No names: the list is the key.
function dishEl(size, layout, numbers, current, t, interrupt, pulse, marks, square, on) {
  const D = size.dish, R = dishRadius(size), c = D / 2;
  const at = (a, r) => ({ x: c + r * Math.sin(a), y: c - r * Math.cos(a) });
  const kids = [];
  const ringRadii = [RINGS.working.outer, RINGS.done.outer, RINGS.blocked.outer, RINGS.core].map((r) => r * R);
  kids.push(layer(D, ringRadii.map((r) => ringBox(D, r).border(1).border_color(t.border))).id("status-rings"));
  if (layout.slices.length > 1) {
    const slices = PathBuilder.stroke(1);
    for (const s of layout.slices) {
      const p = at(s.a0, RINGS.core * R), q = at(s.a0, RINGS.working.outer * R);
      slices.move_to(p.x, p.y).line_to(q.x, q.y);
    }
    kids.push(pathEl(slices, t.border, D).id("status-slices"));
  }
  const here = layout.slices.find((s) => s.space === current);
  if (here) {
    // On the outer ring's line: the middle of its box's 1 px border.
    const outer = RINGS.working.outer * R, rim = ringSide(D, outer) / 2 - 0.5, span = here.a1 - here.a0;
    if (span >= TAU - 1e-9) kids.push(ringBox(D, outer).border(size.arc).border_color(t.foreground).id("status-here"));
    else {
      const pb = PathBuilder.stroke(size.arc);
      const inset = Math.min(0.04, span * 0.1), a0 = here.a0 + inset, a1 = here.a1 - inset;
      const p = at(a0, rim), q = at(a1, rim);
      pb.move_to(p.x, p.y).arc_to(rim, rim, 0, a1 - a0 > Math.PI, true, q.x, q.y);
      kids.push(pathEl(pb, t.foreground, D).id("status-here"));
    }
  }
  const at01 = (b) => ({ x: c + b.x * R, y: c + b.y * R });
  // A dot is round(2 × its radius) px across, at whole pixels.
  const dotSide = Math.round(2 * size.dot);
  const waiting = layout.blips.filter((b) => b.status === "done" || b.status === "blocked")
    .sort((a, b) => (a.status === b.status ? 0 : a.status === "done" ? -1 : 1));
  if (size.numbers) kids.push(layer(D, tallMarks(layout, at01, size, D, dotSide, t, on)).id("status-marks"));
  else {
    for (const [status, opacity] of Object.entries(DOT_OPACITY)) {
      const dots = layout.blips.filter((b) => b.status === status);
      if (!dots.length) continue;
      kids.push(layer(D, dots.map((b) => roundBox(at01(b).x, at01(b).y, dotSide).bg(alpha(t.muted, opacity)))).id(`status-${status}`));
    }
  }
  if (waiting.length && !size.numbers) {
    const done = waiting.filter((b) => b.status === "done"), blocked = waiting.filter((b) => b.status === "blocked");
    // As wide as the mark's diameter, whole px: an open ring with a 1.2 px line, a filled dot.
    const markSide = Math.round(2 * size.mark);
    if (done.length) kids.push(layer(D, done.map((b) => roundBox(at01(b).x, at01(b).y, markSide).border(1.2).border_color(t.done))).id("status-done"));
    if (blocked.length) kids.push(layer(D, blocked.map((b) => roundBox(at01(b).x, at01(b).y, markSide).bg(t.blocked))).id("status-blocked"));
  }
  for (const n of numbers) {
    const fill = markFill(marks?.get(n.space)?.color, t);
    // On whole pixels, rounded away from the centre so it keeps its room from the ring.
    const away = (v, len) => Math.max(0, Math.min(D - len, v + len / 2 > c ? Math.ceil(v) : Math.floor(v)));
    let mark = div().id(`key:${n.space}`).absolute().left(away(n.x, n.w)).top(away(n.y, n.h)).w(n.w).h(n.h).flex().items_center().justify_center()
      .line_height(1).font_weight(700);
    // A square in the space's colour with the letter in white, the current one outlined in the
    // foreground colour; where no square fits, the letter alone in the space's colour.
    if (square) {
      mark = mark.rounded(RIM_SQUARE_RADIUS).bg(fill).text_size(RIM_LETTER_PX).text_color(MARK_TEXT);
      if (n.space === current) mark = mark.border(1).border_color(t.foreground);
    } else mark = mark.text_size(KEY_FONT_PX).text_color(fill);
    kids.push(mark.child(n.text));
  }
  const core = () => ringBox(D, RINGS.core * R);
  if (pulse) kids.push(core().bg(t.blocked).loop("opacity", { from: 0.1, to: 0.35, period: CENTRE_PULSE_MS }));
  else if (interrupt) kids.push(core().border(Math.min(2 * (size.scale ?? 1), size.arc)).border_color(t.blocked).opacity(RING_OPACITY));
  return div().id("status-dish").relative().flex_none().w(D).h(D).children(kids);
}

const PART_COLOUR = { blocked: "blocked", done: "done", muted: "muted" };
const oneLine = (el, size, lineH) => el.text_size(size).line_height(px(lineH)).whitespace_nowrap().overflow_hidden();

// The lines (the size's count): the headline; the split, each part in its colour (blocked and done
// semibold, each shrinking to an ellipsis); the next agent, its name in the foreground colour, its
// space and wait muted. Where the column is narrow the space is cut first, then the name down to
// its first NAME_KEEP letters; the wait is never cut. An empty third line keeps its height; the
// small size draws no third line.
function wordsEl(lines, t, column, count, stacked) {
  let head = oneLine(div().id("status-headline"), HEAD_FONT_PX, HEAD_LINE_PX).text_ellipsis().font_weight(600)
    .text_color(t.foreground).child(lines.headline);
  let split = oneLine(div().id("status-split").flex().flex_row(), LINE_FONT_PX, LINE_LINE_PX)
    .children(lines.split.flatMap((p, i) => [
      ...(i ? [div().flex_none().text_color(t.muted).child(SEPARATOR)] : []),
      div().flex_initial().min_w(0).overflow_hidden().text_ellipsis().font_weight(p.kind === "muted" ? 400 : 600)
        .text_color(t[PART_COLOUR[p.kind]]).child(p.text),
    ]));
  let next = oneLine(div().id("status-next").flex().flex_row().items_center().gap(NEXT_GAP_PX).h(LINE_LINE_PX), LINE_FONT_PX, LINE_LINE_PX);
  if (lines.next) {
    const fit = fitNext(lines.next, column);
    const cut = (el) => el.flex_initial().overflow_hidden().text_ellipsis();
    next = next
      .children(fit.word ? [div().id("next-word").flex_none().text_color(t.muted).child(NEXT)] : [])
      .child((fit.whole ? div().id("next-agent").flex_none() : cut(div().id("next-agent")).flex_shrink(1).min_w(fit.agentMin))
        .font_weight(600).text_color(t.foreground).child(lines.next.agent))
      .children(fit.space ? [cut(div().id("next-space")).flex_shrink(SPACE_SHRINK).min_w(0).text_color(t.muted).child(lines.next.space)] : [])
      .children(fit.wait ? [div().id("next-wait").flex_none().text_color(t.muted).child(fit.wait)] : [])
      .children(fit.more ? [div().id("next-more").flex_none().text_color(t.dim).child(MORE)] : []);
  }
  // Stacked, each line centred under the dish.
  if (stacked) {
    head = head.w_full().text_center();
    split = split.w_full().justify_center();
    next = next.w_full().justify_center();
  }
  const words = div().id("status-words").flex().flex_col().gap(LINES_GAP_PX).min_w(0);
  return (stacked ? words.flex_none().w_full().items_center() : words.flex_1()).child(head).child(split)
    .children(count > 2 ? [next] : []);
}

// width, height: the block's size (`statusSize`). layout: layoutRadar's, for the listed agents.
// numbers: placeRimNumbers' result, each space's letter (none for the short and small sizes); marks: timeline.js
// `spaceMarks`, for their colours; square: draw each as a square of that colour, else the letter alone. current: the space the person is
// in, or null. lines: words.js `statusLines`. tip: the header's hover (words.js `centreHover`),
// or "". interrupt, pulse: as the radar's centre. opens: {focus, open, press} makes the header
// one control doing what the radar's centre does (`press(position, local)` hears each left
// press), or null. tab: {focus, open}: the `tab` control, which opens the large tab. agents:
// {go(key, place), press, focusOf(key), tips, rank} makes each mark of the tall dish a control
// that goes to its agent (`tallMarks`), or null.
export function drawStatus({ width = TALL_MIN_W, height, t, layout, numbers = [], marks = null, square = false, current = null, lines, tip = "", interrupt = false, pulse = false, opens = null, tab, agents = null }) {
  const size = statusSize(height, width);
  const label = [lines.headline, lines.split.map((p) => p.text).join(SEPARATOR), lines.next && `${NEXT} ${lines.next.agent} ${lines.next.place}`]
    .filter(Boolean).join(SEPARATOR);
  const tabEl = button("status:tab", tab.focus, "Open in a tab", (cx) => {
    cx?.stop_propagation?.();
    tab.open();
  }, t).absolute().right(TAB_INSET_PX).top((STRIP_H - TAB_H) / 2)
    .px(6 - RING_PX).h(TAB_H).text_size(TAB_FONT_PX).line_height(`${TAB_H - 2 * RING_PX}px`).bg(t.surface).text_color(t.muted)
    .tooltip("Open in a tab").child("tab");
  // The strip: no handler, no press kept, so Herdr moves the window from a drag on it; a click on
  // it does nothing. Only the tab button in it is a control, and keeps its own press.
  const strip = div().id("status-grip").relative().flex_none().w_full().h(STRIP_H).flex().items_center().justify_center()
    .child(div().id("status-grip-mark").flex_none().w(GRIP_W).h(GRIP_H).rounded(GRIP_H / 2).bg(t.border))
    .child(tabEl);
  // Every header has the focus ring's border, clear at rest, so becoming a control moves nothing.
  // The short and small sizes: dish and words centred in the header's height. The tall size sits
  // at the top, 6 px in: beside, the words centred on the dish's height; stacked, a column, the
  // dish centred in the width and the lines 8 px under it. Below that, the block's chrome.
  let el = div().id("status").relative().flex_1().min_h(0).w_full().flex().overflow_hidden();
  if (size.stacked) el = el.flex_col().items_center().pt(EDGE_PX).gap(STACK_GAP_PX).pl(SIDE_PX - RING_PX).pr(SIDE_PX - RING_PX);
  else {
    el = el.flex_row().gap(GAP_PX).pl(size.left - RING_PX).pr(RIGHT_PX - RING_PX);
    el = size.name === "tall" ? el.items_start().pt(EDGE_PX) : el.items_center();
  }
  let words = wordsEl(lines, t, wordsColumn(size, width), size.lines, size.stacked);
  if (size.name === "tall" && !size.stacked) words = words.h(size.dish).justify_center();
  el = withRing(el, t)
    .accessibility_label(tip ? `${label}${SEPARATOR}${tip}` : label)
    .child(dishEl(size, layout, numbers, current, t, interrupt, pulse, marks, square, agents))
    .child(words);
  if (tip) el = el.tooltip(tip);
  if (opens) {
    const press = opens.press ? (_key, position, button, local) => {
      if (button === "left") opens.press(position, local);
    } : null;
    el = pressable(el.hover((s) => s.bg(t.hover)), "centre", opens.open, { focus: opens.focus, press });
  }
  // The block: the strip, then the header, the only press target, below it.
  return div().id("status-block").size_full().flex().flex_col().child(strip).child(el);
}
