// The `folded` prop: every space starts folded but the one you are in; a click on a space row goes
// there and so opens it; spaces opened only by passing through fold again when the pointer leaves
// the block; the chevron's choice wins and is kept. Off, nothing changes.
import test from "node:test";
import assert from "node:assert/strict";
import { SENTINELS, agent, mount, built } from "./harness/view.js";
import { host } from "./harness/herdr.js";
import * as kit from "./harness/gpui-kit.js";
import { icon } from "../mods/herdradar/icons.js";
import { RECT_LIMIT, drawUnits } from "../mods/herdradar/timeline.js";
import { meter, SLICE_MOST } from "../mods/herdradar/slices.js";
import { START, withClock, busyCopy, modelOf } from "./harness/busy-copy.js";

const GROUPS_KEY = "herdradar.timeline.groups";
const OPENED_KEY = "herdradar.timeline.opened";
const MIN = 60000;

function fixture() {
  host.reset();
  host.theme = { ...SENTINELS };
  host.spaces = [{ id: "s1", name: "web", tabs: [] }, { id: "s2", name: "api", tabs: [] }, { id: "s3", name: "empty", tabs: [] }];
  host.agents = [
    agent("t1", "s1", "login", "blocked", { since: Date.now() - 6 * MIN }),
    agent("t2", "s1", "signup", "done", { since: Date.now() - 14 * MIN }),
    agent("t3", "s2", "deploy", "working"),
    agent("t4", "s2", "docs", "idle"),
  ];
  host.terminals = [];
  // The person is in api (s2), on deploy.
  host.focused = { ...host.focused, space: "s2", tab: "tab-t3", pane: "p-t3", terminal: "t3", agent: "t3" };
  host.agents[2].focused = true;
}

// Herdr shows another space: render hears it, and a task the render started follows it.
async function moveTo(copy, space) {
  host.focused = { ...host.focused, space };
  copy.render();
  await copy.cx.settle();
}

const ids = (tree, prefix) => kit.all(tree).map((n) => kit.idOf(n) ?? "").filter((id) => id.startsWith(prefix));
const rows = (copy) => ids(copy.render(), "row:");
const chevron = (copy, space) => kit.texts(kit.byId(copy.render(), `group:${space}`))[0];
const hover = (copy, over) => {
  const cx = kit.fakeCx();
  kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_hover")(over, cx);
  return cx;
};
const icons = (n) => kit.all(n).filter((x) => x.kind === "svg").map((x) => x.path);

test("folded on: every space is folded but the one you are in; an empty space is a bare row", async () => {
  fixture();
  const copy = await mount({ view: "timeline", folded: true });
  assert.deepEqual(rows(copy), ["row:t3", "row:t4"]);
  assert.equal(chevron(copy, "s1"), "▸");
  assert.equal(chevron(copy, "s2"), "▾");
  assert.deepEqual(kit.texts(kit.byId(copy.render(), "group:s3")), ["E", "empty"]);
  // A waiting agent does not open its space; the folded row carries its marks and track.
  const s1 = kit.byId(copy.render(), "group:s1");
  assert.deepEqual(icons(s1), [icon("agent-blocked"), icon("agent-done")]);
  assert.equal(modelOf(copy).groups.find((g) => g.space === "s1").track.key, "space:s1");
  host.agents[3] = agent("t4", "s2", "docs", "idle");
  host.agents[0] = agent("t1", "s1", "login", "blocked");
  host.agents.push(agent("t5", "s1", "extra", "blocked"));
  await copy.cx.tick();
  await built(copy);
  assert.equal(chevron(copy, "s1"), "▸", "a new blocked agent does not open it");
  assert.equal(host.storage.get(GROUPS_KEY), undefined, "a default is not a choice: nothing stored");
  assert.equal(host.storage.get(OPENED_KEY), undefined);
});

