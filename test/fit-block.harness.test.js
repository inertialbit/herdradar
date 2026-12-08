// With `block` (its own layout block's id), a status copy keeps the rest of its column in the
// window: once its size has stayed put for FIT_SETTLE_MS, it reads Herdr's layout and the window's
// height, and when its block is taller than the column leaves it (every other shown child at its
// least), it asks Herdr (`layout.resize`) to make it that tall, never under its own `min`.
import test from "node:test";
import assert from "node:assert/strict";
import { SENTINELS, agent, mount } from "./harness/view.js";
import { host } from "./harness/herdr.js";
import * as kit from "./harness/gpui-kit.js";

const { FIT_SETTLE_MS } = await import("../mods/herdradar/main.js");

const left = (px, min = 178) => ({
  id: "root", type: "row", children: [
    { id: "left", type: "column", size: { px: 320 }, children: [
      { id: "side-top", type: "column", size: { weight: 1 }, divider: { width: 1, color: "border", hover: "accent" }, children: [
        { id: "status", type: "block", size: { px }, min, content: { mod: "herdradar", props: { view: "status", block: "status" } } },
        { id: "timeline", type: "block", size: { weight: 1 }, min: 150 },
      ] },
      { id: "side-foot", type: "block", size: { px: 72 } },
    ] },
  ],
});
const header = () => host.layout.children[0].children[0].children[0];

function fixture(px, { height = 600, zoom = 1, min = 178 } = {}) {
  host.reset();
  host.theme = { ...SENTINELS };
  host.spaces = [{ id: "s1", name: "web", tabs: [], active: true }];
  host.agents = [agent("t1", "s1", "login", "blocked")];
  host.terminals = [];
  host.settings = { zoom };
  host.layout = left(px, min);
  kit.viewport.width = 1600;
  // The window's drawable area is in window px: the layout's px times the zoom.
  kit.viewport.height = height * zoom;
}
const PROPS = { view: "status", block: "status" };
const resizes = () => host.actions.filter(([k, n]) => k === "run" && n === "layout.resize").map(([, , a]) => a);
const cuts = () => [...new Map(resizes().map((a) => [JSON.stringify(a), a])).values()];
const turn = () => new Promise((resolve) => setImmediate(resolve));
// Herdr tells the copy its size in window px.
const sizeTo = (copy, height) => {
  const z = host.settings.zoom;
  kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width: 320 * z, height: height * z }, copy.cx);
};
async function settled(copy) {
  await turn();
  await copy.cx.settle();
}
// Herdr applying each resize to the saved layout, and the copy hearing its new size.
const applying = (copy) => {
  host.onRun = (name, args) => {
    if (name !== "layout.resize") return;
    header().size = { px: args.px };
    sizeTo(copy, args.px);
  };
};

test("a header taller than the column leaves is made as tall as the window less the footer, the divider and the list's least, after the settle time and not before", async () => {
  fixture(900);
  const copy = await mount(PROPS);
  copy.cx.hold();
  sizeTo(copy, 900);
  await copy.cx.settle();
  assert.deepEqual(resizes(), [], "nothing while it may still be a drag");
  assert.ok(copy.cx.slept.includes(FIT_SETTLE_MS) && FIT_SETTLE_MS >= 200 && FIT_SETTLE_MS <= 400);
  copy.cx.release();
  await settled(copy);
  assert.deepEqual(cuts(), [{ id: "status", px: 600 - 72 - 1 - 150 }]);
});

test("only the last of a run of changes acts", async () => {
  fixture(900);
  const copy = await mount(PROPS);
  copy.cx.hold();
  sizeTo(copy, 500);
  sizeTo(copy, 700);
  sizeTo(copy, 900);
  copy.cx.release();
  await settled(copy);
  assert.deepEqual(cuts(), [{ id: "status", px: 377 }]);
});

test("an exact fit, 1 px over, or a shorter header: nothing", async () => {
  for (const px of [377, 378, 300, 178]) {
    fixture(px);
    const copy = await mount(PROPS);
    sizeTo(copy, px);
    await settled(copy);
    assert.deepEqual(resizes(), [], `${px}`);
  }
  fixture(379);
  const copy = await mount(PROPS);
  sizeTo(copy, 379);
  await settled(copy);
  assert.deepEqual(cuts(), [{ id: "status", px: 377 }], "2 px over");
});

test("in layout px at any zoom: 1.25 and 0.8", async () => {
  for (const zoom of [1.25, 0.8]) {
    fixture(900, { zoom });
    const copy = await mount(PROPS);
    sizeTo(copy, 900);
    await settled(copy);
    assert.deepEqual(cuts(), [{ id: "status", px: 377 }], `${zoom}`);
    fixture(377, { zoom });
    const fits = await mount(PROPS);
    sizeTo(fits, 377.4);
    await settled(fits);
    assert.deepEqual(resizes(), [], `${zoom}: rounding is no reason`);
  }
});

test("never under its own least; a window too short for it sets it to its least once, then nothing", async () => {
  fixture(900, { height: 300 });
  const copy = await mount(PROPS);
  applying(copy);
  sizeTo(copy, 900);
  for (let i = 0; i < 5; i++) await settled(copy);
  assert.deepEqual(resizes(), [{ id: "status", px: 178 }]);
  fixture(178, { height: 300 });
  const at = await mount(PROPS);
  sizeTo(at, 178);
  await settled(at);
  assert.deepEqual(resizes(), []);
});

