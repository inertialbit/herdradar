// The centre with `centerOpens`: it opens that mod as a window beside the dish, at a spot that
// fits the window, and a second press closes it, told by the shared key `overlay.open.<name>`.
import test from "node:test";
import assert from "node:assert/strict";
import { SENTINELS, agent, mount } from "./harness/view.js";
import { host } from "./harness/herdr.js";
import * as kit from "./harness/gpui-kit.js";
import { placeBeside } from "../mods/herdradar/labels.js";

function fixture() {
  host.reset();
  host.theme = { ...SENTINELS };
  host.spaces = [{ id: "s1", name: "web", tabs: [] }];
  host.agents = [agent("t1", "s1", "login", "blocked"), agent("t3", "s1", "deploy", "working")];
  host.terminals = [];
  kit.viewport.width = 1600;
  kit.viewport.height = 1000;
}

const arg = (n, name) => n?.calls.find(([k]) => k === name)?.[1][0];
const KEY = "overlay.open.my-list";

// Runs body with a clock it moves on by a second between presses (the centre takes one press
// per 300 ms).
async function stepping(body) {
  const real = Date.now;
  let now = real();
  Date.now = () => now;
  try {
    await body(() => { now += 1000; });
  } finally {
    Date.now = real;
  }
}

// A left press and its click on the centre, the radar drawn with its top left at `dish` (window
// px), the press `into` px inside the centre element.
function pressCentre(tree, dish, zoom = 1, into = { x: 5, y: 7 }) {
  const centre = kit.byId(tree, "radar-centre");
  const position = { x: dish.x + arg(centre, "left") * zoom + into.x, y: dish.y + arg(centre, "top") * zoom + into.y };
  const cx = kit.fakeCx();
  kit.handlerOf(centre, "on_mouse_down")({ button: "left", click_count: 1, position, local_position: into }, cx);
  kit.handlerOf(centre, "on_click")({ click_count: 1 }, cx);
}
const enterOnCentre = (tree) => kit.handlerOf(kit.byId(tree, "radar-centre"), "on_key_down")({ key: "enter", keystroke: "enter" }, kit.fakeCx());
const sizeOf = (tree) => arg(kit.byId(tree, "radar"), "w");
const meet = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test("a press on the centre opens the mod as a window beside the dish, with the dish as its anchor", async () => {
  fixture();
  const { render } = await mount({ view: "radar", centerOpens: "my-list" });
  const tree = render();
  const size = sizeOf(tree);
  // A dish in a column at the right: the window goes to its left, 8 px off, its top at the dish's.
  pressCentre(tree, { x: 1250, y: 40 });
  const dish = { x: 1250, y: 40, width: size, height: size };
  assert.deepEqual(host.overlays, [{ mod: "my-list", kind: "window", at: { x: 1250 - 8 - 300, y: 40 }, props: { anchor: { ...dish, side: "left" } } }]);
  assert.equal(host.shared[KEY], "overlay-1");
});

test("a dish in a column at the left: the window goes to its right", async () => {
  fixture();
  const { render } = await mount({ view: "radar", centerOpens: "my-list" });
  const tree = render();
  const size = sizeOf(tree);
  pressCentre(tree, { x: 0, y: 30 });
  assert.deepEqual(host.overlays[0].at, { x: size + 8, y: 30 });
  assert.equal(host.overlays[0].props.anchor.side, "right");
});

test("placeBeside: never over the dish when there is room, never off the window; too narrow, inside it all the same", () => {
  const win = { width: 300, height: 420 };
  for (const vw of [800, 1000, 1280, 1600, 2560]) {
    for (const vh of [500, 700, 1000]) {
      for (const dish of [{ x: 0, y: 0 }, { x: vw - 320, y: 0 }, { x: 40, y: vh - 320 }, { x: vw - 360, y: 200 }, { x: vw / 2 - 160, y: 100 }]) {
        const d = { ...dish, width: 320, height: 320 };
        const { at, side } = placeBeside(d, win, { width: vw, height: vh });
        const box = { ...at, ...win };
        const tag = `${vw}x${vh} at ${d.x},${d.y}`;
        assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= vw && box.y + box.height <= vh, `${tag}: inside`);
        const room = d.x - 8 >= win.width || vw - (d.x + d.width + 8) >= win.width;
        if (room) assert.ok(!meet(box, d), `${tag}: beside the dish`);
        assert.ok(["left", "right"].includes(side));
        if (room) assert.equal(side, box.x < d.x ? "left" : "right", tag);
      }
    }
  }
  // Toward the middle first: a dish left of the middle opens to its right when both sides fit.
  assert.equal(placeBeside({ x: 400, y: 0, width: 320, height: 320 }, win, { width: 1600, height: 1000 }).side, "right");
  assert.equal(placeBeside({ x: 900, y: 0, width: 320, height: 320 }, win, { width: 1600, height: 1000 }).side, "left");
  // Neither side has room: clamped inside the window, over the dish.
  const tight = placeBeside({ x: 100, y: 50, width: 320, height: 320 }, win, { width: 500, height: 600 });
  assert.deepEqual(tight, { at: { x: 0, y: 50 }, side: "left" });
  // A window larger than the viewport sits at its top left.
  assert.deepEqual(placeBeside({ x: 0, y: 0, width: 320, height: 320 }, { width: 900, height: 900 }, { width: 800, height: 600 }).at, { x: 0, y: 0 });
});