test("folded on: when the current space changes with the pointer away, the new one opens and the old one folds", async () => {
  fixture();
  const copy = await mount({ view: "timeline", folded: true });
  await moveTo(copy, "s1");
  assert.deepEqual(rows(copy), ["row:t1", "row:t2"]);
  assert.equal(chevron(copy, "s2"), "▸");
  // Herdr's active space wins over its focus, as for the highlight.
  host.spaces[1].active = true;
  copy.render();
  await copy.cx.settle();
  assert.deepEqual(rows(copy), ["row:t3", "row:t4"]);
});

test("folded on: a click on a space row goes there and opens it; the space left stays open while the pointer is over the block, and folds when it leaves", async () => {
  fixture();
  const copy = await mount({ view: "timeline", folded: true });
  hover(copy, true);
  kit.handlerOf(kit.byId(copy.render(), "group:s1"), "on_click")({}, kit.fakeCx());
  assert.deepEqual(host.actions.at(-1), ["run", "space.select", { id: "s1" }]);
  // Herdr goes there; the click's space opens, and no other folds (no accordion).
  await moveTo(copy, "s1");
  assert.deepEqual(rows(copy), ["row:t1", "row:t2", "row:t3", "row:t4"]);
  // The pointer leaves: the space passed through folds, the one you are in stays open.
  const cx = hover(copy, false);
  assert.ok(cx.notified >= 1, "redrawn at once");
  assert.deepEqual(rows(copy), ["row:t1", "row:t2"]);
  assert.equal(host.storage.get(GROUPS_KEY), undefined);
  assert.equal(host.storage.get(OPENED_KEY), undefined);
});

test("folded on: a pointer move over the block counts as over it, should the entry not have been heard", async () => {
  fixture();
  const copy = await mount({ view: "timeline", folded: true });
  kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_mouse_move")({ position: { x: 5, y: 5 }, local_position: { x: 5, y: 5 } }, kit.fakeCx());
  await moveTo(copy, "s1");
  assert.deepEqual(rows(copy), ["row:t1", "row:t2", "row:t3", "row:t4"]);
  hover(copy, false);
  assert.deepEqual(rows(copy), ["row:t1", "row:t2"]);
});

test("folded on: a chevron's open is kept: it stays open when you leave, and after a restart", async () => {
  fixture();
  let copy = await mount({ view: "timeline", folded: true });
  kit.handlerOf(kit.byId(copy.render(), "fold:s1"), "on_click")({}, kit.fakeCx());
  assert.equal(host.actions.filter(([, n]) => n === "space.select").length, 0, "the chevron goes nowhere");
  assert.deepEqual(rows(copy), ["row:t1", "row:t2", "row:t3", "row:t4"], "s2 stays open too");
  assert.equal(host.storage.get(OPENED_KEY), '["s1"]');
  assert.equal(host.storage.get(GROUPS_KEY), undefined);
  hover(copy, true);
  await moveTo(copy, "s3");
  hover(copy, false);
  assert.deepEqual(rows(copy), ["row:t1", "row:t2"], "s1 stays open; s2 folds");
  copy = await mount({ view: "timeline", folded: true });
  assert.deepEqual(rows(copy), ["row:t1", "row:t2"], "after a restart in s3: s1 still open");
});

test("folded on: a chevron's fold is kept, also on the space you are in, and after a restart; opening it again moves it back", async () => {
  fixture();
  let copy = await mount({ view: "timeline", folded: true });
  kit.handlerOf(kit.byId(copy.render(), "fold:s2"), "on_click")({}, kit.fakeCx());
  assert.deepEqual(rows(copy), []);
  assert.equal(host.storage.get(GROUPS_KEY), '["s2"]');
  await moveTo(copy, "s1");
  await moveTo(copy, "s2");
  assert.deepEqual(rows(copy), [], "you are in it, and it stays folded");
  copy = await mount({ view: "timeline", folded: true });
  assert.deepEqual(rows(copy), [], "after a restart");
  copy.view.last = {};
  kit.handlerOf(kit.byId(copy.render(), "fold:s2"), "on_click")({}, kit.fakeCx());
  assert.deepEqual(rows(copy), ["row:t3", "row:t4"]);
  assert.equal(host.storage.get(GROUPS_KEY), undefined);
  assert.equal(host.storage.get(OPENED_KEY), '["s2"]');
});

