import { test } from "node:test";
import assert from "node:assert/strict";
import { toItems, toTerminals, visible, urgencyOrder, waitStart, sightings } from "../mods/herdradar/model.js";
import { normalizeProps } from "../mods/herdradar/props.js";

const agent = (over = {}) => ({
  address: "t1", pane: "p1", space: "sp1", space_name: "atlas", tab: "tb1",
  tab_index: 0, tab_name: "api", status: "working", app: "claude-code",
  program: { key: "claude", name: "Claude Code", agent: true },
  title: "secret title", pane_name: null, seq: 1, pinned: false, focused: false,
  ...over,
});

const item = (over = {}) => ({
  key: "t1", space: "sp1", spaceName: "atlas", tab: "api", app: "claude-code",
  status: "working", sub: false, parent: null, since: null, ...over,
});

test("toItems maps fields and never copies title", () => {
  const [it] = toItems([agent()]);
  assert.deepEqual(it, item());
  assert.equal("title" in it, false);
});

test("a numeric tab name falls back to the program name", () => {
  assert.equal(toItems([agent({ tab_name: "2" })])[0].tab, "claude-code");
  assert.equal(toItems([agent({ tab_name: "", app: null })])[0].tab, "Claude Code");
});

test("a pane's name wins over a named tab", () => {
  assert.equal(toItems([agent({ pane_name: "search" })])[0].tab, "search");
  assert.equal(toItems([agent({ pane_name: "  search " })])[0].tab, "search");
  assert.equal(toItems([agent({ pane_name: "search", tab_name: "3" })])[0].tab, "search");
});

test("a blank or missing pane name falls back to the tab, then the program", () => {
  assert.equal(toItems([agent({ pane_name: "   " })])[0].tab, "api");
  assert.equal(toItems([agent({ pane_name: null })])[0].tab, "api");
  assert.equal(toItems([agent({ pane_name: undefined })])[0].tab, "api");
  assert.equal(toItems([agent({ pane_name: 7 })])[0].tab, "api");
  assert.equal(toItems([agent({ pane_name: "", tab_name: "12" })])[0].tab, "claude-code");
});

test("a paneless sub-agent comes from terminals() and inherits its parent's tab", () => {
  const terms = [
    { address: "t1", parent: null, state: "live", status: "working" },
    { address: "t2", parent: "t1", state: "live", status: "error", program: { name: "codex" } },
    { address: "t3", parent: "t2", state: "live", status: "done", name: "docs" },
    { address: "t4", parent: "t1", state: "gone", status: "working" },
  ];
  const items = toItems([agent()], terms);
  assert.deepEqual(items.map((i) => i.key), ["t1", "t2", "t3"]);
  assert.deepEqual(items[1], item({ key: "t2", app: "codex", status: "blocked", sub: true, parent: "t1" }));
  assert.equal(items[2].status, "idle");
  assert.equal(items[2].parent, "t2");
  assert.equal(items[2].tab, "api");
});

test("a pane-less terminal is kept only when its mapped status is one of the four", () => {
  const terms = ["exited", "running", undefined, "error", "done", "blocked", "working", "idle"].map((status, i) => ({
    address: `s${i}`, parent: "t1", state: "live", status, program: { name: "codex" },
  }));
  const items = toItems([agent()], terms);
  assert.deepEqual(items.slice(1).map((i) => [i.key, i.status]).sort(), [
    ["s3", "blocked"], ["s4", "idle"], ["s5", "blocked"], ["s6", "working"], ["s7", "idle"],
  ]);
});

test("a dropped terminal's own children are dropped with it", () => {
  const terms = [
    { address: "s1", parent: "t1", state: "live", status: "exited" },
    { address: "s2", parent: "s1", state: "live", status: "working" },
  ];
  assert.deepEqual(toItems([agent()], terms).map((i) => i.key), ["t1"]);
});

test("app falls back to the program's name when the agent reports none", () => {
  assert.equal(toItems([agent({ app: null })])[0].app, "Claude Code");
  assert.equal(toItems([agent({ app: "" })])[0].app, "Claude Code");
  assert.equal(toItems([agent({ app: null, program: null })])[0].app, null);
  const terms = [{ address: "t2", parent: "t1", state: "live", status: "working", app: "", program: { name: "codex" } }];
  assert.equal(toItems([agent()], terms)[1].app, "codex");
});

