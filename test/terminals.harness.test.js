// The `terminals` prop: under an open space the timeline also lists the space's terminals that are
// not agents, as plain rows in Herdr's order, that go to their pane and are never counted.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { SENTINELS, agent, mount, built } from "./harness/view.js";
import { host } from "./harness/herdr.js";
import * as kit from "./harness/gpui-kit.js";

const GROUPS_KEY = "herdradar.timeline.groups";
const MIN = 60000;

const tab = (id, index, name = null) => ({ id, index, name: name ?? String(index), named: name !== null });
// One of Herdr's panes (panes()): a terminal pane unless `mod` names a mod; with a title the mod
// must never show.
const pane = (id, terminal, tabId, extra = {}) => ({
  pane: id, terminal, tab: tabId, title: "SECRET TITLE", name: null, cwd: null, branch: null, status: null, app: null,
  program: { key: "shell", name: "zsh" }, focused: false, zoomed: false, movable: true, program_background: null, ...extra,
});
const agentPane = (address) => pane(`p-${address}`, address, `tab-${address}`, {
  status: "working", app: "claude", program: { key: "claude", name: "Claude Code" },
});

// web: login (blocked), a shell, signup (done); api: deploy (working) with a blocked sub-agent,
// then a named tab whose terminal has no name and no program name, beside a mod pane; docs: two
// panes in one tab and no agent; empty: no tabs.
function fixture() {
  host.reset();
  host.theme = { ...SENTINELS };
  host.spaces = [
    { id: "s1", name: "web", tabs: [tab("tab-t1", 1), tab("tab-x1", 2), tab("tab-t2", 3)] },
    { id: "s2", name: "api", tabs: [tab("tab-t3", 1), tab("tab-x2", 2, "server")] },
    { id: "s3", name: "docs", tabs: [tab("tab-x3", 1)] },
    { id: "s4", name: "empty", tabs: [] },
  ];
  host.agents = [
    agent("t1", "s1", "login", "blocked", { since: Date.now() - 6 * MIN }),
    agent("t2", "s1", "signup", "done", { since: Date.now() - 14 * MIN }),
    agent("t3", "s2", "deploy", "working"),
  ];
  host.terminals = [{ address: "t9", state: "live", parent: "t3", status: "error", program: { name: "Helper" } }];
  host.panes = [
    agentPane("t1"),
    pane("p-x1", "x1", "tab-x1"),
    agentPane("t2"),
    agentPane("t3"),
    pane("p-x2", "x2", "tab-x2", { program: { key: "program", name: "" } }),
    pane("p-m1", null, "tab-x2", { mod: "board", title: "board", program: undefined }),
    pane("p-x3", "x3", "tab-x3", { name: "  logs  ", program: { key: "nvim", name: "Neovim" } }),
    pane("p-x4", "x4", "tab-x3", { program: null }),
  ];
}

const ids = (tree, prefix) => kit.all(tree).map((n) => kit.idOf(n) ?? "").filter((id) => id.startsWith(prefix));
const calls = (n, name) => kit.nodeOf(n).calls.filter(([k]) => k === name).map(([, a]) => a[0]);
const has = (n, name, value) => calls(n, name).includes(value);
const holder = (tree, text) => kit.all(tree).find((n) => n.kids.includes(text)) ?? null;
const icons = (n) => kit.all(n).filter((x) => x.kind === "svg").map((x) => x.path);
const goes = () => host.actions.filter(([k, name]) => k === "run" && ["space.select", "tab.select", "pane.focus", "agent.focus"].includes(name));

