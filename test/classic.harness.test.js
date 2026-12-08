// The classic layout's one copy: the default view (the radar over the timeline) with the list's
// props, `folded`, `terminals` and `newSpace`, in its 360 px column.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { SENTINELS, agent, mount } from "./harness/view.js";
import { host } from "./harness/herdr.js";
import * as kit from "./harness/gpui-kit.js";

const classic = JSON.parse(fs.readFileSync(new URL("../layouts/herdradar-classic.json", import.meta.url), "utf8"));
const blocks = (node) => (node.type === "block" ? [node] : (node.children ?? []).flatMap(blocks));
const PROPS = blocks(classic).find((b) => b.content?.mod === "herdradar").content.props;

const tab = (id, index) => ({ id, index, name: String(index), named: false });
const pane = (id, terminal, tabId, extra = {}) => ({
  pane: id, terminal, tab: tabId, title: "", name: null, cwd: null, branch: null, status: null, app: null,
  program: { key: "shell", name: "zsh" }, focused: false, zoomed: false, movable: true, program_background: null, ...extra,
});

// web: login (blocked); api, where the person is: deploy (working) and a shell; docs: empty.
function fixture() {
  host.reset();
  host.theme = { ...SENTINELS };
  host.spaces = [
    { id: "s1", name: "web", tabs: [tab("tab-t1", 1)] },
    { id: "s2", name: "api", tabs: [tab("tab-t3", 1), tab("tab-x1", 2)] },
    { id: "s3", name: "docs", tabs: [] },
  ];
  host.agents = [agent("t1", "s1", "login", "blocked"), agent("t3", "s2", "deploy", "working")];
  host.agents[1].focused = true;
  host.terminals = [];
  host.panes = [pane("p-t1", "t1", "tab-t1", { status: "blocked", app: "claude" }), pane("p-t3", "t3", "tab-t3", { status: "working", app: "claude" }), pane("p-x1", "x1", "tab-x1")];
  host.focused = { ...host.focused, space: "s2", tab: "tab-t3", pane: "p-t3", terminal: "t3", agent: "t3" };
}
const sized = (copy, width, height) => {
  kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width, height }, copy.cx);
  return copy.render();
};
const ids = (tree, prefix) => kit.all(tree).map((n) => kit.idOf(n) ?? "").filter((id) => id.startsWith(prefix));
const kidsOf = (n) => kit.nodeOf(n).kids.map(kit.nodeOf).filter(Boolean);

test("the classic copy at 360 px: the radar, its tab row, the timeline with the + after its title, folded spaces, the open space's shell, and the more mark", async () => {
  assert.deepEqual(PROPS, { folded: true, terminals: true, newSpace: true });
  fixture();
  const copy = await mount(PROPS);
  assert.equal(copy.view.props.view, "both");
  let tree = sized(copy, 360, 700);
  assert.ok(kit.byId(tree, "radar"), "the radar");
  assert.ok(kit.byId(tree, "expand:tab"), "its own tab button, the one in the layout");
  const header = kidsOf(kit.byId(tree, "timeline"))[0];
  const title = kidsOf(header)[1];
  assert.deepEqual(kidsOf(title).map((n) => kit.idOf(n) ?? null), ["timeline-toggle", "space-new"], "the + follows the title");
  assert.deepEqual(kidsOf(header).slice(2).map((n) => kit.idOf(n)), ["window:1h", "window:today", "window:24h", "window:72h", "window:7d"], "and the window buttons fit beside it");
  assert.deepEqual(ids(tree, "group:"), ["group:s1", "group:s2", "group:s3"]);
  assert.equal(kit.texts(kit.byId(tree, "group:s1"))[0], "▸", "web folded");
  assert.equal(kit.texts(kit.byId(tree, "group:s2"))[0], "▾", "api, where the person is, open");
  assert.deepEqual(ids(tree, "row:"), ["row:t3", "row:x1"], "deploy and the shell");
  // More rows than the list shows: the mark at its bottom edge.
  copy.view.rowsScroll.offset = () => ({ x: 0, y: 0 });
  copy.view.rowsScroll.content_size = () => ({ width: 300, height: 400 });
  copy.view.rowsScroll.viewport_size = () => ({ width: 300, height: 120 });
  await copy.cx.tick();
  tree = copy.render();
  assert.ok(kit.byId(tree, "timeline-more"), "the more mark");
});