test("a kept sub-agent (has a pane) is listed with its parent but is not sub", () => {
  const terms = [{ address: "t2", parent: "t1", state: "live" }];
  const items = toItems([agent(), agent({ address: "t2", pane: "p2" })], terms);
  assert.equal(items[1].sub, false);
  assert.equal(items[1].parent, "t1");
});

test("a sub-agent that has a pane of its own is called by its pane's name", () => {
  const terms = [{ address: "t2", parent: "t1", state: "live" }];
  const items = toItems([agent(), agent({ address: "t2", pane: "p2", pane_name: "helper", tab_name: "api" })], terms);
  assert.equal(items[1].tab, "helper");
  assert.equal(toItems([agent({ pane_name: "42" })])[0].tab, "42");
});

test("without terminals, sub is false and parent null", () => {
  assert.deepEqual(toItems([agent()]).map((i) => [i.sub, i.parent]), [[false, null]]);
});

const props = (over) => normalizeProps(over);

test("an item carries Herdr's since: the agent's for a pane agent, null when it is no time", () => {
  assert.equal(toItems([agent({ since: 1700000000000 })])[0].since, 1700000000000);
  for (const since of [undefined, null, 0, -5, "1700000000000", NaN, Infinity, {}]) {
    assert.equal(toItems([agent({ since })])[0].since, null, String(since));
  }
});

test("a pane-less sub-agent's since is its terminal's status_ms", () => {
  const terms = [
    { address: "t2", parent: "t1", state: "live", status: "working", status_ms: 1700000000000 },
    { address: "t3", parent: "t1", state: "live", status: "working", status_ms: null },
    { address: "t4", parent: "t1", state: "live", status: "working" },
    { address: "t5", parent: "t1", state: "live", status: "working", status_ms: "1700000000000" },
  ];
  const items = toItems([agent({ since: 5 })], terms);
  const since = Object.fromEntries(items.map((i) => [i.key, i.since]));
  assert.deepEqual(since, { t1: 5, t2: 1700000000000, t3: null, t4: null, t5: null });
});

test("defaults hide idle on the radar and keep it on the timeline", () => {
  const items = [item({ status: "idle" })];
  assert.equal(visible(items, props({}), "radar").length, 0);
  assert.equal(visible(items, props({}), "timeline").length, 1);
});

test("showWorking false hides working on the radar only", () => {
  const items = [item()];
  assert.equal(visible(items, props({ showWorking: false }), "radar").length, 0);
  assert.equal(visible(items, props({ showWorking: false }), "timeline").length, 1);
});

test("a working sub-agent is hidden by default, shown with always", () => {
  const items = [item({ sub: true, parent: "t0" })];
  assert.equal(visible(items, props({}), "radar").length, 0);
  assert.equal(visible(items, props({ subagents: "always" }), "radar").length, 1);
  assert.equal(visible(items, props({ subagents: "always" }), "timeline").length, 1);
});

test("a blocked sub-agent is shown by default, hidden with off", () => {
  const items = [item({ sub: true, parent: "t0", status: "blocked" })];
  assert.equal(visible(items, props({}), "radar").length, 1);
  assert.equal(visible(items, props({}), "timeline").length, 1);
  assert.equal(visible(items, props({ subagents: "off" }), "radar").length, 0);
});

// ---- urgencyOrder ----

const MIN = 60000;
const NOW = 100 * MIN;

test("urgencyOrder: blocked, then done, then working, then idle", () => {
  const items = [
    item({ key: "w1", status: "working" }), item({ key: "i1", status: "idle" }),
    item({ key: "d1", status: "done" }), item({ key: "b1", status: "blocked" }),
  ];
  assert.deepEqual(urgencyOrder(items, new Map(), NOW), ["b1", "d1", "w1", "i1"]);
});