test("the window's top follows the dish's and is held inside the window", async () => {
  fixture();
  kit.viewport.height = 700;
  const { render } = await mount({ view: "radar", centerOpens: "my-list" });
  pressCentre(render(), { x: 1250, y: 500 });
  assert.equal(host.overlays[0].at.y, 700 - 420);
});

test("centerOpensSize places a window of that size, and is never passed to Herdr", async () => {
  fixture();
  const { render } = await mount({ view: "radar", centerOpens: "my-list", centerOpensSize: [200, 150] });
  pressCentre(render(), { x: 1250, y: 40 });
  assert.deepEqual(host.overlays[0].at, { x: 1250 - 8 - 200, y: 40 });
  assert.equal(host.overlays[0].width, undefined);
  assert.equal(host.overlays[0].height, undefined);
});

test("at a Herdr zoom of 1.5 the dish and the window size are in window px", async () => {
  fixture();
  host.settings = { zoom: 1.5 };
  const { render } = await mount({ view: "radar", centerOpens: "my-list" });
  const tree = render();
  const size = sizeOf(tree);
  pressCentre(tree, { x: 1000, y: 20 }, 1.5);
  const { anchor } = host.overlays[0].props;
  assert.deepEqual([anchor.x, anchor.y, anchor.width, anchor.height], [1000, 20, size * 1.5, size * 1.5]);
  assert.deepEqual(host.overlays[0].at, { x: 1000 - 8 - 450, y: 20 });
});

test("a second press closes the window it opened and clears the key", async () => {
  fixture();
  await stepping(async (later) => {
    const { render } = await mount({ view: "radar", centerOpens: "my-list" });
    pressCentre(render(), { x: 1250, y: 40 });
    later();
    pressCentre(render(), { x: 1250, y: 40 });
    assert.deepEqual(host.actions, [["closeOverlay", "overlay-1"]]);
    assert.equal(host.shared[KEY], null);
    assert.equal(host.overlays.length, 1);
    // A third opens again.
    later();
    pressCentre(render(), { x: 1250, y: 40 });
    assert.equal(host.overlays.length, 2);
    assert.equal(host.shared[KEY], "overlay-2");
  });
});

test("a window that cleared the key when it closed: the next press opens, closing nothing", async () => {
  fixture();
  await stepping(async (later) => {
    const { render } = await mount({ view: "radar", centerOpens: "my-list" });
    pressCentre(render(), { x: 1250, y: 40 });
    host.shared[KEY] = null;
    later();
    pressCentre(render(), { x: 1250, y: 40 });
    assert.deepEqual(host.actions, []);
    assert.equal(host.overlays.length, 2);
    assert.equal(host.shared[KEY], "overlay-2");
  });
});

test("a key holding another id (a stale one, or a copy's window): the press closes that id and opens nothing", async () => {
  fixture();
  await stepping(async (later) => {
    const { render } = await mount({ view: "radar", centerOpens: "my-list" });
    host.shared[KEY] = "overlay-77";
    pressCentre(render(), { x: 1250, y: 40 });
    assert.deepEqual(host.actions, [["closeOverlay", "overlay-77"]], "one dead press for a stale id");
    assert.deepEqual(host.overlays, []);
    assert.equal(host.shared[KEY], null);
    later();
    pressCentre(render(), { x: 1250, y: 40 });
    assert.equal(host.overlays.length, 1, "then it opens");
    assert.equal(host.shared[KEY], "overlay-1");
  });
});

