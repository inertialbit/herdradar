// The details card, the "open large" button, the large layout and the palette entry, against fake Herdr and fake gpui-kit modules.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { SENTINELS, fromTheme, agent, mount } from "./harness/view.js";
import { host, sendCommand } from "./harness/herdr.js";
import * as kit from "./harness/gpui-kit.js";

function fixture() {
  host.reset();
  host.theme = { ...SENTINELS };
  host.spaces = [{ id: "s1", name: "web", tabs: [] }, { id: "s2", name: "api", tabs: [] }];
  host.agents = [agent("t1", "s1", "login", "blocked"), agent("t3", "s2", "deploy", "working")];
  host.terminals = [];
}

const historyDir = () => `${host.io.root}/mods/herdradar/.history`;
const cardProps = (key) => ({ view: "card", agent: key, overlay: "ov-1" });
const textOf = (tree) => kit.texts(tree).join(" | ");

function writeHistory(lines) {
  fs.mkdirSync(historyDir(), { recursive: true });
  for (const l of lines) {
    const day = new Date(l.ts).toISOString().slice(0, 10);
    fs.appendFileSync(`${historyDir()}/${day}.jsonl`, JSON.stringify({ v: 1, t: "st", space: "web", tab: "login", app: "claude", sub: false, ...l }) + "\n");
  }
}