test("urgencyOrder: inside blocked and done the longest known wait comes first, unknown waits last", () => {
  const items = [
    item({ key: "b-unknown", status: "blocked" }), item({ key: "b-short", status: "blocked" }),
    item({ key: "b-long", status: "blocked" }), item({ key: "d-unknown", status: "done" }), item({ key: "d-long", status: "done" }),
  ];
  const waits = new Map([["b-unknown", null], ["b-short", NOW - 2 * MIN], ["b-long", NOW - 40 * MIN], ["d-long", NOW - 90 * MIN]]);
  assert.deepEqual(urgencyOrder(items, waits, NOW), ["b-long", "b-short", "b-unknown", "d-long", "d-unknown"]);
});

test("urgencyOrder: an interrupt first, then higher importance, then the wait", () => {
  const items = [
    item({ key: "a", status: "blocked" }),
    item({ key: "b", status: "blocked", importance: 0.9 }),
    item({ key: "c", status: "blocked", importance: 0.2, interrupt: true }),
    item({ key: "d", status: "blocked", importance: 0.9 }),
    item({ key: "e", status: "done", interrupt: true }),
  ];
  const waits = new Map([["a", NOW - 99 * MIN], ["b", NOW - MIN], ["c", NOW - MIN], ["d", NOW - 5 * MIN], ["e", NOW - MIN]]);
  // The interrupt outranks importance and waits; status still comes first (e is done).
  assert.deepEqual(urgencyOrder(items, waits, NOW), ["c", "d", "b", "a", "e"]);
});

test("urgencyOrder: working and idle by key; equal inputs give the same order, ties by key", () => {
  const items = [
    item({ key: "w2", status: "working" }), item({ key: "w1", status: "working" }),
    item({ key: "b2", status: "blocked" }), item({ key: "b1", status: "blocked" }),
  ];
  const waits = new Map([["b1", NOW - MIN], ["b2", NOW - MIN], ["w1", NOW - 50 * MIN], ["w2", NOW - MIN]]);
  const once = urgencyOrder(items, waits, NOW);
  assert.deepEqual(once, ["b1", "b2", "w1", "w2"]);
  assert.deepEqual(urgencyOrder([...items].reverse(), waits, NOW), once);
});

// ---- waitStart ----

// A source (history.js `statusSince` or `sightings`) saying the item `t1` is in `status` since `since`.
const source = (status, since) => new Map([["t1", { status, since }]]);

test("waitStart: a provider's since wins over Herdr's and over the sources", () => {
  const it = item({ status: "blocked", provider: "tracker", since: NOW - MIN });
  assert.equal(waitStart(it, NOW, source("blocked", NOW - 50 * MIN)), NOW - MIN);
  assert.equal(waitStart(item({ provider: "tracker", since: null }), NOW, source("working", NOW - 50 * MIN)), null);
});

test("waitStart: Herdr's since when it is not later than now, without asking the sources", () => {
  let asked = false;
  const rest = { get() { asked = true; return { status: "blocked", since: NOW - 50 * MIN }; } };
  assert.equal(waitStart(item({ status: "blocked", since: NOW - 12 * MIN }), NOW, rest), NOW - 12 * MIN);
  assert.equal(waitStart(item({ status: "blocked", since: NOW }), NOW, rest), NOW);
  assert.equal(asked, false);
});

test("waitStart: a since in the future or none falls to the sources, which may not know", () => {
  assert.equal(waitStart(item({ since: NOW + MIN }), NOW, source("working", NOW - 3 * MIN)), NOW - 3 * MIN);
  assert.equal(waitStart(item({ since: null }), NOW, source("working", NOW - 3 * MIN)), NOW - 3 * MIN);
  assert.equal(waitStart(item(), NOW, new Map()), null);
  assert.equal(waitStart(item(), NOW), null);
});

test("waitStart: an idle item's start is never Herdr's since; blocked, done and working use it", () => {
  for (const status of ["blocked", "done", "working"]) {
    assert.equal(waitStart(item({ status, since: NOW - 60 * MIN }), NOW, new Map()), NOW - 60 * MIN, status);
  }
  assert.equal(waitStart(item({ status: "idle", since: NOW - 60 * MIN }), NOW, source("idle", NOW - 2 * MIN)), NOW - 2 * MIN);
  assert.equal(waitStart(item({ status: "idle", since: NOW - 60 * MIN }), NOW, new Map()), null);
});