test("two copies of the radar toggle one window: presses from each in turn open it, close it, open it", async () => {
  fixture();
  await stepping(async (later) => {
    const column = await mount({ view: "radar", centerOpens: "my-list" });
    const large = await mount({ view: "both", large: true, centerOpens: "my-list" });
    const copies = [column, large];
    for (let i = 0; i < 4; i++) {
      later();
      pressCentre(copies[i % 2].render(), { x: 1250, y: 40 });
    }
    assert.equal(host.overlays.length, 2, "opened twice");
    assert.deepEqual(host.actions, [["closeOverlay", "overlay-1"], ["closeOverlay", "overlay-2"]], "each closed by the other copy");
    assert.equal(host.shared[KEY], null);
  });
});

test("Enter on the centre: beside the last dish seen, else where Herdr puts it", async () => {
  fixture();
  await stepping(async (later) => {
    const { render } = await mount({ view: "radar", centerOpens: "my-list" });
    enterOnCentre(render());
    assert.deepEqual(host.overlays[0], { mod: "my-list", kind: "window", props: {} });
    later();
    enterOnCentre(render()); // closes it
    later();
    pressCentre(render(), { x: 1250, y: 40 }); // opens beside the dish
    later();
    enterOnCentre(render()); // closes it
    later();
    enterOnCentre(render());
    assert.deepEqual(host.overlays.at(-1).at, { x: 1250 - 8 - 300, y: 40 });
    assert.equal(host.overlays.at(-1).props.anchor.side, "left");
  });
});

test("a copy that closes leaves the key: the window it opened is still open", async () => {
  fixture();
  const copy = await mount({ view: "radar", centerOpens: "my-list" });
  pressCentre(copy.render(), { x: 1250, y: 40 });
  await copy.view.close?.(copy.cx);
  assert.equal(host.shared[KEY], "overlay-1");
  assert.deepEqual(host.actions, []);
});

test("with someone blocked and centerOpens set the centre still opens the mod, not the agent", async () => {
  fixture();
  const { render } = await mount({ view: "radar", centerOpens: "my-list" });
  pressCentre(render(), { x: 1250, y: 40 });
  assert.equal(host.overlays.length, 1);
  assert.ok(!host.actions.some(([, name]) => name === "agent.focus"));
});

test("without centerOpens the centre goes to the agent and opens nothing", async () => {
  fixture();
  const { render } = await mount({ view: "radar" });
  pressCentre(render(), { x: 1250, y: 40 });
  assert.deepEqual(host.overlays, []);
  assert.deepEqual(host.actions, [["run", "agent.focus", { terminal: "t1" }]]);
  assert.equal(host.shared[KEY], undefined);
});

// A radar block wider than its dish: the dish sits in the middle of the block.
async function wideBlock() {
  fixture();
  const copy = await mount({ view: "radar", centerOpens: "my-list" });
  kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width: 400, height: 320 }, copy.cx);
  return copy;
}

test("a block wider than its dish: the window opens 8 px past the block's edge, not the dish's, its top at the dish's", async () => {
  const copy = await wideBlock();
  const tree = copy.render();
  assert.equal(sizeOf(tree), 320);
  // The block at the window's left edge, the dish 40 px into it.
  pressCentre(tree, { x: 40, y: 30 });
  assert.deepEqual(host.overlays[0].at, { x: 400 + 8, y: 30 });
  assert.deepEqual(host.overlays[0].props.anchor, { x: 0, y: 30, width: 400, height: 320, side: "right" });
});

test("a block on the right of the window: the window opens 8 px left of the block's edge", async () => {
  const copy = await wideBlock();
  const tree = copy.render();
  pressCentre(tree, { x: 1200 + 40, y: 30 });
  assert.deepEqual(host.overlays[0].at, { x: 1200 - 8 - 300, y: 30 });
  assert.equal(host.overlays[0].props.anchor.side, "left");
  assert.equal(host.overlays[0].props.anchor.x, 1200);
});

test("the status header opens the window past the block's edge, on the side facing the window's middle", async () => {
  fixture();
  const copy = await mount({ view: "status", centerOpens: "my-list" });
  kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width: 320, height: 178 }, copy.cx);
  const header = kit.byId(copy.render(), "status");
  const cx = kit.fakeCx();
  kit.handlerOf(header, "on_mouse_down")({ button: "left", click_count: 1, position: { x: 1300, y: 60 }, local_position: { x: 20, y: 20 } }, cx);
  kit.handlerOf(header, "on_click")({ click_count: 1 }, cx);
  assert.deepEqual(host.overlays[0].at, { x: 1280 - 8 - 300, y: 40 });
  assert.deepEqual(host.overlays[0].props.anchor, { x: 1280, y: 40, width: 320, height: 178 - 30, side: "left" });
});