test("folded on: a click or Enter on a space folded by hand goes there and opens it, clearing the fold without keeping an open", async () => {
  fixture();
  const copy = await mount({ view: "timeline", folded: true });
  // Opened by the chevron, then folded by it: a fold by hand.
  kit.handlerOf(kit.byId(copy.render(), "fold:s1"), "on_click")({}, kit.fakeCx());
  copy.view.last = {};
  kit.handlerOf(kit.byId(copy.render(), "fold:s1"), "on_click")({}, kit.fakeCx());
  assert.equal(host.storage.get(GROUPS_KEY), '["s1"]');
  const cx = kit.fakeCx();
  kit.handlerOf(kit.byId(copy.render(), "group:s1"), "on_click")({}, cx);
  assert.deepEqual(host.actions.at(-1), ["run", "space.select", { id: "s1" }]);
  assert.ok(cx.notified >= 1);
  assert.equal(host.storage.get(GROUPS_KEY), undefined, "the fold is cleared");
  assert.equal(host.storage.get(OPENED_KEY), undefined, "and no open is kept");
  await moveTo(copy, "s1");
  assert.deepEqual(rows(copy), ["row:t1", "row:t2"]);
  // Enter does the same; the space you are in, folded by hand, opens.
  copy.view.last = {};
  kit.handlerOf(kit.byId(copy.render(), "fold:s1"), "on_click")({}, kit.fakeCx());
  assert.deepEqual(rows(copy), []);
  kit.handlerOf(kit.byId(copy.render(), "group:s1"), "on_key_down")({ key: "enter" }, kit.fakeCx());
  assert.deepEqual(rows(copy), ["row:t1", "row:t2"]);
  assert.equal(host.storage.get(GROUPS_KEY), undefined);
  // Not kept open: moved away from with the pointer elsewhere, it folds again.
  await moveTo(copy, "s2");
  assert.deepEqual(rows(copy), ["row:t3", "row:t4"]);
});

test("folded on: a chevron on a space passed through folds it and keeps that fold", async () => {
  fixture();
  const copy = await mount({ view: "timeline", folded: true });
  hover(copy, true);
  await moveTo(copy, "s1");
  assert.deepEqual(rows(copy), ["row:t1", "row:t2", "row:t3", "row:t4"]);
  kit.handlerOf(kit.byId(copy.render(), "fold:s2"), "on_click")({}, kit.fakeCx());
  assert.deepEqual(rows(copy), ["row:t1", "row:t2"]);
  assert.equal(host.storage.get(GROUPS_KEY), '["s2"]');
  hover(copy, false);
  await moveTo(copy, "s2");
  assert.deepEqual(rows(copy), [], "kept: folded though you are in it");
});

test("folded on: a space change with the pointer over, then an open by hand: on leaving, only the space passed through folds", async () => {
  fixture();
  host.spaces.push({ id: "s4", name: "docs", tabs: [] });
  host.agents.push(agent("t6", "s4", "notes", "idle"));
  const copy = await mount({ view: "timeline", folded: true });
  hover(copy, true);
  await moveTo(copy, "s1");
  kit.handlerOf(kit.byId(copy.render(), "fold:s4"), "on_click")({}, kit.fakeCx());
  assert.equal(host.storage.get(OPENED_KEY), '["s4"]');
  assert.deepEqual(rows(copy), ["row:t1", "row:t2", "row:t3", "row:t4", "row:t6"]);
  hover(copy, false);
  assert.deepEqual(rows(copy), ["row:t1", "row:t2", "row:t6"]);
});

test("folded on: a choice by hand keeps the newest 200 of its list", async () => {
  fixture();
  host.storage.set(OPENED_KEY, JSON.stringify(Array.from({ length: 200 }, (_, i) => `x${i}`)));
  const copy = await mount({ view: "timeline", folded: true });
  kit.handlerOf(kit.byId(copy.render(), "fold:s1"), "on_click")({}, kit.fakeCx());
  const kept = JSON.parse(host.storage.get(OPENED_KEY));
  assert.equal(kept.length, 200);
  assert.equal(kept.at(-1), "s1");
  assert.ok(!kept.includes("x0"), "the oldest goes");
});