test("waitStart: the first source with the item's status answers, even with an unknown start", () => {
  const it = item({ status: "blocked" });
  assert.equal(waitStart(it, NOW, source("blocked", NOW - 5 * MIN), source("blocked", NOW - MIN)), NOW - 5 * MIN);
  // The history has the status but not its start: the sighting is not asked.
  assert.equal(waitStart(it, NOW, source("blocked", null), source("blocked", NOW - MIN)), null);
  // The history has not caught up with the live status: the sighting answers.
  assert.equal(waitStart(it, NOW, source("working", NOW - 50 * MIN), source("blocked", NOW - MIN)), NOW - MIN);
  assert.equal(waitStart(it, NOW, source("working", NOW - 50 * MIN), source("done", NOW - MIN)), null);
});

// ---- sightings ----

test("sightings: an agent first seen has an unknown start", () => {
  assert.deepEqual([...sightings(new Map(), [item({ status: "blocked" })], NOW)], [["t1", { status: "blocked", since: null }]]);
});

test("sightings: a held status keeps its entry; a changed one starts now", () => {
  const prev = new Map([["t1", { status: "blocked", since: NOW - 5 * MIN }], ["b2", { status: "working", since: null }]]);
  const next = sightings(prev, [item({ status: "blocked" }), item({ key: "b2", status: "done" })], NOW);
  assert.equal(next.get("t1"), prev.get("t1"));
  assert.deepEqual(next.get("b2"), { status: "done", since: NOW });
});

test("sightings: an agent no longer among the items is dropped, and the old map is not changed", () => {
  const prev = new Map([["t1", { status: "idle", since: null }]]);
  assert.equal(sightings(prev, [], NOW).size, 0);
  assert.equal(prev.size, 1);
});

// ---- toTerminals ----

const tabOf = (id, index, name = null) => ({ id, index, name: name ?? String(index), named: name !== null });
const paneOf = (pane, terminal, tab, over = {}) => ({
  pane, terminal, tab, title: "secret title", name: null, status: null, app: null, program: { key: "shell", name: "zsh" }, ...over,
});

test("toTerminals: every terminal pane in space, tab, pane order, with its space and tab; mod panes and unknown tabs left out", () => {
  const spaces = [
    { id: "sp1", name: "atlas", tabs: [tabOf("b", 1), tabOf("a", 2)] },
    { id: "sp2", name: "ops", tabs: [tabOf("c", 1)] },
  ];
  const panes = [
    paneOf("p4", "t4", "c"), paneOf("p2", "t2", "a"), paneOf("p1", "t1", "b"), paneOf("p3", "t3", "a"),
    { pane: "pm", terminal: null, mod: "board", tab: "b", title: "board", name: null }, paneOf("px", "tx", "gone"),
  ];
  const list = toTerminals(panes, spaces);
  assert.deepEqual(list.map((t) => t.key), ["t1", "t2", "t3", "t4"]);
  assert.deepEqual(list[0], { key: "t1", pane: "p1", tab: "b", space: "sp1", name: "zsh", agent: false });
  assert.deepEqual(toTerminals(undefined, spaces), []);
});

test("toTerminals: named by the pane's name, else a named tab's (with the program when the tab holds more than one terminal), else the program's, else terminal; never the title, never the app", () => {
  const spaces = [{ id: "sp1", name: "atlas", tabs: [tabOf("a", 1, "split"), tabOf("b", 2), tabOf("c", 3, "server"), tabOf("d", 4)] }];
  const names = toTerminals([
    paneOf("p1", "t1", "a", { name: "  repl " }),
    paneOf("p2", "t2", "a"),
    paneOf("p3", "t3", "a", { program: { key: "program", name: "sleep" } }),
    paneOf("p4", "t4", "b", { program: null, name: "   " }),
    paneOf("p5", "t5", "c", { app: "pi", program: { key: "shell", name: "zsh" } }),
    paneOf("p6", "t6", "d", { app: "pi", program: { key: "shell", name: "zsh", agent: false } }),
    paneOf("p7", "t7", "d", { app: "pi", program: { key: "pi", name: "Pi", agent: true } }),
  ], spaces).map((t) => t.name);
  assert.deepEqual(names, ["repl", "split zsh 2", "split sleep 3", "terminal", "server", "zsh", "terminal"]);
});

