// The layout files: the default and the compact one put a status header copy (the window's drag
// region) above a timeline copy (none) that stands in for the spaces list, and differ only in the
// header's height; the classic one has the radar and the timeline in one column at the right.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (name) => fs.readFileSync(new URL(`../layouts/${name}.json`, import.meta.url), "utf8");
const FOOT = { id: "side-foot", type: "block", size: { px: 72 }, content: { mod: "workspace-chrome", props: { footer: true } } };
const blocks = (node) => (node.type === "block" ? [node] : (node.children ?? []).flatMap(blocks));

const NAMES = ["herdradar", "herdradar-classic", "herdradar-compact"];

test("exactly three layout files, each parses as JSON, each titled for Settings", () => {
  for (const name of NAMES) assert.doesNotThrow(() => JSON.parse(read(name)), name);
  const files = fs.readdirSync(new URL("../layouts/", import.meta.url)).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort();
  assert.deepEqual(files, [...NAMES].sort());
  assert.deepEqual(NAMES.map((n) => JSON.parse(read(n)).title), ["herdradar", "herdradar classic", "herdradar compact"]);
});

test("the pictures: preview.png for the default, preview-classic.png for the classic, and the README shows both", () => {
  const root = (f) => new URL(`../${f}`, import.meta.url);
  const pngs = fs.readdirSync(root("")).filter((f) => f.endsWith(".png")).sort();
  assert.deepEqual(pngs, ["preview-classic.png", "preview.png"]);
  const readme = fs.readFileSync(root("README.md"), "utf8");
  const shown = [...readme.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map((m) => m[1]);
  assert.deepEqual(shown.filter((f) => f.endsWith(".png")), ["preview.png", "preview-classic.png"], "the default first");
});

test("the classic layout: one herdradar block at the right with the list's props, no drag region", () => {
  const classic = JSON.parse(read("herdradar-classic"));
  const mine = blocks(classic).filter((b) => b.content?.mod === "herdradar");
  assert.deepEqual(mine, [{
    id: "herdradar", type: "block", size: { px: 360 }, min: 240, max: 640, background: "chrome",
    content: { mod: "herdradar", props: { folded: true, terminals: true, newSpace: true } },
  }]);
  assert.equal(classic.children.at(-1), mine[0]);
});

for (const [name, height, least] of [["herdradar", 406, 178], ["herdradar-compact", 106, 106]]) test(`${name}: a ${height} px status block (least ${least} px) that drags the window and a timeline block that does not and has the new-space button and no tab button of its own, no spaces list, then the tab bar over the tab`, () => {
  const left = JSON.parse(read(name));
  const classic = JSON.parse(read("herdradar-classic"));
  for (const k of ["id", "type", "background", "divider"]) assert.deepEqual(left[k], classic[k], k);
  const all = blocks(left);
  const mine = all.filter((b) => b.content?.mod === "herdradar");
  assert.deepEqual(mine.map((b) => b.content.props), [{ view: "status", block: "status" }, { view: "timeline", folded: true, terminals: true, newSpace: true, tab: false }]);
  assert.deepEqual(mine.map((b) => b.window_drag === true), [true, false], "only the status block is a drag region");
  assert.equal("window_drag" in mine[1], false);
  assert.equal(all.filter((b) => b.content?.mod === "spaces").length, 0, "the timeline stands in for Herdr's spaces list");
  const col = left.children[0];
  assert.deepEqual([col.id, col.type, col.size, col.min, col.max, col.background], ["left", "column", { px: 320 }, 240, 640, "chrome"]);
  // The header and the list in a column of their own over the footer: its divider draws the one
  // boundary between them, in the border colour, in the accent colour under the pointer and while
  // dragged; the footer draws its own top line, so the side column has no divider.
  assert.equal("divider" in col, false);
  assert.deepEqual(col.children.map((c) => c.id), ["side-top", "side-foot"]);
  const top = col.children[0];
  // Herdr's boundaries are draggable unless a row or column says `resizable: false`.
  assert.equal("resizable" in top || "resizable" in col, false);
  assert.deepEqual(top, {
    id: "side-top", type: "column", size: { weight: 1 }, divider: { width: 1, color: "border", hover: "accent" },
    children: [
      {
        id: "status", type: "block", size: { px: height }, min: least, background: "chrome", window_drag: true,
        content: { mod: "herdradar", props: { view: "status", block: "status" } },
      },
      { id: "timeline", type: "block", size: { weight: 1 }, min: 150, background: "chrome", content: { mod: "herdradar", props: { view: "timeline", folded: true, terminals: true, newSpace: true, tab: false } } },
    ],
  });
  assert.deepEqual(col.children[1], FOOT);
  // The timeline takes all that the header, the divider and the footer leave: 341 px of an 820 px
  // window in the default layout (421 of a 600 px window in the compact one); where that is under
  // its least, the header is made shorter (`block`). Its least, 150 px: its 24 px title bar, its
  // 14 px time axis and three 30 px space rows (128 px), and 22 px of a fourth.
  assert.equal(820 - 406 - 1 - 72, 341);
  assert.equal(600 - 106 - 1 - 72, 421);
  assert.equal(150 - (24 + 14 + 3 * 30), 22);
  assert.equal("max" in top.children[0], false, "the header has no most height");
  const [tabs, body] = left.children[1].children;
  const main = body.children[0];
  assert.equal(left.children[1].type, "column");
  assert.deepEqual([tabs.size, tabs.window_drag, tabs.content], [{ px: 30 }, true, { mod: "tabs" }]);
  assert.deepEqual(main.content, { tab: "active" });
  assert.equal(left.children.length, 2);
});

test("the compact layout is the default one with a shorter header: its px 106 for 406 and its min 106 for 178, and its title", () => {
  const def = JSON.parse(read("herdradar")), compact = JSON.parse(read("herdradar-compact"));
  def.children[0].children[0].children[0].size = { px: 106 };
  def.children[0].children[0].children[0].min = 106;
  def.title = "herdradar compact";
  assert.deepEqual(compact, def);
});

test("every layout keeps a way to Settings: a workspace-chrome footer at the foot of the side column, right below the spaces list or the timeline, and no node named sidebar", () => {
  const ids = (n) => [n.id, ...(n.children ?? []).flatMap(ids)];
  const classic = JSON.parse(read("herdradar-classic"));
  const parentOf = (node, id) => (node.children ?? []).find((c) => c.id === id) ? node : (node.children ?? []).map((c) => parentOf(c, id)).find(Boolean);
  for (const [name, layout] of NAMES.map((n) => [n, JSON.parse(read(n))])) {
    assert.equal(ids(layout).includes("sidebar"), false, name);
    const foot = blocks(layout).filter((b) => b.content?.mod === "workspace-chrome");
    assert.deepEqual(foot, [FOOT], name);
    const col = parentOf(layout, "side-foot");
    assert.equal(col.type, "column", name);
    // In the default and compact layouts the timeline is the last block of the column right above the footer.
    const above = name === "herdradar-classic" ? "spaces" : "side-top";
    if (name !== "herdradar-classic") assert.equal(parentOf(layout, "timeline").children.at(-1).id, "timeline", name);
    const at = col.children.findIndex((c) => c.id === above);
    assert.equal(col.children[at + 1], foot[0], `${name}: the footer is right below ${above}`);
    assert.equal(col.children.at(-1), foot[0], name);
  }
  const side = classic.children[0];
  assert.deepEqual([side.size, side.min, side.max, side.background], [{ px: 220 }, 140, 400, "chrome"]);
});

test("the Files and Changes buttons of the tab bar work: a hidden panel with a panel-body stack of files and changes beside main, in every layout", () => {
  const find = (n, id) => (n.id === id ? n : (n.children ?? []).map((c) => find(c, id)).find(Boolean));
  for (const name of NAMES) {
    const layout = JSON.parse(read(name));
    const body = find(layout, "work-body");
    assert.equal(body.type, "row", name);
    assert.deepEqual(body.children.map((c) => c.id), ["main", "panel"], name);
    assert.deepEqual(body.children[0].content, { tab: "active" }, name);
    const panel = body.children[1];
    assert.deepEqual([panel.hidden, panel.size, panel.min, panel.max, panel.background, panel.padding], [true, { px: 368 }, 280, 900, "background", [1, 0]], name);
    const stack = panel.children[0];
    assert.deepEqual([stack.id, stack.type, stack.active], ["panel-body", "stack", "files"], name);
    assert.deepEqual(stack.children.map((c) => [c.id, c.content.mod]), [["files", "files"], ["changes", "changes"]], name);
  }
});