test("folded on: a leave that is never reported is noticed by the next pointer move outside the block, heard only while something waits to fold", async () => {
  fixture();
  const copy = await mount({ view: "timeline", folded: true });
  kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width: 320, height: 600 }, copy.cx);
  const windowMove = () => kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_window_mouse_move");
  assert.equal(windowMove(), null, "nothing passed through: not listening");
  kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_mouse_move")({ position: { x: 5, y: 5 }, local_position: { x: 5, y: 5 } }, kit.fakeCx());
  assert.equal(windowMove(), null, "over, but nothing passed through");
  await moveTo(copy, "s1");
  await moveTo(copy, "s3");
  assert.deepEqual(rows(copy), ["row:t1", "row:t2", "row:t3", "row:t4"], "both passed through, no leave reported");
  const move = windowMove();
  assert.ok(move, "listening now");
  // Inside the block: nothing.
  move({ position: { x: 100, y: 300 }, local_position: { x: 100, y: 300 } }, kit.fakeCx());
  assert.deepEqual(rows(copy), ["row:t1", "row:t2", "row:t3", "row:t4"]);
  // Outside it (right of the block, in the terminals): a leave.
  const cx = kit.fakeCx();
  move({ position: { x: 400, y: 300 }, local_position: { x: 400, y: 300 } }, cx);
  assert.ok(cx.notified >= 1);
  assert.deepEqual(rows(copy), []);
  assert.equal(windowMove(), null, "stops listening");
  assert.equal(copy.view.over, false);
});

test("folded on: Right and Left choose like the chevron", async () => {
  fixture();
  const copy = await mount({ view: "timeline", folded: true });
  const key = (id, name) => kit.handlerOf(kit.byId(copy.render(), id), "on_key_down")({ key: name }, kit.fakeCx());
  key("group:s1", "right");
  assert.equal(host.storage.get(OPENED_KEY), '["s1"]');
  assert.deepEqual(rows(copy), ["row:t1", "row:t2", "row:t3", "row:t4"]);
  key("group:s1", "left");
  assert.equal(host.storage.get(OPENED_KEY), undefined);
  assert.equal(host.storage.get(GROUPS_KEY), '["s1"]');
  key("group:s2", "right");
  assert.equal(host.storage.get(OPENED_KEY), undefined, "Right on the open space you are in chooses nothing");
  key("group:s2", "left");
  assert.equal(host.storage.get(GROUPS_KEY), '["s1","s2"]');
  assert.deepEqual(rows(copy), []);
});

test("folded on: a fold list stored before reads as the person's folds, and is kept as it was", async () => {
  fixture();
  host.storage.set(GROUPS_KEY, '["s2","gone"]');
  const copy = await mount({ view: "timeline", folded: true });
  assert.deepEqual(rows(copy), [], "s2, the space you are in, was folded by hand; s1 by default");
  assert.equal(host.storage.get(GROUPS_KEY), '["s2","gone"]');
  assert.equal(host.storage.get(OPENED_KEY), undefined);
});

test("folded on: the keyboard is never left on a row that folds away", async () => {
  fixture();
  const copy = await mount({ view: "timeline", folded: true });
  const focusedTo = [];
  for (const [k, h] of copy.view.groupFocus) h.focus = () => focusedTo.push(`group:${k}`);
  copy.view.focus.get("t3").is_focused = () => true;
  // The pointer away: the space changes and deploy's space folds at once.
  await moveTo(copy, "s1");
  assert.deepEqual(focusedTo, ["group:s2"]);
  // Passed through, with the pointer over: it folds on leaving, and the keyboard moves then.
  copy.view.focus.get("t3").is_focused = () => false;
  copy.view.focus.get("t1").is_focused = () => true;
  hover(copy, true);
  await moveTo(copy, "s2");
  assert.deepEqual(focusedTo, ["group:s2"], "s1 is still open under the pointer");
  hover(copy, false);
  assert.deepEqual(focusedTo, ["group:s2", "group:s1"]);
});

