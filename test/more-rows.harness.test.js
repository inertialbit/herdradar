// When the rows go on below what the list shows, a small dim mark pinned at its bottom edge says
// more follows; it goes once the list is scrolled to its end. Read from the rows' scroll handle
// by a sample and after a wheel or a resize, never in render and never continuously.
import test from "node:test";
import assert from "node:assert/strict";
import { SENTINELS, agent, mount } from "./harness/view.js";
import { host } from "./harness/herdr.js";
import * as kit from "./harness/gpui-kit.js";

function fixture() {
  host.reset();
  host.theme = { ...SENTINELS };
  host.spaces = [{ id: "s1", name: "web", tabs: [] }, { id: "s2", name: "api", tabs: [] }];
  host.agents = [agent("t1", "s1", "login", "blocked"), agent("t3", "s2", "deploy", "working")];
}

// The rows' scroll area as Herdr would report it: `y` scrolled of `content` px, `view` px shown.
const arg = (n, name) => n?.calls.find(([k]) => k === name)?.[1][0];
const place = (copy, y, content, view) => {
  copy.view.rowsScroll.offset = () => ({ x: 0, y });
  copy.view.rowsScroll.content_size = () => ({ width: 300, height: content });
  copy.view.rowsScroll.viewport_size = () => ({ width: 300, height: view });
};

test("rows below the list: a dim more mark at the bottom edge; at the end, none", async () => {
  fixture();
  const copy = await mount({ view: "timeline" });
  place(copy, 0, 400, 150);
  assert.equal(kit.byId(copy.render(), "timeline-more"), null, "nothing read yet");
  await copy.cx.tick();
  let tree = copy.render();
  const cue = kit.byId(tree, "timeline-more");
  assert.ok(cue, "the mark");
  assert.ok(kit.texts(cue).join("").includes("more"));
  assert.equal(cue.calls.some(([k]) => k.startsWith("on_")), false, "it takes no press");
  assert.ok(kit.byId(tree, "timeline-rows"), "the rows are still there");
  // Scrolled to the end: a wheel over the copy reads the handle again.
  place(copy, 250, 400, 150);
  kit.handlerOf(kit.byId(tree, "herdradar"), "on_scroll_wheel")({}, copy.cx);
  await copy.cx.settle();
  tree = copy.render();
  assert.equal(kit.byId(tree, "timeline-more"), null);
});

test("rows that all fit: no mark, no redraw asked for, and a draw reads nothing", async () => {
  fixture();
  const copy = await mount({ view: "timeline" });
  place(copy, 0, 120, 150);
  await copy.cx.tick();
  assert.equal(kit.byId(copy.render(), "timeline-more"), null);
  let reads = 0;
  const off = copy.view.rowsScroll.offset;
  copy.view.rowsScroll.offset = () => (reads++, off());
  const before = copy.cx.notified;
  kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_scroll_wheel")({}, copy.cx);
  await copy.cx.settle();
  assert.equal(reads, 1, "one read after the wheel");
  assert.equal(copy.cx.notified, before, "unchanged: no redraw");
  copy.render();
  copy.render();
  assert.equal(reads, 1, "render reads nothing");
});

test("a radar-only copy never shows the mark", async () => {
  fixture();
  const radar = await mount({ view: "radar" });
  place(radar, 0, 400, 150);
  await radar.cx.tick();
  assert.equal(radar.view.more, false);
});

test("the mark is read again after a fold, a collapse and its undo, and a key that scrolls a row into view", async () => {
  fixture();
  const copy = await mount({ view: "timeline" });
  const { view, cx } = copy;
  place(copy, 0, 400, 150);
  await cx.tick();
  assert.equal(view.more, true);
  // Each of these redraws on its own; the mark follows without waiting for a sample.
  place(copy, 0, 120, 150);
  view.last = {};
  view.toggleGroup("s1", cx);
  await cx.settle();
  assert.equal(view.more, false, "after a fold");
  place(copy, 0, 400, 150);
  view.last = {};
  view.toggleTimeline(cx);
  await cx.settle();
  assert.equal(view.more, false, "collapsed: no rows, no mark");
  assert.equal(kit.byId(copy.render(), "timeline-more"), null);
  view.last = {};
  view.toggleTimeline(cx);
  await cx.settle();
  assert.equal(view.more, true, "expanded again");
  place(copy, 250, 400, 150);
  const tree = copy.render();
  kit.handlerOf(kit.byId(tree, "group:s1"), "on_key_down")({ key: "down" }, cx);
  await cx.settle();
  assert.equal(view.more, false, "after a key moved and scrolled");
});

test("while the mark shows, the rows end with room as tall as it, so it never covers the last row at the end", async () => {
  fixture();
  const copy = await mount({ view: "timeline" });
  place(copy, 0, 400, 150);
  await copy.cx.tick();
  const rows = kit.nodeOf(kit.byId(copy.render(), "timeline-rows"));
  const last = kit.nodeOf(rows.kids.at(-1));
  assert.equal(kit.idOf(last), "timeline-more-room");
  assert.equal(arg(last, "h"), 12);
});

test("at the list's end the mark goes, whether the kit scrolls into its spacer or not, and the offset's sign aside", async () => {
  fixture();
  const copy = await mount({ view: "timeline" });
  const { view } = copy;
  // Measured at the end: offset 74, viewport 442, content 528 with the mark's 12 px spacer drawn.
  for (const y of [74, -74]) {
    view.more = true;
    place(copy, y, 528, 442);
    view.readMore();
    assert.equal(view.more, false, `spacer drawn, offset ${y}`);
    // The spacer gone with the mark: the content 12 px shorter, and the mark stays off.
    place(copy, y, 516, 442);
    view.readMore();
    assert.equal(view.more, false, `no spacer, offset ${y}`);
  }
  // A row (24 px) still below: on, with or without the spacer.
  view.more = false;
  place(copy, 50, 516, 442);
  view.readMore();
  assert.equal(view.more, true, "a row hidden");
  place(copy, 50, 528, 442);
  view.readMore();
  assert.equal(view.more, true, "still, with the spacer drawn");
  // Within 4 px of the end: off.
  place(copy, 70, 528, 442);
  view.readMore();
  assert.equal(view.more, false, "4 px short of the end is the end");
});
