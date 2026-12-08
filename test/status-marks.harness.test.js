// In the status header's tall size each agent's mark on the dish is its own control: a click or
// Enter goes to that agent, whatever `click` says, and stops there (the header's own press does
// not run); the hover is the radar blip's. Drawn least urgent first, so the more urgent is on top.
// The short and small dishes have no control per mark.
import test from "node:test";
import assert from "node:assert/strict";
import { SENTINELS, agent, mount } from "./harness/view.js";
import { host } from "./harness/herdr.js";
import * as kit from "./harness/gpui-kit.js";

function fixture() {
  host.reset();
  host.theme = { ...SENTINELS };
  host.spaces = [
    { id: "s1", name: "web", tabs: [], active: true },
    { id: "s2", name: "api", tabs: [] },
    { id: "s3", name: "docs", tabs: [] },
  ];
  host.agents = [
    agent("t1", "s1", "login", "blocked"), agent("t2", "s1", "lead", "working"),
    agent("t3", "s2", "deploy", "done"), agent("t4", "s2", "tests", "idle"), agent("t5", "s3", "lint", "working"),
  ];
  host.terminals = [];
  kit.viewport.width = 1600;
  kit.viewport.height = 1000;
}

const sized = (copy, width, height) => {
  kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width, height }, copy.cx);
  return copy.render();
};
const runs = (name) => host.actions.filter(([k, n]) => k === "run" && n === name).map(([, , a]) => a);
const has = (n, name) => kit.nodeOf(n).calls.some(([k]) => k === name);
// Presses a little apart in time, so none counts as a repeat of the one before.
function spaced(fn) {
  const real = Date.now;
  let now = real();
  Date.now = () => (now += 1000);
  try {
    fn();
  } finally {
    Date.now = real;
  }
}

test("a click on each kind of mark goes to that agent, with `click: \"card\"` too, and stops: the header's press does not run", async () => {
  for (const click of ["card", "go"]) {
    fixture();
    const copy = await mount({ view: "status", click });
    const tree = sized(copy, 320, 178);
    const got = [];
    spaced(() => {
      for (const key of ["t1", "t3", "t2", "t4"]) {
        const mark = kit.byId(tree, `mark:${key}`);
        const down = kit.fakeCx();
        kit.handlerOf(mark, "on_mouse_down")({ button: "left", click_count: 1, position: { x: 10, y: 60 } }, down);
        assert.equal(down.stopped, 1, `${key}: the press is the mark's`);
        const cx = kit.fakeCx();
        kit.handlerOf(mark, "on_click")({ click_count: 1 }, cx);
        assert.ok(cx.stopped >= 1, `${key}: the click stops at the mark`);
        got.push(key);
      }
    });
    assert.deepEqual(runs("agent.focus"), got.map((terminal) => ({ terminal })), click);
    assert.equal(host.overlays.length, 0, "no card");
  }
});

test("a click beside the marks still does the header's action: the most urgent agent; with nobody waiting the header is no control but the marks are", async () => {
  fixture();
  const copy = await mount({ view: "status" });
  const tree = sized(copy, 320, 178);
  kit.handlerOf(kit.byId(tree, "status"), "on_click")({ click_count: 1 }, kit.fakeCx());
  assert.deepEqual(runs("agent.focus"), [{ terminal: "t1" }]);
  fixture();
  host.agents = [agent("t2", "s1", "lead", "working"), agent("t4", "s2", "tests", "idle")];
  const rest = await mount({ view: "status" });
  const calm = sized(rest, 320, 178);
  assert.equal(kit.handlerOf(kit.byId(calm, "status"), "on_click"), null);
  kit.handlerOf(kit.byId(calm, "mark:t4"), "on_click")({ click_count: 1 }, kit.fakeCx());
  assert.deepEqual(runs("agent.focus"), [{ terminal: "t4" }]);
});

test("drawn least urgent first, so where two controls meet the more urgent is on top; Enter goes; each a keyboard stop with the accent ring", async () => {
  fixture();
  const copy = await mount({ view: "status" });
  const tree = sized(copy, 320, 178);
  const order = kit.nodeOf(kit.byId(tree, "status-marks")).kids.map((k) => kit.idOf(kit.nodeOf(k)));
  const urgency = copy.view.pic.order.map((key) => `mark:${key}`);
  assert.deepEqual(order, [...urgency].reverse());
  assert.deepEqual(urgency.slice(0, 2), ["mark:t1", "mark:t3"], "blocked, then done");
  const mark = kit.byId(tree, "mark:t3");
  assert.ok(has(mark, "tab_index"));
  assert.equal(kit.handlerOf(mark, "track_focus"), copy.view.focus.get("t3"));
  assert.ok(kit.nodeOf(mark).calls.some(([k, a]) => k === "focus" && typeof a[0] === "function"), "the ring under the keyboard");
  kit.handlerOf(mark, "on_key_down")({ key: "enter", keystroke: "enter" }, kit.fakeCx());
  assert.deepEqual(runs("agent.focus"), [{ terminal: "t3" }]);
});

test("the hover is the radar blip's: the same text, a lit box, a pointer, and no handler that redraws", async () => {
  fixture();
  const radar = await mount({ view: "radar", showIdle: true });
  const blips = sized(radar, 320, 320);
  fixture();
  const copy = await mount({ view: "status" });
  const tree = sized(copy, 320, 178);
  for (const key of ["t1", "t2", "t3", "t4"]) {
    const mark = kit.byId(tree, `mark:${key}`);
    const tip = kit.handlerOf(mark, "tooltip");
    assert.ok(tip && tip.length > 0, key);
    assert.equal(tip, kit.handlerOf(kit.byId(blips, `blip:${key}`), "tooltip"), key);
    assert.equal(kit.handlerOf(mark, "accessibility_label"), tip);
    assert.ok(has(mark, "hover") && has(mark, "cursor_pointer"), key);
    assert.equal(kit.handlerOf(mark, "on_hover"), null, `${key}: the hover is a style, not a redraw`);
  }
});

test("the short and small dishes keep one target: no control per mark", async () => {
  for (const h of [76, 106, 175]) {
    fixture();
    const copy = await mount({ view: "status" });
    const tree = sized(copy, 320, h);
    assert.equal(kit.byId(tree, "status-marks"), null, `${h}`);
    assert.equal(kit.all(tree).filter((n) => String(kit.idOf(n)).startsWith("mark:")).length, 0, `${h}`);
  }
});