test("off by default: the same rows, the same drawing and nothing more read or kept", async () => {
  fixture();
  const on = await mount({ view: "timeline" });
  const tree = on.render();
  assert.deepEqual(ids(tree, "row:"), ["row:t1", "row:t2", "row:t3", "row:t9"]);
  assert.equal(host.paneReads, 0, "panes() is not read");
  const drawn = JSON.stringify(kit.nodeOf(tree));
  const kept = JSON.stringify([...host.storage.keys()]);
  fixture();
  host.panes = [];
  const without = await mount({ view: "timeline" });
  assert.equal(JSON.stringify(kit.nodeOf(without.render())), drawn, "byte for byte");
  assert.equal(JSON.stringify([...host.storage.keys()]), kept, "the same keys kept");
  // A copy opened in a tab is given the same props as before.
  without.view.openTab();
  const props = host.actions.find(([, n]) => n === "tab.new")[2].props;
  assert.equal("terminals" in props, false);
});

test("with terminals on, an open space lists its other terminals in Herdr's order among its agents, sub-agents under their parent", async () => {
  fixture();
  const tree = (await mount({ view: "timeline", terminals: true })).render();
  assert.deepEqual(ids(tree, "row:"), ["row:t1", "row:x1", "row:t2", "row:t3", "row:t9", "row:x2", "row:x3", "row:x4"]);
  assert.deepEqual(ids(tree, "group:"), ["group:s1", "group:s2", "group:s3", "group:s4"]);
  assert.equal(kit.byId(tree, "row:p-m1"), null, "a mod pane is not listed");
});

test("a terminal's row is named by its pane's name, else its named tab, else its program, else terminal; never its title", async () => {
  fixture();
  const tree = (await mount({ view: "timeline", terminals: true })).render();
  const name = (k) => kit.texts(kit.byId(tree, `row:${k}`))[1];
  assert.equal(name("x1"), "zsh", "an unnamed pane running a shell: the shell's name");
  assert.equal(name("x2"), "server", "the one terminal of a named tab: the tab's name");
  assert.equal(name("x3"), "logs", "the pane's name, trimmed, over its program");
  assert.equal(name("x4"), "terminal", "nothing to go by");
  assert.ok(!kit.texts(tree).some((s) => s.includes("SECRET")), "no title anywhere");
  assert.ok(!kit.all(tree).some((n) => n.calls.some(([k, a]) => (k === "tooltip" || k === "accessibility_label") && String(a[0]).includes("SECRET"))));
});

test("a terminal's row is a 24 px row with a dim prompt mark in the lead lane and a muted, regular name: no status glyph, no bars, no now line, no wait", async () => {
  fixture();
  const tree = (await mount({ view: "timeline", terminals: true })).render();
  const row = kit.byId(tree, "row:x1");
  const agentRow = kit.byId(tree, "row:t3");
  assert.ok(has(row, "h", 24));
  const name = holder(row, "zsh");
  assert.ok(has(name, "text_size", 13) && has(name, "text_color", SENTINELS.muted) && !has(name, "font_weight", 600));
  assert.deepEqual(icons(row), [], "no status glyph");
  assert.deepEqual(kit.texts(row), [">_", "zsh"], "the mark, the name; no wait, no count");
  const mark = holder(row, ">_");
  assert.ok(has(mark, "text_color", SENTINELS.dim), "the mark is dim");
  // One mark per terminal's row, and none on an agent's row.
  assert.equal(kit.texts(tree).filter((x) => x === ">_").length, 4);
  assert.ok(!kit.texts(agentRow).includes(">_"));
  // The agent's row draws its track (bars and the now line); the terminal's track is an empty box.
  const boxes = (r) => kit.all(r).filter((n) => has(n, "absolute", undefined) && n.calls.some(([k]) => k === "bg")).length;
  assert.ok(boxes(agentRow) > 0);
  assert.equal(boxes(row), 0);
  for (const s of ["blocked", "done", "working", "idle", "accent"]) assert.ok(!kit.all(row).some((n) => has(n, "bg", SENTINELS[s])), s);
});

test("a space whose only tabs are terminals has a chevron and its rows; its marks and hover count nothing", async () => {
  fixture();
  const tree = (await mount({ view: "timeline", terminals: true })).render();
  const docs = kit.byId(tree, "group:s3");
  assert.deepEqual(kit.texts(docs), ["▾", "D", "docs"], "a chevron, no marks");
  assert.deepEqual(icons(docs), []);
  assert.equal(kit.handlerOf(docs, "tooltip"), "go to docs");
  assert.deepEqual(kit.texts(kit.byId(tree, "group:s4")), ["E", "empty"], "a space with nothing is still bare");
  assert.equal(kit.handlerOf(kit.byId(tree, "group:s1"), "tooltip"), "go to web · 1 blocked · 1 done", "the terminal adds nothing");
});