const hhmm = (ts) => {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

test("the card shows space / tab, status, program and an unknown wait, never the title", async () => {
  fixture();
  const { render } = await mount(cardProps("t1"));
  const tree = render();
  assert.ok(kit.byId(tree, "card"), "card element");
  const text = textOf(tree);
  assert.match(text, /web \/ login/);
  assert.match(text, /blocked/);
  assert.match(text, /claude/);
  assert.match(text, /wait unknown \(began before herdradar was watching\)/);
  assert.match(text, /Go to agent/);
  assert.ok(!text.includes("SECRET"));
  const svgs = kit.all(tree).filter((n) => n.kind === "svg").map((n) => n.path);
  assert.ok(svgs.includes("mods/herdradar/icons/agent-blocked.svg"), "status icon");
  assert.ok(svgs.includes("mods/herdradar/icons/focus.svg"), "Go to agent icon");
  assert.ok(svgs.includes("mods/herdradar/icons/close.svg"), "close icon");
});

test("the card shows the wait and the last three changes", async () => {
  fixture();
  const now = Date.now();
  const ts = [now - 50 * 60000, now - 40 * 60000, now - 30 * 60000, now - 12 * 60000 - 5000];
  writeHistory([
    { ts: ts[0], k: "t1", from: null, to: "idle" },
    { ts: ts[1], k: "t1", from: "idle", to: "working" },
    { ts: ts[2], k: "t1", from: "working", to: "done" },
    { ts: ts[3], k: "t1", from: "done", to: "blocked" },
  ]);
  const { render } = await mount(cardProps("t1"));
  const text = textOf(render());
  assert.match(text, /waiting 12m/);
  assert.ok(text.includes(`${hhmm(ts[1])} idle → working`), text);
  assert.ok(text.includes(`${hhmm(ts[2])} working → done`), text);
  assert.ok(text.includes(`${hhmm(ts[3])} done → blocked`), text);
  assert.ok(!text.includes("start → idle"), "only the last three");
});

test("a change from nothing reads start, a change to nothing reads gone", async () => {
  fixture();
  const now = Date.now();
  writeHistory([
    { ts: now - 9 * 60000, k: "t1", from: null, to: "working" },
    { ts: now - 8 * 60000, k: "t1", from: "working", to: null },
    { ts: now - 20000, k: "t1", from: null, to: "blocked" },
  ]);
  const { render } = await mount(cardProps("t1"));
  const text = textOf(render());
  assert.match(text, /start → working/);
  assert.match(text, /working → gone/);
  assert.match(text, /start → blocked/);
});

test("Go to agent runs agent.focus for that terminal, then closes the card", async () => {
  fixture();
  const { render } = await mount(cardProps("t1"));
  const go = kit.byId(render(), "card:go");
  assert.ok(go, "Go to agent button");
  kit.handlerOf(go, "on_click")({}, kit.fakeCx());
  assert.deepEqual(host.actions, [["run", "agent.focus", { terminal: "t1" }], ["closeOverlay", "ov-1"]]);
});

test("Go to agent is reachable by keyboard with a handle made in init", async () => {
  fixture();
  const { render, cx } = await mount(cardProps("t1"));
  const handles = cx.handles;
  const go = kit.byId(render(), "card:go");
  assert.ok(go.calls.some(([k]) => k === "track_focus"));
  assert.ok(go.calls.some(([k]) => k === "tab_index"));
  assert.equal(cx.handles, handles);
  kit.handlerOf(go, "on_key_down")({ key: "enter", keystroke: "enter" }, kit.fakeCx());
  assert.deepEqual(host.actions.map((a) => a[1]), ["agent.focus", "ov-1"]);
});

test("the close button closes the card and focuses nothing", async () => {
  fixture();
  const { render } = await mount(cardProps("t1"));
  const close = kit.byId(render(), "card:close");
  assert.equal(kit.handlerOf(close, "tooltip"), "Close");
  const press = kit.fakeCx();
  kit.handlerOf(close, "on_mouse_down")({}, press);
  assert.equal(press.stopped, 1, "the close button stops its press");
  kit.handlerOf(close, "on_click")({}, kit.fakeCx());
  assert.deepEqual(host.actions, [["closeOverlay", "ov-1"]]);
});

test("a card for an agent that is gone says so and offers only closing", async () => {
  fixture();
  const { render } = await mount(cardProps("t7"));
  const tree = render();
  assert.match(textOf(tree), /gone/);
  assert.equal(kit.byId(tree, "card:go"), null);
  assert.ok(kit.byId(tree, "card:close"));
});

test("the card follows the live status as it refreshes", async () => {
  fixture();
  const { render, cx } = await mount(cardProps("t3"));
  assert.match(textOf(render()), /working/);
  assert.equal(cx.timers.filter((t) => t.every).every((t) => t.ms >= 5000), true);
  host.agents[1] = agent("t3", "s2", "deploy", "done");
  await cx.tick();
  assert.match(textOf(render()), /done/);
  assert.match(textOf(render()), /waiting <1m/);
});

test("a card copy never claims, writes or prunes history", async () => {
  fixture();
  const old = "2020-01-01.jsonl";
  fs.mkdirSync(historyDir(), { recursive: true });
  fs.writeFileSync(`${historyDir()}/${old}`, "");
  const { cx } = await mount(cardProps("t1"));
  await cx.tick();
  await cx.tick();
  assert.deepEqual(fs.readdirSync(historyDir()), [old]);
});

test("every colour in the card comes from theme()", async () => {
  fixture();
  for (const key of ["t1", "t3", "t7"]) {
    const tree = (await mount(cardProps(key))).render();
    const colours = [];
    kit.walk(tree, (n) => {
      for (const [name, args] of n.calls) {
        if (["bg", "text_color", "border_color"].includes(name)) colours.push(args[0]);
        if (name === "hover") kit.walk(args[0](kit.div()), (m) => m.calls.forEach(([k, a]) => k === "bg" && colours.push(a[0])));
      }
    });
    assert.ok(colours.length > 3, key);
    for (const c of colours) assert.ok(fromTheme(c), `${key}: colour ${c} is not from theme()`);
  }
});

test("Open in a tab runs tab.new with the mod and the copy's own props", async () => {
  fixture();
  const { render } = await mount({ view: "timeline", window: "24h" });
  const button = kit.byId(render(), "expand:tab");
  assert.equal(kit.handlerOf(button, "tooltip"), "Open in a tab");
  kit.handlerOf(button, "on_click")({}, kit.fakeCx());
  const [kind, name, args] = host.actions.at(-1);
  assert.equal(kind, "run");
  assert.equal(name, "tab.new");
  assert.equal(args.mod, "herdradar");
  assert.equal(args.props.view, "both");
  assert.equal(args.props.large, true);
  assert.equal(args.props.window, "24h");
});

test("a large copy draws no expand buttons and lays radar and timeline side by side", async () => {
  fixture();
  const { render } = await mount({ view: "both", large: true });
  const tree = render();
  assert.equal(kit.byId(tree, "expand:tab"), null);
  const row = kit.byId(tree, "large");
  assert.ok(row, "side-by-side row");
  assert.ok(row.calls.some(([k]) => k === "flex_row"));
  assert.deepEqual(row.kids.map((k) => kit.idOf(kit.nodeOf(k))), ["radar", "timeline"]);
});

test("large comes only from props: an overlay id alone does not make a copy large", async () => {
  fixture();
  const tree = (await mount({ overlay: "ov-9" })).render();
  assert.ok(kit.byId(tree, "expand:tab"));
  assert.equal(kit.byId(tree, "large"), null);
});

test("the expand button is keyboard reachable and a press on it never drags", async () => {
  fixture();
  const { render, cx } = await mount({ view: "both" });
  const handles = cx.handles;
  const tree = render();
  assert.equal(cx.handles, handles);
  for (const id of ["expand:tab"]) {
    const b = kit.byId(tree, id);
    assert.ok(b.calls.some(([k]) => k === "track_focus"), `${id} tracks a handle`);
    assert.ok(b.calls.some(([k]) => k === "tab_index"), `${id} is a tab stop`);
    const press = kit.fakeCx();
    kit.handlerOf(b, "on_mouse_down")({}, press);
    assert.equal(press.stopped, 1, `${id} stops its press`);
  }
  kit.handlerOf(kit.byId(tree, "expand:tab"), "on_key_down")({ key: "enter", keystroke: "enter" }, kit.fakeCx());
  assert.equal(host.actions.at(-1)[1], "tab.new");
  assert.equal(kit.byId(tree, "expand:window"), null, "no window button");
});

test("a large copy in a tab has no close button and no Esc", async () => {
  fixture();
  const { render, cx } = await mount({ view: "both", large: true });
  const tree = render();
  assert.equal(kit.byId(tree, "large:close"), null);
  assert.ok(!kit.byId(tree, "herdradar").calls.some(([k]) => k === "on_key_down"));
  assert.equal(cx.focused, 0);
});

test("without an overlay id the card's close button calls nothing", async () => {
  fixture();
  const { render } = await mount({ view: "card", agent: "t1" });
  kit.handlerOf(kit.byId(render(), "card:close"), "on_click")({}, kit.fakeCx());
  assert.deepEqual(host.actions, []);
});

test("no command opens a floating window: a column hearing \"window\" opens nothing", async () => {
  fixture();
  await mount({ view: "timeline", showIdle: true });
  await sendCommand("window");
  assert.deepEqual(host.overlays, []);
  assert.deepEqual(host.actions, []);
});

test("the tab command opens one tab even with two column copies shown", async () => {
  fixture();
  await mount({ view: "radar", window: "1h" });
  await mount({ view: "timeline", window: "1h" });
  await sendCommand("tab");
  const tabs = host.actions.filter(([kind, name]) => kind === "run" && name === "tab.new");
  assert.equal(tabs.length, 1);
  assert.equal(tabs[0][2].props.large, true);
  assert.equal(tabs[0][2].props.window, "1h");
});

test("a command that fails leaves the copy hearing the next", async () => {
  fixture();
  await mount({ view: "timeline" });
  const actions = host.actions;
  host.actions = { push() { throw new Error("tab.new failed"); } };
  await sendCommand("tab");
  host.actions = actions;
  host.shared = {};
  await sendCommand("tab");
  assert.equal(host.actions.filter(([kind, name]) => kind === "run" && name === "tab.new").length, 1);
});

test("large and card copies do not answer the commands", async () => {
  fixture();
  await mount({ view: "both", large: true });
  await mount(cardProps("t1"));
  await sendCommand("tab");
  assert.equal(host.overlays.length, 0);
  assert.deepEqual(host.actions, []);
});

test("mod.json keeps place and title and has one palette entry, for the tab", () => {
  const mod = JSON.parse(fs.readFileSync(new URL("../mods/herdradar/mod.json", import.meta.url), "utf8"));
  assert.equal(mod.place, "none");
  assert.equal(mod.title, "herdradar");
  assert.equal(mod.overlay, undefined);
  assert.deepEqual(mod.palette.map((e) => [e.title, e.command, e.args]), [
    ["herdradar: open in a tab", "herdradar.tab", undefined],
  ]);
});

test("no window anywhere: no palette entry, no key and no window overlay", async () => {
  for (const file of ["../mods/herdradar/mod.json", "../keys.json"]) {
    assert.doesNotMatch(fs.readFileSync(new URL(file, import.meta.url), "utf8"), /window/, file);
  }
  fixture();
  const { render } = await mount({ view: "timeline" });
  kit.handlerOf(kit.byId(render(), "expand:tab"), "on_click")({}, kit.fakeCx());
  for (const command of ["window", "tab"]) await sendCommand(command);
  assert.equal(host.overlays.filter((o) => o.kind === "window").length, 0);
});

test("one tab button per column: only a copy showing the timeline draws it; a radar-only copy gives the radar that room", async () => {
  fixture();
  const count = (tree) => kit.all(tree).filter((n) => (kit.idOf(n) ?? "").startsWith("expand")).length;
  for (const view of ["both", "timeline"]) {
    const tree = (await mount({ view })).render();
    assert.equal(kit.all(tree).filter((n) => kit.idOf(n) === "expand:tab").length, 1, view);
  }
  const radar = (await mount({ view: "radar" })).render();
  assert.equal(count(radar), 0, "no row, no button");
  const side = (tree) => kit.byId(tree, "radar").calls.find(([k]) => k === "w")[1][0];
  // The default size is 360 x 720: the radar takes the whole width, the row no longer above it.
  assert.equal(side(radar), 360);
  const top = kit.byId(radar, "herdradar").kids.map(kit.nodeOf)[0];
  assert.equal(kit.idOf(top.kids.map(kit.nodeOf)[0]), "radar", "the radar is the copy's first thing");
});

test("a radar-only copy still opens the tab from the palette or the key", async () => {
  fixture();
  await mount({ view: "radar", window: "24h" });
  await sendCommand("tab");
  const tabs = host.actions.filter(([kind, name]) => kind === "run" && name === "tab.new");
  assert.equal(tabs.length, 1);
  assert.equal(tabs[0][2].props.window, "24h");
});

test("keys.json is one optional key, the one it always was, and it opens the tab", () => {
  const keys = JSON.parse(fs.readFileSync(new URL("../keys.json", import.meta.url), "utf8"));
  assert.deepEqual(keys, { global: { "ctrl-shift-h": "herdradar.tab" } });
});

test("for a provider's state the card shows its status, its wait and where it came from", async () => {
  fixture();
  const since = Date.now() - 12 * 60000 - 5000;
  const dir = `${host.io.root}/mods/herdradar/.inbox/tracker`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${dir}/provider.json`, JSON.stringify({ version: 1, name: "tracker", roles: ["attention"], priority: 50 }));
  const events = [
    { v: 1, id: "a1", ts: since, kind: "state", agent: "t3", to: "blocked" },
    { v: 1, id: "b1", ts: Date.now() - 60000, kind: "beat" },
  ];
  for (const e of events) fs.appendFileSync(`${dir}/${new Date(e.ts).toISOString().slice(0, 10)}.jsonl`, JSON.stringify(e) + "\n");
  const tree = (await mount(cardProps("t3"))).render();
  const text = textOf(tree);
  assert.match(text, /blocked/);
  assert.doesNotMatch(text, /working/);
  assert.match(text, /waiting 12m/);
  assert.match(text, /from tracker/);
  assert.ok(kit.all(tree).some((n) => n.kind === "svg" && n.path === "mods/herdradar/icons/agent-blocked.svg"));
});

test("a card for an agent no provider speaks for has no source line", async () => {
  fixture();
  assert.doesNotMatch(textOf((await mount(cardProps("t3"))).render()), /from /);
});

// What Herdr gives the copy it opens: an overlay copy gets the spec's props and its id.
const overlayCopyProps = (spec, id) => ({ ...spec.props, overlay: id });

test("the copy the tab button opens draws large with no expand or close buttons, in a tab named herdradar", async () => {
  fixture();
  const { render } = await mount({ view: "timeline" });
  kit.handlerOf(kit.byId(render(), "expand:tab"), "on_click")({}, kit.fakeCx());
  const [, , args] = host.actions.at(-1);
  assert.equal(args.name, "herdradar");
  const tree = (await mount(args.props)).render();
  assert.ok(kit.byId(tree, "large"));
  assert.equal(kit.byId(tree, "large:close"), null);
  assert.equal(kit.byId(tree, "expand:tab"), null);
});

test("with historyDays 0 the card shows the wait the column shows, not the unknown text", async () => {
  fixture();
  host.agents[0] = agent("t1", "s1", "login", "working");
  const real = Date.now;
  let now = real();
  Date.now = () => now;
  try {
    const column = await mount({ view: "radar", historyDays: 0 });
    now += 60000;
    host.agents[0] = agent("t1", "s1", "login", "blocked");
    await column.cx.tick();
    for (let i = 0; i < 12; i++) {
      now += 60000;
      await column.cx.tick();
    }
    const blip = kit.byId(column.render(), "blip:t1");
    assert.match(kit.handlerOf(blip, "tooltip"), /waiting 12m/);
    kit.handlerOf(blip, "on_click")({ click_count: 1 }, kit.fakeCx());
    const spec = host.overlays.at(-1);
    assert.equal(spec.props.historyDays, 0);
    const text = textOf((await mount(overlayCopyProps(spec, "o1"))).render());
    assert.match(text, /waiting 12m/);
    assert.doesNotMatch(text, /unknown/);
  } finally {
    Date.now = real;
  }
});

test("a card with no wait handed over shows Herdr's since: waiting 12m", async () => {
  fixture();
  host.agents[0] = { ...agent("t1", "s1", "login", "blocked"), since: Date.now() - 12 * 60000 };
  const text = textOf((await mount(cardProps("t1"))).render());
  assert.match(text, /waiting 12m/);
  assert.doesNotMatch(text, /unknown/);
});

test("an idle agent's card does not take Herdr's since: the unknown text", async () => {
  fixture();
  host.agents[0] = { ...agent("t1", "s1", "login", "idle"), since: Date.now() - 60 * 60000 };
  const text = textOf((await mount(cardProps("t1"))).render());
  assert.match(text, /since unknown/);
  assert.doesNotMatch(text, /for 1h/);
});

test("the column's wait is not used once the agent's status has changed", async () => {
  fixture();
  const since = Date.now() - 12 * 60000;
  host.agents[0] = agent("t1", "s1", "login", "done");
  const text = textOf((await mount({ ...cardProps("t1"), historyDays: 0, since, was: "blocked" })).render());
  assert.match(text, /unknown/);
});

test("the card's status row shows the radar's icon for each status and for a sub-agent", async () => {
  const { drawCard } = await import("../mods/herdradar/card.js");
  const draw = (status, sub = false) => drawCard({
    item: { key: "k", space: "s1", spaceName: "web", tab: "login", app: null, status, sub, parent: null },
    since: null, changes: [], now: Date.now(), t: SENTINELS, focus: { go: {}, close: {} }, onGo() {}, onClose() {},
  });
  const statusIcon = (tree) => kit.all(tree).find((n) => n.kind === "svg" && /\/agent-/.test(n.path))?.path;
  const path = (name) => `mods/herdradar/icons/${name}.svg`;
  assert.deepEqual(["blocked", "done", "working", "idle"].map((s) => statusIcon(draw(s))),
    [path("agent-blocked"), path("agent-done"), path("agent-working"), path("agent-idle")]);
  assert.equal(statusIcon(draw("working", true)), path("agent-sub"));
  for (const tree of [draw("blocked"), draw("working"), draw("working", true)]) {
    assert.ok(!kit.all(tree).some((n) => n.calls.some(([c]) => c === "spin" || c === "loop")), "the card's icon is still");
  }
  assert.ok(!kit.all(draw("idle")).some((n) => n.kind === "div" && n.calls.some(([k]) => k === "rounded_full")), "no dot");
});
