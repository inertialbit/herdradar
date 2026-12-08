// The status header follows its block's height: from 176 px the dish grows with the height beside
// the words, up to the largest that leaves the words their least column; once a dish at least as
// large fits above the three lines, the dish is centred with the lines under it; past the largest
// of those, the rest of the block is empty.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { SENTINELS, agent, mount } from "./harness/view.js";
import { host } from "./harness/herdr.js";
import * as kit from "./harness/gpui-kit.js";
import { textPx } from "../mods/herdradar/labels.js";

const { statusSize, wordsColumn, STATUS_SIZES, LINE_FONT_PX } = await import("../mods/herdradar/draw-status.js");
const T = SENTINELS;

function fixture() {
  host.reset();
  host.theme = { ...SENTINELS };
  host.spaces = [
    { id: "s1", name: "web", tabs: [], active: true },
    { id: "s2", name: "api", tabs: [] },
    { id: "s3", name: "docs", tabs: [] },
  ];
  host.agents = [
    agent("t1", "s1", "login", "blocked", { space_name: "web" }), agent("t2", "s1", "lead", "working"),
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
const arg = (n, name) => n?.calls.find(([k]) => k === name)?.[1][0];
const has = (n, name) => n.calls.some(([k]) => k === name);
const ids = (n) => kit.nodeOf(n).kids.map((k) => kit.idOf(kit.nodeOf(k)));

// Under the 30 px strip, inside the focus ring's 2 px border: 6 px over and under the dish, and
// stacked 8 px between the dish and the three lines (18 + 14 + 14 and two 5 px gaps).
const LINES = 56;
const LEAST_COLUMN = 136;

test("the dish's diameter by height and width: beside from 176 px, growing to the least words column, then stacked from where a stacked dish is as large", () => {
  const at = (h, w) => { const s = statusSize(h, w); return [s.stacked ? "stacked" : s.name, s.dish]; };
  // 320 wide.
  assert.deepEqual(at(76, 320), ["small", 40]);
  assert.deepEqual(at(106, 320), ["short", 52]);
  assert.deepEqual(at(175, 320), ["short", 52]);
  assert.deepEqual(at(176, 320), ["tall", 132]);
  assert.deepEqual(at(178, 320), ["tall", 132], "the least a drag reaches in the default layout");
  assert.deepEqual(at(190, 320), ["tall", 144]);
  assert.deepEqual(at(198, 320), ["tall", 152]);
  assert.deepEqual(at(240, 320), ["tall", 152], "the words keep their least column");
  assert.deepEqual(at(261, 320), ["tall", 152]);
  assert.deepEqual(at(262, 320), ["stacked", 152]);
  assert.deepEqual(at(320, 320), ["stacked", 210]);
  assert.deepEqual(at(406, 320), ["stacked", 296]);
  assert.deepEqual(at(600, 320), ["stacked", 296], "no larger than the width allows");
  // 240 wide: no beside dish over 52 px; stacked from where it holds 132.
  assert.deepEqual(at(178, 240), ["short", 52]);
  assert.deepEqual(at(241, 240), ["short", 52]);
  assert.deepEqual(at(242, 240), ["stacked", 132]);
  assert.deepEqual(at(300, 240), ["stacked", 190]);
  assert.deepEqual(at(600, 240), ["stacked", 216]);
  for (const w of [300, 320, 360, 500]) {
    const s = statusSize(400, w);
    assert.ok(statusSize(1000, w).dish <= w - 24, `${w}: inside the width`);
    if (!s.stacked) assert.ok(w - 8 - s.dish - 24 >= LEAST_COLUMN, `${w}: the least column`);
  }
});

test("406 px is where the dish stops growing at the column's 320 px; a taller header is empty below", () => {
  assert.equal(statusSize(406, 320).dish, 296);
  assert.equal(statusSize(405, 320).dish, 295);
  assert.equal(statusSize(1000, 320).dish, 296);
});

test("the default layout's header starts at its largest dish, stacked at 320 px, and whole at the column's least and most widths", async () => {
  const layout = JSON.parse(fs.readFileSync(new URL("../layouts/herdradar.json", import.meta.url), "utf8"));
  const status = layout.children[0].children[0].children[0];
  const col = layout.children[0];
  assert.deepEqual([status.size.px, status.min, col.size.px, col.min, col.max], [406, 178, 320, 240, 640]);
  const start = statusSize(status.size.px, col.size.px);
  assert.deepEqual([start.stacked, start.dish], [true, 296]);
  assert.ok(statusSize(status.size.px - 1, col.size.px).dish < 296, "the least height for it");
  // 240 wide: stacked, 216 px (the width less 24); 640 wide: beside the words, 360 px (the height less 46).
  for (const [w, stacked, dish] of [[240, true, 216], [320, true, 296], [640, false, 360]]) {
    const s = statusSize(406, w);
    assert.deepEqual([s.stacked, s.dish], [stacked, dish], `${w}`);
    const content = 406 - 30 - 4;
    const need = s.stacked ? 6 + s.dish + 8 + LINES + 6 : 6 + s.dish + 6 - STATUS_SIZES.tall.slack;
    assert.ok(need <= content, `${w}: ${need} in ${content}, nothing clipped`);
    assert.ok(s.dish <= w - 24, `${w}: inside the width`);
    if (!s.stacked) assert.ok(wordsColumn(s, w) >= LEAST_COLUMN, `${w}: the words keep their column`);
    fixture();
    const tree = sized(await mount({ view: "status" }), w, 406);
    assert.equal(arg(kit.byId(tree, "status-dish"), "w"), dish, `${w}: drawn at that size`);
    for (const id of ["status-headline", "status-split", "status-next"]) assert.ok(kit.byId(tree, id), `${w}: ${id}`);
  }
});

test("the dish never shrinks as the block grows, and the arrangement turns stacked once, at 240 to 500 px wide", () => {
  for (let w = 240; w <= 500; w += 5) {
    let last = 0, stacked = false;
    for (let h = 76; h <= 700; h += 0.25) {
      const s = statusSize(h, w);
      assert.ok(s.dish >= last, `${w} x ${h}: ${s.dish} after ${last}`);
      if (stacked) assert.ok(s.stacked, `${w} x ${h}: no way back`);
      stacked = s.stacked;
      last = s.dish;
      // Its content fits the header's height.
      const content = h - 30 - 4;
      const need = s.stacked ? 6 + s.dish + 8 + LINES + 6 : s.name === "tall" ? 6 + s.dish + 6 - STATUS_SIZES.tall.slack : Math.max(s.dish, s.lines === 3 ? LINES : 37);
      assert.ok(need <= content + 1e-9, `${w} x ${h}: ${need} in ${content}`);
    }
  }
});

test("beside, taller: the dish grows, at the top under the strip, the words centred beside it in the column it leaves", async () => {
  fixture();
  for (const [h, dish] of [[178, 132], [190, 144], [240, 152]]) {
    const tree = sized(await mount({ view: "status" }), 320, h);
    const body = kit.byId(tree, "status");
    assert.deepEqual(ids(body), ["status-dish", "status-words"], `${h}`);
    assert.equal(arg(kit.byId(tree, "status-dish"), "w"), dish, `${h}`);
    assert.equal(arg(kit.byId(tree, "status-dish"), "h"), dish, `${h}`);
    assert.ok(has(body, "items_start") && arg(body, "pt") === 6, `${h}: top-aligned, 6 px in`);
    const words = kit.byId(tree, "status-words");
    assert.ok(arg(words, "h") === dish && has(words, "justify_center"), `${h}: the lines centred beside the dish`);
    assert.equal(wordsColumn(statusSize(h, 320), 320), 320 - 8 - dish - 24);
    for (const id of ["status-headline", "status-split", "status-next"]) assert.ok(kit.byId(tree, id), `${h}: ${id}`);
  }
});

test("stacked: the dish centred in the width, the three lines centred under it, everything following the dish's real size", async () => {
  fixture();
  const tree = sized(await mount({ view: "status" }), 320, 320);
  const body = kit.byId(tree, "status");
  const dish = kit.byId(tree, "status-dish");
  assert.equal(arg(dish, "w"), 210);
  assert.deepEqual(ids(body), ["status-dish", "status-words"]);
  assert.ok(has(body, "flex_col") && has(body, "items_center") && arg(body, "pt") === 6 && arg(body, "gap") === 8, "a column, centred, from the top");
  const words = kit.byId(tree, "status-words");
  assert.ok(has(words, "w_full") && has(words, "items_center"), "the lines centred");
  assert.ok(has(kit.byId(tree, "status-headline"), "text_center"));
  for (const id of ["status-split", "status-next"]) assert.ok(has(kit.byId(tree, id), "justify_center"), id);
  // The rim marks: each space's square inside the dish's box.
  const marks = kit.all(dish).filter((n) => String(kit.idOf(n)).startsWith("key:"));
  assert.equal(marks.length, 3);
  for (const m of marks) {
    const [x, y, w, h] = ["left", "top", "w", "h"].map((k) => arg(m, k));
    assert.ok(x >= 0 && y >= 0 && x + w <= 210 && y + h <= 210, `${kit.idOf(m)} inside`);
  }
  // The rings, the arc and the dots are painted over the whole dish.
  for (const id of ["status-rings", "status-here", "status-marks"]) assert.equal(arg(kit.byId(tree, id), "w"), 210, id);
  assert.equal(wordsColumn(statusSize(320, 320), 320), 320 - 24);
  // Still one press target, the whole header.
  assert.ok(has(body, "flex_1") && has(body, "w_full"));
});

test("stacked, the next line fits the block's width less its padding", async () => {
  for (const [w, name, space] of [[240, "api", "web"], [320, "authentication-service", "a-very-long-space-name"], [500, "api", "web"]]) {
    fixture();
    host.agents[0] = agent("t1", "s1", name, "blocked", { space_name: space, since: Date.now() - 125 * 60000 });
    const tree = sized(await mount({ view: "status" }), w, 600);
    assert.ok(statusSize(600, w).stacked);
    const row = kit.nodeOf(kit.byId(tree, "status-next"));
    const parts = row.kids.map(kit.nodeOf);
    const least = (n) => (has(n, "flex_none") ? textPx(kit.texts(n).join(""), LINE_FONT_PX) : arg(n, "min_w") ?? 0);
    const sum = parts.reduce((s, n) => s + least(n), 0) + 5 * (parts.length - 1);
    assert.ok(sum <= w - 24 + 1e-9, `${w} ${name}: ${sum}`);
    assert.ok(parts.some((n) => kit.idOf(n) === "next-wait"), "the wait drawn");
  }
});

test("past the largest dish, the content stays at the top and the rest is the block's chrome", async () => {
  fixture();
  const tree = sized(await mount({ view: "status" }), 320, 600);
  assert.equal(arg(kit.byId(tree, "status-dish"), "w"), 296);
  const body = kit.byId(tree, "status");
  assert.ok(arg(body, "pt") === 6 && !has(body, "justify_center") && !has(body, "justify_end"));
  assert.equal(arg(body, "bg"), undefined, "no fill of its own");
  assert.equal(arg(kit.byId(tree, "herdradar"), "bg"), T.chrome);
  for (const [id, px] of [["status-headline", 15], ["status-split", 11.5], ["status-next", 11.5]]) assert.equal(arg(kit.byId(tree, id), "text_size"), px, id);
});

test("a window opened from a stacked header starts at the block's edge and the strip's bottom", async () => {
  fixture();
  const copy = await mount({ view: "status", centerOpens: "my-list" });
  const tree = sized(copy, 320, 400);
  const header = kit.byId(tree, "status");
  const cx = kit.fakeCx();
  kit.handlerOf(header, "on_mouse_down")({ button: "left", click_count: 1, position: { x: 1300, y: 160 }, local_position: { x: 20, y: 120 } }, cx);
  kit.handlerOf(header, "on_click")({ click_count: 1 }, cx);
  assert.deepEqual(host.overlays[0].props.anchor, { x: 1280, y: 40, width: 320, height: 400 - 30, side: "left" });
});

test("a drag step is one render: a new height redraws the header at its new size", async () => {
  fixture();
  const copy = await mount({ view: "status" });
  sized(copy, 320, 178);
  for (const [h, dish] of [[190, 144], [262, 152], [320, 210], [190, 144], [178, 132]]) {
    const tree = sized(copy, 320, h);
    assert.equal(arg(kit.byId(tree, "status-dish"), "w"), dish, `${h}`);
  }
});