test("a click or Enter on a terminal's row goes to its space, its tab and its pane, whatever click says; a right press does nothing", async () => {
  for (const click of ["card", "go"]) {
    fixture();
    const { view, render } = await mount({ view: "timeline", terminals: true, click });
    kit.handlerOf(kit.byId(render(), "row:x2"), "on_click")({}, kit.fakeCx());
    assert.deepEqual(goes(), [
      ["run", "space.select", { id: "s2" }], ["run", "tab.select", { id: "tab-x2" }], ["run", "pane.focus", { pane: "p-x2" }],
    ], click);
    assert.equal(host.overlays.length, 0, "no card");
    view.last = {};
    host.actions = [];
    kit.handlerOf(kit.byId(render(), "row:x3"), "on_key_down")({ key: "enter" }, kit.fakeCx());
    assert.deepEqual(goes().at(-1), ["run", "pane.focus", { pane: "p-x3" }]);
    view.last = {};
    host.actions = [];
    const row = kit.byId(render(), "row:x1");
    const right = row.calls.find(([k, a]) => k === "on_mouse_down" && a[0] === "right")?.[1][1];
    assert.ok(right, "the right press is heard, so it goes nowhere else");
    right({ button: "right", click_count: 1, position: { x: 10, y: 10 } }, kit.fakeCx());
    kit.handlerOf(kit.byId(render(), "row:x1"), "on_click")({ click_count: 1 }, kit.fakeCx());
    assert.deepEqual(goes(), []);
    assert.equal(host.overlays.length, 0);
  }
});

test("Up and Down walk through terminal rows; Left goes to their space; the hover and the ring are a row's", async () => {
  fixture();
  const { view, render } = await mount({ view: "timeline", terminals: true });
  const focusedTo = [];
  for (const [k, h] of view.focus) h.focus = () => focusedTo.push(`row:${k}`);
  for (const [k, h] of view.groupFocus) h.focus = () => focusedTo.push(`group:${k}`);
  const key = (id, name) => kit.handlerOf(kit.byId(render(), id), "on_key_down")({ key: name }, kit.fakeCx());
  key("row:t1", "down");
  key("row:x1", "down");
  key("row:x2", "down");
  key("group:s3", "down");
  key("row:x4", "up");
  key("row:x4", "left");
  assert.deepEqual(focusedTo, ["row:x1", "row:t2", "group:s3", "row:x3", "row:x3", "group:s3"]);
  const row = kit.byId(render(), "row:x1");
  assert.ok(has(row, "tab_index", 0) && calls(row, "hover").length === 1);
});

test("a folded space shows none of its terminals; with folded on, a space of terminals alone starts folded but the one you are in", async () => {
  fixture();
  const { render } = await mount({ view: "timeline", terminals: true });
  kit.handlerOf(kit.byId(render(), "fold:s1"), "on_click")({}, kit.fakeCx());
  kit.handlerOf(kit.byId(render(), "fold:s3"), "on_click")({}, kit.fakeCx());
  let tree = render();
  assert.deepEqual(ids(tree, "row:"), ["row:t3", "row:t9", "row:x2"]);
  assert.deepEqual(JSON.parse(host.storage.get(GROUPS_KEY)), ["s1", "s3"]);
  assert.deepEqual(kit.texts(kit.byId(tree, "group:s3")), ["▸", "D", "docs"], "folded: no track, no marks");

  fixture();
  host.spaces[2].active = true;
  host.focused = { ...host.focused, space: "s3" };
  tree = (await mount({ view: "timeline", terminals: true, folded: true })).render();
  assert.deepEqual(ids(tree, "row:"), ["row:x3", "row:x4"]);
  assert.deepEqual(kit.texts(kit.byId(tree, "group:s1")).slice(0, 3), ["▸", "W", "web"]);
});

