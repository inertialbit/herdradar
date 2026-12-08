// The timeline as a list to navigate by: every space a heading row in Herdr's order, a click on
// it goes there, its chevron folds it, the keys walk the rows, and a folded space draws one track.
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
  host.terminals = [
    { address: "t1", state: "live", parent: null, status: "blocked" },
    { address: "t9", state: "live", parent: "t3", status: "error", program: { name: "Helper" } },
  ];
  // Herdr's focus on deploy.
  host.focused = { ...host.focused, space: "s2", tab: "tab-t3", pane: "p-t3", terminal: "t3", agent: "t3" };
  host.agents[2].focused = true;
}

const ids = (tree, prefix) => kit.all(tree).map((n) => kit.idOf(n) ?? "").filter((id) => id.startsWith(prefix));
const calls = (n, name) => kit.nodeOf(n).calls.filter(([k]) => k === name).map(([, a]) => a[0]);
const has = (n, name, value) => calls(n, name).includes(value);
// The node whose own children include the text.
const holder = (tree, text) => kit.all(tree).find((n) => n.kids.includes(text)) ?? null;
const icons = (n) => kit.all(n).filter((x) => x.kind === "svg").map((x) => x.path);

test("every Herdr space is a 30 px heading row in Herdr's order with its number; a space with no agents is bare", async () => {
  fixture();
  const tree = (await mount({ view: "timeline" })).render();
  assert.deepEqual(ids(tree, "group:"), ["group:s1", "group:s2", "group:s3"]);
  for (const id of ["group:s1", "group:s2", "group:s3"]) assert.ok(has(kit.byId(tree, id), "h", 30), `${id} is 30 px high`);
  assert.deepEqual(kit.texts(kit.byId(tree, "group:s1")).slice(0, 3), ["▾", "W", "web"]);
  assert.deepEqual(kit.texts(kit.byId(tree, "group:s2")).slice(0, 3), ["▾", "A", "api"]);
  assert.deepEqual(kit.texts(kit.byId(tree, "group:s3")), ["E", "empty"], "no chevron, no marks");
  assert.equal(kit.byId(tree, "fold:s3"), null);
  const name = holder(kit.byId(tree, "group:s1"), "web");
  assert.ok(has(name, "text_size", 13) && has(name, "font_weight", 600), "13 px semibold");
  assert.ok(has(holder(kit.byId(tree, "group:s3"), "empty"), "text_color", SENTINELS.muted), "an empty space's name is muted");
  // The mark: the space's letter in white on a 16 px rounded square in its space's colour, never a
  // status colour; each space its own colour.
  const chip = kit.byId(tree, "mark:s1");
  assert.ok(has(chip, "w", 16) && has(chip, "h", 16) && has(chip, "text_color", "#ffffff") && has(chip, "font_weight", 700));
  for (const s of ["blocked", "done", "working", "idle"]) assert.ok(!has(chip, "text_color", SENTINELS[s]) && !has(chip, "bg", SENTINELS[s]));
  const fills = ["mark:s1", "mark:s2", "mark:s3"].map((id) => kit.byId(tree, id).calls.find(([k]) => k === "bg")[1][0]);
  assert.equal(new Set(fills).size, 3);
  assert.ok(fills.every((f) => /^#[0-9a-f]{6}$/i.test(f)));
});

test("agents keep their tab order inside their space whatever their status", async () => {
  fixture();
  const { render, cx } = await mount({ view: "timeline" });
  assert.deepEqual(ids(render(), "row:"), ["row:t1", "row:t2", "row:t3", "row:t9", "row:t4"]);
  host.agents[0] = agent("t1", "s1", "login", "idle");
  host.agents[3] = agent("t4", "s2", "docs", "blocked");
  await cx.tick();
  assert.deepEqual(ids(render(), "row:"), ["row:t1", "row:t2", "row:t3", "row:t9", "row:t4"]);
});

test("a space row carries a blocked and a done mark with counts, each only when not zero, in its status colour", async () => {
  fixture();
  const tree = (await mount({ view: "timeline" })).render();
  const s1 = kit.byId(tree, "group:s1"), s2 = kit.byId(tree, "group:s2"), s3 = kit.byId(tree, "group:s3");
  assert.deepEqual(icons(s1), [icon("agent-blocked"), icon("agent-done")]);
  assert.deepEqual(icons(s2), [icon("agent-blocked")], "the blocked sub-agent counts; nobody done");
  assert.deepEqual(icons(s3), []);
  const marks = kit.all(s1).filter((n) => n.kids.includes("1") && (has(n, "text_color", SENTINELS.blocked) || has(n, "text_color", SENTINELS.done)));
  assert.equal(marks.length, 2, "two counts of one, one in each colour");
  assert.equal(kit.handlerOf(s1, "tooltip"), "go to web · 1 blocked · 1 done");
  assert.equal(kit.handlerOf(s3, "tooltip"), "go to empty");
});

test("the space the person is in is marked with the selected background; the focused agent with an accent edge", async () => {
  fixture();
  host.spaces[1].active = true;
  const tree = (await mount({ view: "timeline" })).render();
  assert.ok(has(kit.byId(tree, "group:s2"), "bg", SENTINELS.selected));
  assert.ok(!has(kit.byId(tree, "group:s1"), "bg", SENTINELS.selected));
  const edge = (row) => kit.all(row).some((n) => has(n, "w", 2) && has(n, "bg", SENTINELS.accent) && has(n, "absolute", undefined));
  assert.ok(edge(kit.byId(tree, "row:t3")), "deploy, where Herdr's focus is, has the edge");
  assert.ok(!edge(kit.byId(tree, "row:t1")) && !edge(kit.byId(tree, "row:t4")));
});

test("an agent row is 24 px: a status glyph for blocked and done, a 13 px name, bold while waiting, and the wait at the right in the status colour", async () => {
  fixture();
  const tree = (await mount({ view: "timeline" })).render();
  const row = (k) => kit.byId(tree, `row:${k}`);
  for (const k of ["t1", "t2", "t3", "t4"]) assert.ok(has(row(k), "h", 24), `${k} is 24 px high`);
  assert.deepEqual(icons(row("t1")), [icon("agent-blocked")]);
  assert.deepEqual(icons(row("t2")), [icon("agent-done")]);
  assert.deepEqual(icons(row("t3")), [], "working: no glyph");
  assert.deepEqual(icons(row("t4")), []);
  const login = holder(row("t1"), "login");
  assert.ok(has(login, "text_size", 13) && has(login, "font_weight", 600));
  const deploy = holder(row("t3"), "deploy");
  assert.ok(has(deploy, "text_size", 13) && !has(deploy, "font_weight", 600));
  const wait = holder(row("t1"), "6m");
  assert.ok(wait && has(wait, "text_color", SENTINELS.blocked), "the wait, in the blocked colour");
  assert.ok(has(holder(row("t2"), "14m"), "text_color", SENTINELS.done));
  assert.equal(kit.texts(row("t3")).filter((s) => /\dm$/.test(s)).length, 0, "no wait while working");
  for (const k of ["t1", "t2"]) {
    for (const s of ["blocked", "done"]) assert.ok(!has(row(k), "bg", SENTINELS[s]), "no row fill for status");
  }
});

test("a click on a space row goes to that space, the same every time; its chevron alone folds or opens it without going", async () => {
  fixture();
  const { view, render } = await mount({ view: "timeline" });
  const go = () => host.actions.filter(([k, name]) => k === "run" && name === "space.select");
  kit.handlerOf(kit.byId(render(), "group:s2"), "on_click")({}, kit.fakeCx());
  assert.deepEqual(go(), [["run", "space.select", { id: "s2" }]]);
  assert.equal(host.storage.get(GROUPS_KEY), undefined, "nothing folds");
  view.last = {};
  kit.handlerOf(kit.byId(render(), "group:s2"), "on_click")({}, kit.fakeCx());
  assert.equal(go().length, 2, "again: the same");
  kit.handlerOf(kit.byId(render(), "group:s3"), "on_click")({}, kit.fakeCx());
  assert.deepEqual(go().at(-1), ["run", "space.select", { id: "s3" }], "an empty space too");
  const chevron = kit.byId(render(), "fold:s1");
  assert.equal(kit.handlerOf(chevron, "tooltip"), "fold web");
  const down = kit.fakeCx();
  kit.handlerOf(chevron, "on_mouse_down")({}, down);
  assert.equal(down.stopped, 1);
  const click = kit.fakeCx();
  kit.handlerOf(chevron, "on_click")({}, click);
  assert.equal(click.stopped, 1, "the row's click does not follow");
  assert.equal(host.storage.get(GROUPS_KEY), '["s1"]');
  assert.equal(go().length, 3, "the chevron goes nowhere");
  const tree = render();
  assert.deepEqual(ids(tree, "row:"), ["row:t3", "row:t9", "row:t4"]);
  assert.deepEqual(kit.texts(kit.byId(tree, "group:s1")).slice(0, 3), ["▸", "W", "web"]);
  assert.equal(kit.handlerOf(kit.byId(tree, "fold:s1"), "tooltip"), "unfold web");
});

test("keys: Up and Down walk the rows shown, Right opens a space, Left folds it, Enter goes", async () => {
  fixture();
  const { view, render } = await mount({ view: "timeline" });
  const focusedTo = [];
  for (const [k, h] of view.focus) h.focus = () => focusedTo.push(`row:${k}`);
  for (const [k, h] of view.groupFocus) h.focus = () => focusedTo.push(`group:${k}`);
  const key = (id, name) => {
    const cx = kit.fakeCx();
    kit.handlerOf(kit.byId(render(), id), "on_key_down")({ key: name }, cx);
    return cx;
  };
  key("group:s1", "down");
  key("row:t2", "down");
  key("row:t4", "down");
  key("group:s2", "up");
  key("group:s1", "up");
  assert.deepEqual(focusedTo, ["row:t1", "group:s2", "group:s3", "row:t2"], "the first row has nothing above it");
  const cx = key("group:s1", "left");
  assert.equal(cx.stopped, 1);
  assert.equal(host.storage.get(GROUPS_KEY), '["s1"]');
  assert.deepEqual(ids(render(), "row:"), ["row:t3", "row:t9", "row:t4"]);
  key("group:s1", "down");
  assert.equal(focusedTo.at(-1), "group:s2", "a folded space's rows are not walked");
  view.last = {};
  key("group:s1", "left");
  assert.equal(host.storage.get(GROUPS_KEY), '["s1"]', "Left on a folded space leaves it folded");
  key("group:s1", "right");
  assert.equal(host.storage.get(GROUPS_KEY), undefined);
  key("group:s1", "enter");
  assert.deepEqual(host.actions.at(-1), ["run", "space.select", { id: "s1" }]);
  key("row:t3", "left");
  assert.equal(focusedTo.at(-1), "group:s2", "Left on an agent row goes up to its space");
});

test("a folded space draws one track in place of its agents' rows, its marks kept, and a press on it can start a drag", async () => {
  fixture();
  const { view, render } = await mount({ view: "timeline", window: "1h" });
  kit.handlerOf(kit.byId(render(), "fold:s1"), "on_click")({}, kit.fakeCx());
  const tree = render();
  assert.equal(kit.byId(tree, "row:t1"), null);
  const heading = kit.byId(tree, "group:s1");
  assert.deepEqual(icons(heading), [icon("agent-blocked"), icon("agent-done")], "the marks stay");
  const model = modelOf({ render, view });
  const g = model.groups.find((x) => x.space === "s1");
  assert.equal(g.track.key, "space:s1");
  assert.ok(g.track.bars.length >= 1);
  // A press on the row starts a drag from the pointer's column, and a drag spends the click.
  view.pointAt(20, kit.fakeCx());
  kit.handlerOf(heading, "on_mouse_down")({ position: { x: 1, y: 1 } }, kit.fakeCx());
  assert.ok(view.drag && view.drag.row, "a drag from the space row");
  view.dragTo(80, true, () => ({ from: 1, to: 2 * MIN }), kit.fakeCx());
  kit.handlerOf(heading, "on_click")({}, kit.fakeCx());
  assert.equal(host.actions.filter(([, n]) => n === "space.select").length, 0, "a drag does not go to the space");
});

test("busy week: a folded space draws fewer elements than its open rows, inside the drawing limit and the slices", async () => {
  await withClock(START(), async (clock) => {
    const copy = await busyCopy("24h", clock);
    const open = copy.render();
    const openModel = modelOf(copy);
    const openCount = kit.all(open).length;
    const ids = openModel.groups.filter((g) => g.rows.length && !g.closedOnly).map((g) => g.space);
    assert.ok(ids.length >= 3);
    meter.most = 0;
    for (const id of ids) {
      copy.view.last = {};
      kit.handlerOf(kit.byId(copy.render(), `fold:${id}`), "on_click")({}, copy.cx);
    }
    await copy.cx.tick();
    await built(copy);
    assert.ok(meter.most <= SLICE_MOST, `${meter.most} units in one stretch`);
    const shut = copy.render();
    const shutModel = modelOf(copy);
    assert.ok(shutModel.groups.filter((g) => g.track).length === ids.length, "a track for each folded space");
    assert.ok(drawUnits(shutModel) <= RECT_LIMIT);
    assert.ok(drawUnits(shutModel) < drawUnits(openModel), `${drawUnits(shutModel)} < ${drawUnits(openModel)} units`);
    assert.ok(kit.all(shut).length < openCount, `${kit.all(shut).length} < ${openCount} elements`);
  });
});

test("a folded space's name keeps its room: the name column holds every folded heading, whatever the agents' names", async () => {
  fixture();
  host.agents = host.agents.map((a) => ({ ...a, tab: "x" }));
  const { render } = await mount({ view: "timeline" });
  for (const id of ["s1", "s2"]) kit.handlerOf(kit.byId(render(), `fold:${id}`), "on_click")({}, kit.fakeCx());
  const tree = render();
  assert.deepEqual(ids(tree, "row:"), []);
  const { textPx } = await import("../mods/herdradar/labels.js");
  for (const [id, name] of [["s1", "web"], ["s2", "api"]]) {
    const heading = kit.byId(tree, `group:${id}`);
    // The heading's first box: chevron, chip and name, as wide as the lead lane and the name column.
    const head = kit.all(heading).find((n) => n !== kit.nodeOf(heading) && kit.all(n).some((x) => kit.idOf(x) === `fold:${id}`));
    const w = calls(head, "w")[0];
    assert.ok(w >= 20 + 16 + 6 + textPx(name, 13), `${name}: ${w} px holds the chevron, the chip and the name`);
  }
});

test("a right press on a space row does not go to the space", async () => {
  fixture();
  const { render } = await mount({ view: "timeline" });
  const row = kit.byId(render(), "group:s2");
  const right = row.calls.find(([k, a]) => k === "on_mouse_down" && a[0] === "right")?.[1][1];
  assert.ok(right, "a space row hears the right press");
  const cx = kit.fakeCx();
  right({ button: "right", click_count: 1, position: { x: 10, y: 10 } }, cx);
  assert.equal(cx.stopped, 1);
  // Should the release also arrive as a click, it goes nowhere.
  kit.handlerOf(kit.byId(render(), "group:s2"), "on_click")({ click_count: 1 }, kit.fakeCx());
  assert.deepEqual(host.actions.filter(([, n]) => n === "space.select"), []);
  assert.equal(host.overlays.length, 0);
});

test("arrow keys with a modifier held are left to others", async () => {
  fixture();
  const { view, render } = await mount({ view: "timeline" });
  const focusedTo = [];
  for (const [k, h] of view.focus) h.focus = () => focusedTo.push(`row:${k}`);
  for (const [k, h] of view.groupFocus) h.focus = () => focusedTo.push(`group:${k}`);
  const none = { shift: false, control: false, alt: false, platform: false, function: false };
  for (const mod of ["shift", "control", "alt", "platform"]) {
    for (const [id, key] of [["group:s1", "down"], ["row:t2", "up"], ["group:s1", "left"], ["row:t3", "left"]]) {
      const cx = kit.fakeCx();
      kit.handlerOf(kit.byId(render(), id), "on_key_down")({ key, keystroke: `${mod}-${key}`, modifiers: { ...none, [mod]: true } }, cx);
      assert.equal(cx.stopped ?? 0, 0, `${mod}-${key} on ${id}`);
    }
  }
  assert.deepEqual(focusedTo, []);
  assert.equal(host.storage.get(GROUPS_KEY), undefined, "nothing folds");
  const cx = kit.fakeCx();
  kit.handlerOf(kit.byId(render(), "group:s1"), "on_key_down")({ key: "down", keystroke: "down", modifiers: none }, cx);
  assert.deepEqual(focusedTo, ["row:t1"], "without one the key moves");
});

test("folding with the chevron while one of the space's agents has the keyboard moves it to the space row", async () => {
  fixture();
  const { view, render } = await mount({ view: "timeline" });
  const focusedTo = [];
  for (const [k, h] of view.groupFocus) h.focus = () => focusedTo.push(`group:${k}`);
  view.focus.get("t9").is_focused = () => true;
  kit.handlerOf(kit.byId(render(), "fold:s1"), "on_click")({}, kit.fakeCx());
  assert.deepEqual(focusedTo, [], "another space's agent keeps it");
  view.last = {};
  kit.handlerOf(kit.byId(render(), "fold:s2"), "on_click")({}, kit.fakeCx());
  assert.deepEqual(focusedTo, ["group:s2"]);
  // Opening moves nothing.
  view.last = {};
  kit.handlerOf(kit.byId(render(), "fold:s2"), "on_click")({}, kit.fakeCx());
  assert.deepEqual(focusedTo, ["group:s2"]);
});

test("a new, renamed or closed space shows at the next render, without waiting for a sample", async () => {
  fixture();
  const { render } = await mount({ view: "timeline" });
  assert.deepEqual(ids(render(), "group:"), ["group:s1", "group:s2", "group:s3"]);
  host.spaces = [{ id: "s4", name: "extra", tabs: [] }, { id: "s1", name: "webapp", tabs: [] }, { id: "s2", name: "api", tabs: [] }];
  const tree = render();
  assert.deepEqual(ids(tree, "group:"), ["group:s4", "group:s1", "group:s2"]);
  assert.deepEqual(kit.texts(kit.byId(tree, "group:s4")), ["E", "extra"]);
  assert.deepEqual(kit.texts(kit.byId(tree, "group:s1")).slice(0, 3), ["▾", "W", "webapp"]);
  assert.deepEqual(ids(tree, "row:"), ["row:t1", "row:t2", "row:t3", "row:t9", "row:t4"], "the rows stay");
});

test("Up, Down and Left scroll the row they move the keyboard to into view", async () => {
  fixture();
  const { view, render } = await mount({ view: "timeline" });
  for (const h of [...view.focus.values(), ...view.groupFocus.values()]) h.focus = () => {};
  const tree = render();
  const rows = kit.byId(tree, "timeline-rows");
  assert.ok(calls(rows, "track_scroll").length === 1, "the rows' scroll area has a handle");
  const scroll = calls(rows, "track_scroll")[0];
  // The scroll area's own children, in order: the index scroll_to_item takes.
  const order = kit.nodeOf(rows).kids.map((k) => kit.idOf(kit.nodeOf(k)));
  const key = (id, name) => kit.handlerOf(kit.byId(render(), id), "on_key_down")({ key: name }, kit.fakeCx());
  key("group:s1", "down");
  key("row:t4", "down");
  key("row:t3", "left");
  key("row:t1", "up");
  assert.deepEqual(scroll.asked.map((i) => order[i]), ["row:t1", "group:s3", "group:s2", "group:s1"]);
});

test("the tracks and the axis keep their place and width when spaces fold, at 320 and 360 px", async () => {
  for (const width of [320, 360]) {
    fixture();
    // A long space name and short agent names: the heading is the widest name.
    host.spaces = [{ id: "s1", name: "web", tabs: [] }, { id: "s2", name: "apigateway", tabs: [] }, { id: "s3", name: "empty", tabs: [] }];
    host.agents = host.agents.map((a) => ({ ...a, tab: a.tab.slice(0, 2) }));
    const { view, render, cx } = await mount({ view: "timeline" });
    kit.handlerOf(kit.byId(render(), "herdradar"), "on_size_change")({ width, height: 700 }, cx);
    const place = () => {
      const tree = render();
      const axis = kit.byId(tree, "timeline-axis");
      return [calls(axis, "ml")[0], calls(axis, "w")[0]];
    };
    const open = place();
    for (const id of ["s1", "s2"]) {
      view.last = {};
      kit.handlerOf(kit.byId(render(), `fold:${id}`), "on_click")({}, kit.fakeCx());
      await cx.tick();
      assert.deepEqual(place(), open, `${width} px, ${id} folded`);
    }
    // A folded space's track lies under the open rows' tracks: same left and width.
    view.last = {};
    kit.handlerOf(kit.byId(render(), "fold:s2"), "on_click")({}, kit.fakeCx());
    await cx.tick();
    const tree = render();
    const trackOf = (id) => kit.all(kit.byId(tree, id)).find((n) => calls(n, "w")[0] === open[1] && n.calls.some(([k]) => k === "relative"));
    assert.ok(trackOf("group:s1") && trackOf("row:t3"), `${width} px: the folded track and an open row's track are both ${open[1]} px`);
  }
});