test("toTerminals: in a named tab of several terminals, a plain row is the tab and its program, and each pane after the first its place among all of them, whatever they run", () => {
  const spaces = [{ id: "sp1", name: "atlas", tabs: [tabOf("a", 1, "split"), tabOf("b", 2), tabOf("c", 3)] }];
  const list = toTerminals([
    paneOf("p1", "t1", "a"), paneOf("p2", "t2", "a", { program: { key: "program", name: "sleep" } }), paneOf("p3", "t3", "a"),
    paneOf("p4", "t4", "b"), paneOf("p5", "t5", "c"),
  ], spaces);
  assert.deepEqual(list.map((t) => t.name), ["split zsh", "split sleep 2", "split zsh 3", "zsh", "zsh"], "unnamed tabs left alone");
  // One pane alone in a named tab reads the tab's name, whatever it runs.
  assert.deepEqual(toTerminals([paneOf("p9", "t9", "a")], spaces).map((t) => t.name), ["split"]);
});

test("toTerminals: a pane starting or ending an agent that reports itself (program.agent) moves no number", () => {
  const spaces = [{ id: "sp1", name: "atlas", tabs: [tabOf("a", 1, "split")] }];
  const [p1, p2, p3] = ["p1", "p2", "p3"].map((p, i) => paneOf(p, `t${i + 1}`, "a"));
  const agent = (p) => ({ ...p, status: "working", app: "claude", program: { key: "claude", name: "claude", agent: true } });
  const names = (...panes) => toTerminals(panes, spaces).filter((t) => !t.agent).map((t) => t.name);
  assert.deepEqual(names(p1, p2, p3), ["split zsh", "split zsh 2", "split zsh 3"]);
  assert.deepEqual(names(agent(p1), p2, p3), ["split zsh 2", "split zsh 3"], "the first runs an agent");
  assert.deepEqual(names(p1, agent(p2), p3), ["split zsh", "split zsh 3"], "the second runs an agent");
  assert.deepEqual(names(p1, p2, p3), ["split zsh", "split zsh 2", "split zsh 3"], "and back");
});

test("toTerminals: an agent pane whose program reads otherwise, or a program changing, moves no number either", () => {
  const spaces = [{ id: "sp1", name: "atlas", tabs: [tabOf("a", 1, "split")] }];
  const [p1, p2] = ["p1", "p2"].map((p, i) => paneOf(p, `t${i + 1}`, "a"));
  const names = (...panes) => toTerminals(panes, spaces).map((t) => [t.name, t.agent]);
  assert.deepEqual(names({ ...p1, status: "working", program: { key: "node", name: "node" } }, p2), [["split node", true], ["split zsh 2", false]]);
  assert.deepEqual(names({ ...p1, program: { key: "program", name: "sleep" } }, p2), [["split sleep", false], ["split zsh 2", false]]);
  assert.deepEqual(names(p1, { ...p2, program: { key: "nvim", name: "nvim" } }), [["split zsh", false], ["split nvim 2", false]]);
});

test("toTerminals: a pane opening or closing before another moves its number; one left alone reads the tab", () => {
  const spaces = [{ id: "sp1", name: "atlas", tabs: [tabOf("a", 1, "split")] }];
  const [p1, p2, p3] = ["p1", "p2", "p3"].map((p, i) => paneOf(p, `t${i + 1}`, "a"));
  assert.deepEqual(toTerminals([p1, p2, p3], spaces).map((t) => t.name), ["split zsh", "split zsh 2", "split zsh 3"]);
  assert.deepEqual(toTerminals([p2, p3], spaces).map((t) => t.name), ["split zsh", "split zsh 2"], "p1 closed");
  assert.deepEqual(toTerminals([p1, p3], spaces).map((t) => t.name), ["split zsh", "split zsh 2"], "p2 closed");
  assert.deepEqual(toTerminals([p3], spaces).map((t) => t.name), ["split"], "alone in its tab");
});