test("terminals are never counted: not on the radar, in the agent order, the history or a folded space's track", async () => {
  fixture();
  const copy = await mount({ view: "both", terminals: true, window: "1h" });
  await copy.cx.tick();
  await built(copy);
  const tree = copy.render();
  assert.ok(kit.byId(tree, "row:x1"), "listed on the timeline");
  assert.ok(!ids(tree, "blip:").some((id) => /x\d/.test(id)), "no blip");
  assert.ok(!host.agentOrders.flat().some((k) => /^x/.test(k)));
  const dir = `${host.io.root}/mods/herdradar/.history`;
  const text = fs.readdirSync(dir).map((f) => fs.readFileSync(`${dir}/${f}`, "utf8")).join("");
  assert.ok(text.includes('"t1"') && !/"x\d"/.test(text), "only agents are recorded");
  kit.handlerOf(kit.byId(copy.render(), "fold:s1"), "on_click")({}, kit.fakeCx());
  await built(copy);
  const folded = copy.view.timelinePart(copy.view.picture(360, 720), copy.view.geometry(360, 720).timelineW).groups[0];
  assert.equal(folded.collapsed, true);
  assert.deepEqual(folded.rows, []);
});

test("a terminal that becomes an agent turns into its row in the same place, and back when the agent exits; never two rows", async () => {
  fixture();
  const copy = await mount({ view: "timeline", terminals: true });
  const order = () => ids(copy.render(), "row:");
  const before = order();
  host.agents.splice(1, 0, agent("x1", "s1", "fixes", "working", { pane: "p-x1", tab: "tab-x1" }));
  host.panes[1] = { ...host.panes[1], status: "working", app: "claude", program: { key: "claude", name: "Claude Code" } };
  await copy.cx.tick();
  assert.deepEqual(order(), before, "the build may still run: no gap and no second row");
  await built(copy);
  assert.deepEqual(order(), before);
  const row = kit.byId(copy.render(), "row:x1");
  assert.ok(has(holder(row, "fixes"), "text_color", SENTINELS.foreground), "now the agent's row");
  host.agents.splice(1, 1);
  host.panes[1] = pane("p-x1", "x1", "tab-x1");
  await copy.cx.tick();
  assert.deepEqual(order(), before);
  await built(copy);
  assert.deepEqual(order(), before, "no closed row beside the plain one");
  assert.ok(has(holder(kit.byId(copy.render(), "row:x1"), "zsh"), "text_color", SENTINELS.muted));
});

test("terminal rows cost no redraw of their own: render reads no panes and works nothing out again while nothing changed", async () => {
  fixture();
  const copy = await mount({ view: "timeline", terminals: true });
  copy.render();
  const reads = host.paneReads, pic = copy.view.pic;
  for (let i = 0; i < 3; i++) copy.render();
  assert.equal(host.paneReads, reads, "render does not read panes()");
  assert.equal(copy.view.pic, pic);
  // A sample reads the panes; a change only in a title, a folder or a scroll is no change.
  host.panes = host.panes.map((p) => ({ ...p, title: "other", cwd: "/tmp", scroll: { total: 9, offset: 1, len: 3, from_bottom: 5 } }));
  await copy.cx.tick();
  assert.ok(host.paneReads > reads);
  const version = copy.view.version;
  await copy.cx.tick();
  assert.equal(copy.view.version, version);
  copy.render();
  // A pane renamed is taken up at the next sample.
  host.panes[1] = { ...host.panes[1], name: "repl" };
  await copy.cx.tick();
  assert.equal(kit.texts(kit.byId(copy.render(), "row:x1"))[1], "repl");
});

