// The `newSpace` prop: the timeline's header gets a "+" that makes a new space (Herdr's
// `space.new`), and a right press on a space's row opens Herdr's own menu for that space
// (rename, worktrees, close). Off, the header and the right press are as before.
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

const kidsOf = (n) => kit.nodeOf(n).kids.map(kit.nodeOf).filter(Boolean);
const headerOf = (tree) => kidsOf(kit.byId(tree, "timeline"))[0];
const calls = (n, name) => kit.nodeOf(n).calls.filter(([k]) => k === name).map(([, a]) => a);
const downOf = (n, button) => kit.nodeOf(n)?.calls.find(([k, a]) => k === "on_mouse_down" && a[0] === button)?.[1][1] ?? null;
const rightPress = (tree, id) => {
  const cx = kit.fakeCx();
  downOf(kit.byId(tree, id), "right")({ button: "right", click_count: 1, position: { x: 10, y: 10 } }, cx);
  return cx;
};

test("off by default: the header is the icon, the title and the five window buttons, and a right press on a space row opens nothing", async () => {
  for (const view of ["timeline", "both"]) {
    fixture();
    const { view: copy, render } = await mount({ view });
    assert.equal(copy.props.newSpace, false);
    const tree = render();
    assert.equal(kit.byId(tree, "space-new"), null, view);
    assert.deepEqual(kidsOf(headerOf(tree)).slice(2).map((n) => kit.idOf(n)), ["window:1h", "window:today", "window:24h", "window:72h", "window:7d"]);
    rightPress(tree, "group:s2");
    assert.equal(host.overlays.length, 0, view);
    assert.deepEqual(host.actions, [], view);
  }
});

test("on: a plain + right after the title, apart from the window buttons at the right, with a hover, a tooltip and the focus ring; a click or Enter runs space.new once", async () => {
  fixture();
  const { view, render } = await mount({ view: "timeline", newSpace: true });
  const tree = render();
  const ids = kidsOf(headerOf(tree)).map((n) => kit.idOf(n) ?? null);
  assert.deepEqual(ids.slice(2), ["window:1h", "window:today", "window:24h", "window:72h", "window:7d"], "the window buttons together at the right");
  const title = kidsOf(headerOf(tree))[1];
  assert.deepEqual(kidsOf(title).map((n) => kit.idOf(n) ?? null), ["timeline-toggle", "space-new"], "the + follows the title");
  const plus = kit.byId(tree, "space-new");
  assert.equal(calls(plus, "bg").length, 0, "no chip at rest: it picks no window");
  assert.deepEqual(kit.texts(plus), ["+"]);
  assert.equal(kit.handlerOf(plus, "tooltip"), "new space");
  assert.equal(kit.handlerOf(plus, "accessibility_label"), "new space");
  assert.ok(calls(plus, "hover").length, "a hover");
  assert.ok(calls(plus, "tab_index").length && calls(plus, "track_focus")[0][0] === view.newSpaceFocus, "it takes the keyboard");
  assert.ok(calls(plus, "focus").length, "the focus ring");
  const down = kit.fakeCx();
  kit.handlerOf(plus, "on_mouse_down")({ button: "left", position: { x: 0, y: 0 } }, down);
  assert.equal(down.stopped, 1, "the press is its own: no drag starts");
  kit.handlerOf(plus, "on_click")({}, kit.fakeCx());
  assert.deepEqual(host.actions, [["run", "space.new", undefined]]);
  const cx = kit.fakeCx();
  kit.handlerOf(kit.byId(render(), "space-new"), "on_key_down")({ key: "enter" }, cx);
  assert.deepEqual(host.actions.map(([, n]) => n), ["space.new", "space.new"]);
  assert.equal(host.overlays.length, 0);
});

test("on: the + stays in a collapsed header and in a zoomed one", async () => {
  fixture();
  const { view, render } = await mount({ view: "timeline", newSpace: true });
  view.zoom = { from: Date.now() - 30 * 60000, to: Date.now() };
  let tree = render();
  assert.deepEqual(kidsOf(headerOf(tree)).slice(2).map((n) => kit.idOf(n)), ["zoom-out"]);
  assert.ok(kit.byId(tree, "space-new"));
  view.zoom = null;
  kit.handlerOf(kit.byId(render(), "timeline-toggle"), "on_click")({}, kit.fakeCx());
  tree = render();
  assert.equal(kit.byId(tree, "group:s1"), null, "collapsed");
  assert.ok(kit.byId(tree, "space-new"));
});

test("on: a right press on a space row opens Herdr's own menu for that space, and the click it may bring goes nowhere", async () => {
  fixture();
  const { view, render } = await mount({ view: "timeline", newSpace: true });
  const cx = rightPress(render(), "group:s2");
  assert.equal(cx.stopped, 1);
  assert.deepEqual(host.overlays, [{ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: "s2" } } }]);
  kit.handlerOf(kit.byId(render(), "group:s2"), "on_click")({ click_count: 1 }, kit.fakeCx());
  assert.deepEqual(host.actions, [], "no space.select");
  view.last = {};
  kit.handlerOf(kit.byId(render(), "group:s1"), "on_click")({ click_count: 1 }, kit.fakeCx());
  assert.deepEqual(host.actions, [["run", "space.select", { id: "s1" }]], "a left click still goes");
  assert.equal(host.overlays.length, 1);
});

test("on: a copy opened in a tab takes newSpace along; off, the tab gets the props it always did", async () => {
  for (const [raw, has] of [[{ view: "timeline", newSpace: true }, true], [{ view: "timeline" }, false]]) {
    fixture();
    const { view } = await mount(raw);
    view.openTab();
    const opened = host.actions.find(([, n]) => n === "tab.new");
    assert.equal("newSpace" in opened[2].props, has);
  }
});

test("on: a right press on the row of a space Herdr does not list opens no menu", async () => {
  fixture();
  // An agent whose space Herdr does not list (yet).
  host.agents = [...host.agents, agent("t9", "sX", "stray", "working")];
  const { render } = await mount({ view: "timeline", newSpace: true });
  const tree = render();
  assert.ok(kit.byId(tree, "group:sX"), "the space has a row");
  rightPress(tree, "group:sX");
  assert.equal(host.overlays.length, 0);
});

test("a right press while a left drag is under way does nothing: no menu on a space row, no card on an agent row", async () => {
  fixture();
  const { view, render } = await mount({ view: "timeline", newSpace: true });
  view.drag = { start: 50, end: 80, moved: true, row: true };
  const tree = render();
  rightPress(tree, "group:s2");
  rightPress(tree, "row:t1");
  assert.equal(host.overlays.length, 0);
  view.drag = null;
  rightPress(render(), "row:t1");
  assert.equal(host.overlays.length, 1, "once the drag is over, a right press opens the card");
});

test("a right press on any row during a moved left drag is ignored entirely: the press the drag keeps stays", async () => {
  fixture();
  const { view, render } = await mount({ view: "timeline", newSpace: true });
  view.drag = { start: 50, end: 80, moved: true, row: true };
  const kept = { key: "t1", position: { x: 1, y: 2 }, button: "left", at: Date.now() };
  view.press = kept;
  const tree = render();
  rightPress(tree, "row:t3");
  rightPress(tree, "group:s2");
  assert.equal(view.press, kept);
  assert.equal(host.overlays.length, 0);
});