test("folded on with groupBy none: no space headings, every row shown", async () => {
  fixture();
  const copy = await mount({ view: "timeline", folded: true, groupBy: "none" });
  assert.deepEqual(ids(copy.render(), "group:"), []);
  assert.equal(rows(copy).length, 4);
  await moveTo(copy, "s1");
  assert.equal(rows(copy).length, 4);
  assert.equal(kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_hover"), null, "nothing listens for the pointer leaving");
});

test("folded off: spaces are open until folded, whatever the current space and the pointer do, and only the fold list is kept", async () => {
  fixture();
  const copy = await mount({ view: "timeline" });
  const all = ["row:t1", "row:t2", "row:t3", "row:t4"];
  assert.deepEqual(rows(copy), all);
  await moveTo(copy, "s1");
  assert.deepEqual(rows(copy), all);
  kit.handlerOf(kit.byId(copy.render(), "fold:s1"), "on_click")({}, kit.fakeCx());
  assert.deepEqual(rows(copy), ["row:t3", "row:t4"], "folded by hand, though you are in it");
  assert.equal(host.storage.get(GROUPS_KEY), '["s1"]');
  copy.view.last = {};
  kit.handlerOf(kit.byId(copy.render(), "fold:s1"), "on_click")({}, kit.fakeCx());
  assert.equal(host.storage.get(GROUPS_KEY), undefined);
  assert.equal(host.storage.get(OPENED_KEY), undefined, "never written with the prop off");
  assert.equal(kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_hover"), null, "no hover handler");
});

test("busy week, folded on: all folded but the one you are in draws fewer elements than open, at a step as fine or finer, inside the limit and the slices", async () => {
  await withClock(START(), async (clock) => {
    const open = await busyCopy("24h", clock);
    const openModel = modelOf(open);
    const openUnits = drawUnits(openModel), openEls = kit.all(open.render()).length;
    meter.most = 0;
    const copy = await busyCopy("24h", clock, { props: { folded: true } });
    assert.ok(meter.most <= SLICE_MOST, `${meter.most} units in one stretch`);
    const model = modelOf(copy);
    const shown = model.groups.filter((g) => g.rows.length && !g.closedOnly).map((g) => g.space);
    assert.deepEqual(shown, ["s1"], "atlas, where you are, is open");
    assert.equal(model.groups.filter((g) => g.track).length, 2);
    const units = drawUnits(model), els = kit.all(copy.render()).length;
    assert.ok(units <= RECT_LIMIT);
    // The room folding frees goes to finer bars: the units stay near the limit, the elements drop.
    assert.ok(model.step <= openModel.step, `step ${model.step}, open ${openModel.step}`);
    assert.ok(els < openEls, `folded on ${els} elements, ${units} units at step ${model.step}; off ${openEls}, ${openUnits} at step ${openModel.step}`);
    // Moving through a space and leaving builds within the slices too.
    meter.most = 0;
    hover(copy, true);
    await moveTo(copy, "s2");
    await built(copy);
    hover(copy, false);
    await built(copy);
    assert.ok(meter.most <= SLICE_MOST, `${meter.most} units in one stretch`);
    assert.deepEqual(modelOf(copy).groups.filter((g) => g.rows.length && !g.closedOnly).map((g) => g.space), ["s2"]);
  });
});

test("busy week, folded on: walking spaces during a long build does not throw it away; the fold follows when it ends", async () => {
  await withClock(START(), async (clock) => {
    const copy = await busyCopy("24h", clock, { props: { folded: true } });
    const { view, cx } = copy;
    hover(copy, true);
    cx.hold();
    view.switchWindow("72h", cx);
    const job = view.job;
    assert.ok(job, "a build under way");
    // The build's slices stay held; the task that takes up each space change is let go.
    const show = async (space) => {
      host.focused = { ...host.focused, space };
      copy.render();
      cx.held.pop()();
      await new Promise((resolve) => setImmediate(resolve));
    };
    await show("s2");
    await show("s3");
    assert.deepEqual([view.here, [...view.passed]], ["s3", ["s1", "s2"]]);
    assert.equal(view.job, job, "the same build goes on");
    cx.release();
    await built(copy);
    const model = modelOf(copy);
    assert.deepEqual(model.groups.filter((g) => g.rows.length && !g.closedOnly).map((g) => g.space), ["s1", "s2", "s3"]);
    assert.ok(model.ticks.length > 0);
    assert.equal(view.facts.timeline.window, "72h");
    hover(copy, false);
    await built(copy);
    assert.deepEqual(modelOf(copy).groups.filter((g) => g.rows.length && !g.closedOnly).map((g) => g.space), ["s3"]);
  });
});

test("folded on: the window move backup measures the block's box wherever it sits and at any zoom, by the event's own bounds when it has them", async () => {
  fixture();
  host.settings = { zoom: 2 };
  const copy = await mount({ view: "timeline", folded: true });
  // 320 x 600 layout px at zoom 2: 640 x 1200 window px.
  kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width: 640, height: 1200 }, copy.cx);
  hover(copy, true);
  await moveTo(copy, "s1");
  const move = (local, extra = {}) => {
    const cx = kit.fakeCx();
    // The block sits 900 px right of the window's left edge: `position` is no help.
    kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_window_mouse_move")({ position: { x: 900 + local.x, y: 40 + local.y }, local_position: local, ...extra }, cx);
    return cx;
  };
  move({ x: 500, y: 1100 });
  assert.deepEqual(rows(copy), ["row:t1", "row:t2", "row:t3", "row:t4"], "inside at zoom 2");
  // A size not yet updated after a resize: the event's bounds say the box is wider now.
  move({ x: 700, y: 100 }, { bounds: { x: 0, y: 0, width: 800, height: 1200 } });
  assert.deepEqual(rows(copy), ["row:t1", "row:t2", "row:t3", "row:t4"], "inside by the event's bounds");
  move({ x: 700, y: 100 });
  assert.deepEqual(rows(copy), ["row:t1", "row:t2"], "outside by the kept size");
});