test("a child agent with a pane of its own stays right under its parent; terminals of the tabs between go before the parent's next sibling", async () => {
  host.reset();
  host.theme = { ...SENTINELS };
  host.spaces = [{ id: "s1", name: "web", tabs: [tab("tab-a1", 1), tab("tab-x2", 2), tab("tab-b", 3), tab("tab-c", 4)] }];
  host.agents = [agent("a1", "s1", "lead", "working"), agent("b", "s1", "other", "working"), agent("c", "s1", "helper", "working")];
  host.terminals = [{ address: "c", state: "live", parent: "a1", status: "working" }];
  host.panes = [agentPane("a1"), pane("p-x2", "x2", "tab-x2"), agentPane("b"), agentPane("c")];
  const tree = (await mount({ view: "timeline", terminals: true })).render();
  assert.deepEqual(ids(tree, "row:"), ["row:a1", "row:c", "row:x2", "row:b"]);
});

test("a pane that reports an agent's status is never a plain row, and an agent is matched to its pane by the pane too", async () => {
  fixture();
  // A program that reports a status Herdr has not listed among the agents yet.
  host.panes[1] = { ...host.panes[1], status: "working" };
  // An agent whose address is written otherwise than its pane's terminal.
  host.agents[2] = agent("m/t3", "s2", "deploy", "working", { pane: "p-t3" });
  host.terminals[0] = { ...host.terminals[0], parent: "m/t3" };
  const tree = (await mount({ view: "timeline", terminals: true })).render();
  assert.deepEqual(ids(tree, "row:"), ["row:t1", "row:t2", "row:m/t3", "row:t9", "row:x2", "row:x3", "row:x4"]);
});

test("a click on a terminal that has gone since the list was read runs nothing for what is gone", async () => {
  fixture();
  const { view, render } = await mount({ view: "timeline", terminals: true });
  const click = (id) => {
    view.last = {};
    host.actions = [];
    kit.handlerOf(kit.byId(render(), id), "on_click")({}, kit.fakeCx());
    return goes();
  };
  host.panes = host.panes.filter((p) => p.pane !== "p-x2");
  assert.deepEqual(click("row:x2"), [["run", "space.select", { id: "s2" }], ["run", "tab.select", { id: "tab-x2" }]], "the pane is gone");
  host.spaces[1] = { ...host.spaces[1], tabs: host.spaces[1].tabs.filter((t) => t.id !== "tab-x2") };
  assert.deepEqual(click("row:x2"), [["run", "space.select", { id: "s2" }]], "its tab is gone too");
  // The row drawn before its space closed.
  const stale = kit.handlerOf(kit.byId(render(), "row:x3"), "on_click");
  host.spaces = host.spaces.filter((s) => s.id !== "s3");
  view.last = {};
  host.actions = [];
  stale({}, kit.fakeCx());
  assert.deepEqual(goes(), [], "its space is gone");
});

test("an agent's terminal still open after it exits is not taken as the past of a new agent of the same name", async () => {
  for (const terminals of [false, true]) {
    host.reset();
    host.theme = { ...SENTINELS };
    host.spaces = [{ id: "s1", name: "web", tabs: [tab("tab-api", 1, "api")] }];
    const pa = { ...agentPane("a"), tab: "tab-api" }, pb = { ...agentPane("b"), tab: "tab-api" };
    host.agents = [agent("a", "s1", "api", "working", { pane: "p-a", tab: "tab-api" })];
    host.panes = [pa];
    const copy = await mount({ view: "timeline", terminals, window: "1h" });
    await copy.cx.tick();
    host.agents = [];
    host.panes = [{ ...pa, status: null, app: null, program: { key: "shell", name: "zsh" } }];
    await copy.cx.tick();
    host.agents = [agent("b", "s1", "api", "working", { pane: "p-b", tab: "tab-api" })];
    host.panes = [host.panes[0], pb];
    await copy.cx.tick();
    await built(copy);
    const chain = copy.view.facts.stitched.value.get("b");
    if (terminals) {
      assert.equal(chain, undefined, "the open terminal is not gone");
      assert.deepEqual(ids(copy.render(), "row:"), ["row:a", "row:b"]);
    } else assert.deepEqual(chain, ["a"], "without the prop the rule is as before");
  }
});