test("bounded: three resizes that leave the block as it was end it, until it has fitted again", async () => {
  fixture(900);
  const copy = await mount(PROPS);
  sizeTo(copy, 900);
  await settled(copy);
  assert.equal(resizes().length, 3, "Herdr left it each time; the re-checks found it so");
  header().size = { px: 300 };
  sizeTo(copy, 300);
  await settled(copy);
  header().size = { px: 900 };
  sizeTo(copy, 900);
  await settled(copy);
  assert.equal(resizes().length, 6, "it fitted in between: it may try again");
});

test("a hidden sibling is not counted; a hidden or weight-sized block, another parent, or no layout: nothing", async () => {
  fixture(900);
  host.layout.children[0].children[1].hidden = true;
  let copy = await mount(PROPS);
  sizeTo(copy, 900);
  await settled(copy);
  assert.deepEqual(cuts(), [{ id: "status", px: 600 - 1 - 150 }], "no footer");
  const cases = [
    () => { header().hidden = true; },
    () => { header().size = { weight: 1 }; },
    () => { host.layout = { id: "root", type: "row", children: [{ id: "status", type: "block", size: { px: 900 } }] }; },
    () => { host.layout = null; },
  ];
  for (const change of cases) {
    fixture(900);
    change();
    copy = await mount(PROPS);
    sizeTo(copy, 900);
    await settled(copy);
    assert.deepEqual(resizes(), [], String(change));
  }
});

test("only a status copy with `block`, not one in a tab or a card", async () => {
  for (const props of [{ view: "status" }, { view: "timeline", block: "status" }, { view: "both", block: "status" }, { ...PROPS, large: true }, { view: "card", agent: "t1", block: "status" }]) {
    fixture(900);
    const copy = await mount(props);
    sizeTo(copy, 900);
    await settled(copy);
    assert.deepEqual(resizes(), [], JSON.stringify(props));
  }
});

test("render asks nothing; a closed copy's wait does nothing", async () => {
  fixture(900);
  const copy = await mount(PROPS);
  for (let i = 0; i < 3; i++) copy.render();
  await settled(copy);
  assert.deepEqual(resizes(), []);
  fixture(900);
  const closing = await mount(PROPS);
  closing.cx.hold();
  sizeTo(closing, 900);
  await closing.view.close(closing.cx);
  closing.cx.release();
  await settled(closing);
  assert.deepEqual(resizes(), []);
});

test("windows 380 to 1400 px high, headers up to 2000 px: the list and the footer end inside the window whenever it can hold the header's least, the list's and the footer", async () => {
  for (let height = 380; height <= 1400; height += 85) {
    for (let px = 178; px <= 2000; px += 137) {
      fixture(px, { height });
      const copy = await mount(PROPS);
      applying(copy);
      sizeTo(copy, px);
      for (let i = 0; i < 4; i++) await settled(copy);
      const got = header().size.px;
      if (height >= 178 + 1 + 150 + 72) assert.ok(got + 1 + 150 + 72 <= height, `${height}/${px}: header ${got}`);
      else assert.equal(got, 178, `${height}/${px}: at its least`);
      assert.ok(got <= px, "only ever shorter");
      assert.ok(resizes().length <= 1, `${height}/${px}: one cut`);
    }
  }
});

// The window's height in window px, as `viewport_size` gives it.
const windowTo = (px) => { kit.viewport.height = px; };

test("the window made shorter: at the next sample beat and the settle time, the header is fitted", async () => {
  fixture(400, { height: 1000 });
  const copy = await mount(PROPS);
  sizeTo(copy, 400);
  await settled(copy);
  assert.deepEqual(resizes(), [], "it fits a 1000 px window");
  windowTo(600);
  await copy.cx.tick();
  await settled(copy);
  assert.deepEqual(cuts(), [{ id: "status", px: 377 }]);
});

test("a zoom-in at the same window: the header is fitted to the fewer layout px", async () => {
  fixture(500, { height: 820 });
  const copy = await mount(PROPS);
  sizeTo(copy, 500);
  await settled(copy);
  assert.deepEqual(resizes(), []);
  host.settings = { zoom: 1.25 };
  await copy.cx.tick();
  await settled(copy);
  assert.deepEqual(cuts(), [{ id: "status", px: 433 }]);
});

test("an unchanged window asks nothing at a beat; other copies never check at a beat", async () => {
  fixture(900);
  let copy = await mount(PROPS);
  // No size change heard: only the beats could start a check, and the window stays as it was.
  await copy.cx.tick();
  await settled(copy);
  const first = resizes().length;
  await copy.cx.tick();
  await copy.cx.tick();
  await settled(copy);
  assert.equal(resizes().length, first, "nothing more while the window is as it was");
  for (const props of [{ view: "status" }, { view: "timeline", block: "status" }, { ...PROPS, large: true }]) {
    fixture(900);
    copy = await mount(props);
    windowTo(500);
    await copy.cx.tick();
    await settled(copy);
    assert.deepEqual(resizes(), [], JSON.stringify(props));
  }
});