test("folded on: a fold by hand during a running build takes effect at once", async () => {
  await withClock(START(), async (clock) => {
    const copy = await busyCopy("24h", clock, { props: { folded: true } });
    const { view, cx } = copy;
    cx.hold();
    view.switchWindow("72h", cx);
    const job = view.job;
    assert.ok(job);
    kit.handlerOf(kit.byId(copy.render(), "fold:s1"), "on_click")({}, kit.fakeCx());
    assert.notEqual(view.job, job, "the build is replaced");
    cx.release();
    await built(copy);
    assert.deepEqual(modelOf(copy).groups.filter((g) => g.rows.length && !g.closedOnly).map((g) => g.space), []);
  });
});

test("busy week, folded on: going to a space and back during one build draws the fold of where you are", async () => {
  await withClock(START(), async (clock) => {
    const copy = await busyCopy("24h", clock, { props: { folded: true } });
    const { view } = copy;
    const show = (space) => {
      host.focused = { ...host.focused, space };
      view.follow();
    };
    // While the build for s2 runs: Herdr shows s3 before its first slice, and s2 again after it.
    let n = 0;
    const step = view.step;
    view.step = (job) => {
      n++;
      if (n === 1) show("s3");
      if (n === 2) show("s2");
      return step.call(view, job);
    };
    await moveTo(copy, "s2");
    await built(copy);
    delete view.step;
    assert.ok(n > 2);
    assert.equal(view.here, "s2");
    assert.deepEqual(modelOf(copy).groups.filter((g) => g.rows.length && !g.closedOnly).map((g) => g.space), ["s2"]);
    assert.deepEqual(["s1", "s2", "s3"].map((s) => kit.texts(kit.byId(copy.render(), `group:${s}`))[0]), ["▸", "▾", "▸"]);
  });
});