test("a child whose parent is in another space is a parent row in its own space and places the terminals before it", async () => {
  host.reset();
  host.theme = { ...SENTINELS };
  host.spaces = [
    { id: "s1", name: "web", tabs: [tab("tab-p", 1)] },
    { id: "s2", name: "api", tabs: [tab("tab-x", 1), tab("tab-c", 2), tab("tab-e", 3)] },
  ];
  host.agents = [agent("p", "s1", "lead", "working"), agent("c", "s2", "helper", "working"), agent("e", "s2", "other", "working")];
  host.terminals = [{ address: "c", state: "live", parent: "p", status: "working" }];
  host.panes = [agentPane("p"), pane("p-x", "x", "tab-x"), agentPane("c"), agentPane("e")];
  const tree = (await mount({ view: "timeline", terminals: true })).render();
  assert.deepEqual(ids(tree, "row:"), ["row:p", "row:x", "row:c", "row:e"]);
});

test("moving a tab or swapping panes builds nothing again; opening a terminal does", async () => {
  fixture();
  const copy = await mount({ view: "timeline", terminals: true });
  await copy.cx.tick();
  await built(copy);
  const stitched = copy.view.facts.stitched;
  host.panes = [...host.panes].reverse();
  host.spaces = host.spaces.map((s) => ({ ...s, tabs: [...s.tabs].reverse().map((t, i) => ({ ...t, index: i + 1 })) }));
  await copy.cx.tick();
  await built(copy);
  assert.equal(copy.view.facts.stitched, stitched, "the same terminals in another order: nothing worked out again");
  host.panes = [...host.panes, pane("p-x5", "x5", "tab-x3")];
  await copy.cx.tick();
  await built(copy);
  assert.notEqual(copy.view.facts.stitched, stitched, "a new terminal may change the restart rule");
});

test("a shell that ran an agent is named by what it runs now, never by the agent's report; a named tab with two terminals names each by its program", async () => {
  fixture();
  host.spaces[2].tabs = [tab("tab-x3", 1, "split")];
  host.panes[1] = { ...host.panes[1], app: "pi" };
  host.panes[6] = { ...host.panes[6], name: null, program: { key: "program", name: "sleep" } };
  host.panes[7] = { ...host.panes[7], program: { key: "shell", name: "zsh" } };
  const tree = (await mount({ view: "timeline", terminals: true })).render();
  const name = (k) => kit.texts(kit.byId(tree, `row:${k}`))[1];
  assert.equal(name("x1"), "zsh");
  assert.deepEqual([name("x3"), name("x4")], ["split sleep", "split zsh 2"]);
});

test("with Herdr's focus on a terminal's pane, its row has the accent edge and no agent row keeps it", async () => {
  fixture();
  host.agents[2].focused = true;
  host.focused = { ...host.focused, space: "s1", tab: "tab-x1", pane: "p-x1", terminal: "x1", agent: null };
  const copy = await mount({ view: "timeline", terminals: true });
  const edged = (tree) => ids(tree, "row:").filter((id) => kit.nodeOf(kit.byId(tree, id)).kids.map(kit.nodeOf).some((n) => n && has(n, "bg", SENTINELS.accent) && has(n, "w", 2)));
  const reads = host.paneReads;
  assert.deepEqual(edged(copy.render()), ["row:x1"]);
  assert.equal(host.paneReads, reads, "read at render from Herdr's focus, not from panes()");
  host.focused = { ...host.focused, space: "s2", tab: "tab-t3", pane: "p-t3", terminal: "t3" };
  assert.deepEqual(edged(copy.render()), ["row:t3"], "back on the agent: its row has it again");
});

test("the one terminal of a named tab reads the tab's name even when it runs a named program", async () => {
  fixture();
  host.panes = host.panes.map((p) => (p.terminal === "x2" ? { ...p, program: { key: "shell", name: "zsh" } } : p));
  const tree = (await mount({ view: "timeline", terminals: true })).render();
  assert.equal(kit.texts(kit.byId(tree, "row:x2"))[1], "server");
});
