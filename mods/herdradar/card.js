// Draws the details card for one agent: where it is, its status and program, how
// long it has been in that status, its last few changes and a Go to agent button.
// It shows nothing else (no terminal text, no title, no folder).
import { div, svg } from "gpui-kit";
import { icon, statusIcon } from "./icons.js";
import { keepPress, RING_PX, statusColor, withRing } from "./draw-radar.js";
import { changeText, rowName, waitWords } from "./words.js";

const ICON_PX = 14;

const statusGlyph = (item, t) => svg(icon(statusIcon(item))).size(ICON_PX).flex_none().text_color(statusColor(t, item.status));

// A button that a click, Enter or Space presses; focus is a handle made in init. It has its focus
// ring (draw-radar.js `withRing`): its padding is RING_PX less than its look wants.
export function button(id, focus, label, act, t) {
  return withRing(keepPress(div().id(id)).flex().flex_row().items_center().gap(4).flex_none().cursor_pointer()
    .rounded(4).tab_index(0).track_focus(focus), t)
    .hover((s) => s.bg(t.hover))
    .accessibility_label(label)
    .on_click((_e, cx) => act(cx))
    .on_key_down((e, cx) => {
      if (e.key !== "enter" && e.key !== "space") return;
      cx.stop_propagation();
      act(cx);
    });
}

function closeButton(id, focus, onClose, t) {
  return button(id, focus, "Close", onClose, t).p(2 - RING_PX).tooltip("Close")
    .child(svg(icon("close")).size(12).flex_none().text_color(t.muted));
}

const line = (text, color) => div().text_size(11).text_color(color).overflow_hidden().whitespace_nowrap().text_ellipsis().child(text);

// item: the agent (model.js item, with inbox.js `applyProviders` applied; `provider` names
// where its state came from) or null when it is gone. since: when its status
// began, or null. changes: recent()'s result. focus: {go, close} handles.
export function drawCard({ item, since, changes, now, t, focus, onGo, onClose }) {
  const head = (text) => div().flex().flex_row().items_center().gap(6).flex_none()
    .child(div().flex_1().min_w(0).text_size(12).font_weight(600).text_color(t.foreground)
      .overflow_hidden().whitespace_nowrap().text_ellipsis().child(text))
    .child(closeButton("card:close", focus.close, onClose, t));
  const card = div().id("card").size_full().flex().flex_col().gap(4).p(10).bg(t.popover);
  if (!item) return card.child(head("agent gone")).child(line("This agent is no longer running.", t.muted));

  const status = div().flex().flex_row().items_center().gap(6).flex_none()
    .child(statusGlyph(item, t))
    .child(div().text_size(11).text_color(statusColor(t, item.status)).child(item.status));
  const history = changes.length
    ? changes.map((c) => line(changeText(c), t.muted))
    : [line("no changes recorded", t.dim)];
  const go = button("card:go", focus.go, "Go to agent", onGo, t).px(8 - RING_PX).py(3 - RING_PX).bg(t.raised)
    .child(svg(icon("focus")).size(12).flex_none().text_color(t.foreground))
    .child(div().text_size(11).text_color(t.foreground).child("Go to agent"));
  const program = item.app ? [line(item.app, t.muted)] : [];
  const source = item.provider ? [line(`from ${item.provider}`, t.muted)] : [];
  return card
    .child(head(rowName(item, "none")))
    .child(status)
    .children(program)
    .child(line(waitWords(item.status, since, now), t.foreground))
    .children(source)
    .child(div().flex().flex_col().gap(1).pt(2).children(history))
    .child(div().flex_1())
    .child(div().flex().flex_row().child(go));
}
