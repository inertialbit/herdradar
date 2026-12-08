// The View against fake Herdr and fake gpui-kit modules: what render builds,
// what a click asks of Herdr, and that a failing store never breaks render.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { SENTINELS, fromTheme, agent, mount } from "./harness/view.js";
import { host } from "./harness/herdr.js";
import * as kit from "./harness/gpui-kit.js";
import { stretchHead, showingHead } from "../mods/herdradar/words.js";
import { textPx } from "../mods/herdradar/labels.js";
import { barsOf, ticksOf } from "./harness/bars.js";

const COLOUR_CALLS = new Set(["bg", "text_color", "border_color"]);

function coloursIn(tree) {
  const out = [];
  const visit = (n) => {
    for (const [name, args] of n.calls) {
      if (COLOUR_CALLS.has(name)) out.push(args[0]);
      if (name === "hover" || name === "active") {
        const styled = args[0](kit.div());
        kit.walk(styled, visit);
      }
    }
    if (n.background) out.push(n.background.color);
  };
  kit.walk(tree, visit);
  return out;
}

function fixture() {
  host.reset();
  host.theme = { ...SENTINELS };
  host.spaces = [{ id: "s1", name: "web", tabs: [] }, { id: "s2", name: "api", tabs: [] }, { id: "s3", name: "empty", tabs: [] }];
  host.agents = [
    agent("t1", "s1", "login", "blocked"),
    agent("t2", "s1", "signup", "done"),
    agent("t3", "s2", "deploy", "working"),
    agent("t4", "s2", "docs", "idle"),
  ];
  host.terminals = [
    { address: "t1", state: "live", parent: null, status: "blocked" },
    { address: "t9", state: "live", parent: "t3", status: "error", program: { name: "Helper" } },
  ];
}

test("render calls no cx.notify() and returns a tree", async () => {
  fixture();
  const { render, cx } = await mount();
  const before = kit.notifyViolations().length;
  const tree = render();
  assert.ok(kit.nodeOf(tree));
  await cx.tick();
  render();
  assert.equal(kit.notifyViolations().length, before);
});

test("no handler, tooltip or hover is attached to a bare svg", async () => {
  fixture();
  const { render } = await mount();
  const svgs = kit.all(render()).filter((n) => n.kind === "svg");
  assert.ok(svgs.length > 0);
  for (const n of svgs) {
    for (const [name] of n.calls) assert.doesNotMatch(name, /^on_|^tooltip$|^hover$|^tab_index$/);
  }
});

test("svg icons come from the mod's own icon folder", async () => {
  fixture();
  const { render } = await mount();
  for (const n of kit.all(render()).filter((x) => x.kind === "svg")) {
    assert.match(n.path, /^mods\/herdradar\/icons\/[a-z-]+\.svg$/);
  }
});

test("every colour comes from theme()", async () => {
  fixture();
  for (const view of ["both", "radar", "timeline"]) {
    const { render, cx } = await mount({ view, showIdle: true, subagents: "always" });
    await cx.tick();
    const colours = coloursIn(render());
    assert.ok(colours.length > 10, `${view}: expected colours`);
    for (const c of colours) assert.ok(fromTheme(c), `${view}: colour ${c} is not from theme()`);
  }
});

test("view radar builds no timeline, view timeline builds no radar", async () => {
  fixture();
  const radar = (await mount({ view: "radar" })).render();
  assert.ok(kit.byId(radar, "radar"));
  assert.equal(kit.byId(radar, "timeline"), null);
  const timeline = (await mount({ view: "timeline" })).render();
  assert.ok(kit.byId(timeline, "timeline"));
  assert.equal(kit.byId(timeline, "radar"), null);
  const both = (await mount({ view: "both" })).render();
  assert.ok(kit.byId(both, "radar") && kit.byId(both, "timeline"));
});

test("a click on a blip opens the card for that agent, where the press was", async () => {
  fixture();
  const { render } = await mount({ view: "radar" });
  const blip = kit.byId(render(), "blip:t1");
  assert.ok(blip, "blip for t1");
  kit.handlerOf(blip, "on_mouse_down")({ button: "left", position: { x: 812, y: 140 } }, kit.fakeCx());
  // Herdr may draw again between the press and the click: the click comes from the new tree.
  kit.handlerOf(kit.byId(render(), "blip:t1"), "on_click")({ click_count: 1 }, kit.fakeCx());
  assert.equal(host.overlays.length, 1);
  const o = host.overlays[0];
  assert.equal(o.mod, "herdradar");
  assert.equal(o.kind, "popup");
  assert.equal(o.props.view, "card");
  assert.equal(o.props.agent, "t1");
  assert.deepEqual(o.at, { x: 812, y: 140 });
});

const focusOf = (n) => n?.calls.find(([k]) => k === "track_focus")?.[1][0];

test("blips and rows track one focus handle per agent, kept across renders", async () => {
  fixture();
  const { render, cx } = await mount({ view: "both" });
  const first = render();
  const blip = focusOf(kit.byId(first, "blip:t1"));
  const row = focusOf(kit.byId(first, "row:t1"));
  assert.ok(blip, "blip tracks a focus handle");
  assert.ok(row, "row tracks a focus handle");
  await cx.tick();
  const again = render();
  assert.equal(focusOf(kit.byId(again, "blip:t1")), blip);
  assert.equal(focusOf(kit.byId(again, "row:t1")), row);
});

test("Enter on a blip opens the card for that agent", async () => {
  fixture();
  const { render } = await mount({ view: "radar" });
  const blip = kit.byId(render(), "blip:t2");
  kit.handlerOf(blip, "on_key_down")({ key: "enter", keystroke: "enter" }, kit.fakeCx());
  assert.equal(host.overlays.at(-1).props.agent, "t2");
});

test("Enter on a timeline row opens the card for that agent", async () => {
  fixture();
  const { render } = await mount({ view: "timeline" });
  const row = kit.byId(render(), "row:t3");
  assert.ok(row, "row for t3");
  kit.handlerOf(row, "on_key_down")({ key: "enter", keystroke: "enter" }, kit.fakeCx());
  assert.equal(host.overlays.at(-1).props.agent, "t3");
  assert.equal(host.overlays.at(-1).props.view, "card");
});

test("a blip's tooltip has its name, status and an unknown wait, never the title", async () => {
  fixture();
  const { render } = await mount({ view: "radar" });
  const tree = render();
  const tip = kit.handlerOf(kit.byId(tree, "blip:t1"), "tooltip");
  assert.match(tip, /login/);
  assert.match(tip, /blocked/);
  assert.match(tip, /unknown/);
  assert.ok(!JSON.stringify(kit.texts(tree)).includes("SECRET"));
  assert.ok(!tip.includes("SECRET"));
});

test("a pane's name is the blip's label and the timeline row's name", async () => {
  fixture();
  host.agents[0] = agent("t1", "s1", "login", "blocked", { pane_name: "search" });
  const { render } = await mount({ view: "both" });
  const tree = render();
  assert.match(kit.handlerOf(kit.byId(tree, "blip:t1"), "tooltip"), /search/);
  assert.ok(kit.texts(kit.byId(tree, "label:t1")).includes("search"));
  assert.ok(kit.texts(kit.byId(tree, "row:t1")).includes("search"));
  assert.ok(!kit.texts(kit.byId(tree, "row:t1")).includes("login"));
});

test("the centre counts only the shown agents", async () => {
  fixture();
  const texts = async (subagents) => kit.texts(kit.byId((await mount({ view: "radar", subagents })).render(), "radar-centre"));
  // t1 is blocked; the pane-less sub-agent t9 is blocked too (error), shown only when sub-agents are.
  assert.deepEqual(await texts("off"), ["1", "blocked"]);
  assert.deepEqual(await texts("always"), ["2", "blocked"]);
});

test("the centre names blocked, or done, or shows the spark for All clear", async () => {
  fixture();
  let tree = (await mount({ view: "radar" })).render();
  // t1 blocked, t2 done, and the pane-less sub-agent t9 (error counts as blocked).
  assert.ok(kit.texts(tree).includes("2"));
  assert.ok(kit.texts(tree).includes("blocked"));
  host.agents = host.agents.filter((a) => a.status === "working");
  host.terminals = [];
  tree = (await mount({ view: "radar" })).render();
  // The spark; its 11 px "All clear" only on a radar whose core is wide enough for it.
  const centre = kit.byId(tree, "radar-centre");
  assert.ok(kit.all(centre).some((n) => n.kind === "svg" && n.path.endsWith("/spark.svg")));
  assert.ok(kit.texts(centre).every((w) => w === "All clear"), kit.texts(centre).join(","));
});

test("with a store that rejects every read, render still returns a tree", async () => {
  fixture();
  host.failReads = true;
  const { render, cx } = await mount();
  assert.ok(kit.nodeOf(render()));
  await cx.tick();
  await cx.tick();
  assert.ok(kit.nodeOf(render()));
  assert.ok(kit.byId(render(), "radar"));
});

test("the writer records status lines that the timeline then draws", async () => {
  fixture();
  const { render, cx } = await mount({ view: "timeline" });
  await cx.tick();
  const files = await host.io.readdir(`${host.io.root}/mods/herdradar/.history`);
  assert.ok(files.some((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)), `day file in ${files}`);
  const text = await host.io.readTextFile(`${host.io.root}/mods/herdradar/.history/${files.find((f) => f.endsWith(".jsonl"))}`);
  assert.ok(!text.includes("SECRET"));
  assert.ok(text.includes('"t1"'));
  assert.ok(barsOf(render(), "t1").length > 0);
});

const historyDir = () => `${host.io.root}/mods/herdradar/.history`;
const today = () => new Date().toISOString().slice(0, 10);

test("historyDays 0 writes nothing, not even the folder, and keeps lines in memory", async () => {
  fixture();
  const { render, cx } = await mount({ view: "timeline", historyDays: 0 });
  await cx.tick();
  assert.equal(fs.existsSync(historyDir()), false);
  assert.ok(barsOf(render(), "t1").length > 0);
});

// Every file in the history folder with its text.
const historyFiles = () => Object.fromEntries(fs.readdirSync(historyDir()).sort().map((f) => [f, fs.readFileSync(`${historyDir()}/${f}`, "utf8")]));

test("historyDays 0 deletes nothing and reads nothing: existing day files stay as they were", async () => {
  fixture();
  const line = (ts) => JSON.stringify({ v: 1, t: "beat", ts }) + "\n";
  fs.mkdirSync(historyDir(), { recursive: true });
  fs.writeFileSync(`${historyDir()}/2026-01-01.jsonl`, line(Date.UTC(2026, 0, 1)));
  fs.writeFileSync(`${historyDir()}/2026-01-01.2.jsonl`, line(Date.UTC(2026, 0, 1, 1)));
  fs.writeFileSync(`${historyDir()}/${today()}.jsonl`, line(Date.now() - 60000));
  const before = historyFiles();
  const { cx } = await mount({ view: "timeline", historyDays: 0 });
  await cx.tick();
  await cx.tick();
  assert.deepEqual(historyFiles(), before, "no file deleted, changed or created");
  assert.deepEqual(host.io.seen.filter((p) => p.includes("/.history")), [], "no day file read");
});

test("historyDays \"forever\" records and never prunes", async () => {
  fixture();
  const old = `${new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 10)}.jsonl`;
  fs.mkdirSync(historyDir(), { recursive: true });
  fs.writeFileSync(`${historyDir()}/${old}`, "");
  const { render, cx } = await mount({ view: "timeline", historyDays: "forever" });
  await cx.tick();
  assert.ok(fs.existsSync(`${historyDir()}/${old}`), "the old day file stays");
  assert.ok(fs.readFileSync(`${historyDir()}/${today()}.jsonl`, "utf8").includes('"t1"'), "today is recorded");
  assert.ok(barsOf(render(), "t1").length > 0);
});

test("a status seen live but not yet recorded waits from when it was seen to change", async () => {
  fixture();
  // Another copy holds the claim; the loaded history says t1 has worked for 2 h.
  const now = Date.now();
  fs.mkdirSync(historyDir(), { recursive: true });
  fs.writeFileSync(`${historyDir()}/writer.json`, JSON.stringify({ id: "other", ts: now }));
  const line = { v: 1, t: "st", ts: now - 7200000, k: "t1", space: "web", tab: "login", app: "claude", sub: false, from: "idle", to: "working" };
  fs.writeFileSync(`${historyDir()}/${new Date(now - 7200000).toISOString().slice(0, 10)}.jsonl`, JSON.stringify(line) + "\n");
  host.agents[0] = agent("t1", "s1", "login", "working");
  const { render, cx } = await mount({ view: "radar" });
  // It turns blocked; this copy sees it before any writer has recorded it.
  host.agents[0] = agent("t1", "s1", "login", "blocked");
  await cx.tick();
  const tip = kit.handlerOf(kit.byId(render(), "blip:t1"), "tooltip");
  assert.match(tip, /blocked · waiting <1m/);
});

const noteOf = (tree) => kit.texts(kit.byId(tree, "timeline-note") ?? kit.div()).join(" ");

test("a store that cannot save shows a quiet note under the timeline", async () => {
  fixture();
  host.failWrites = (p) => p.endsWith(".jsonl");
  const { render, cx } = await mount({ view: "timeline" });
  await cx.tick();
  assert.match(noteOf(render()), /history not saving/);
});

test("torn lines in a day file are counted under the timeline", async () => {
  fixture();
  fs.mkdirSync(historyDir(), { recursive: true });
  fs.writeFileSync(`${historyDir()}/${today()}.jsonl`, '{"v":1,"t":"st"\n');
  const { render, cx } = await mount({ view: "timeline" });
  await cx.tick();
  assert.match(noteOf(render()), /1 history line skipped/);
});

test("a healthy store shows no note", async () => {
  fixture();
  const { render, cx } = await mount({ view: "timeline" });
  await cx.tick();
  assert.equal(kit.byId(render(), "timeline-note"), null);
});

test("while checking, init starts no timer and writes nothing", async () => {
  fixture();
  host.checking = true;
  const { cx, render } = await mount();
  assert.equal(cx.timers.length, 0);
  assert.ok(kit.nodeOf(render()));
  let files = [];
  try { files = await host.io.readdir(`${host.io.root}/mods/herdradar/.history`); } catch {}
  assert.deepEqual(files, []);
});

test("the timeline's window buttons start from props.window and switch it", async () => {
  fixture();
  const { render } = await mount({ view: "timeline", window: "1h" });
  const tree = render();
  for (const id of ["window:1h", "window:today", "window:24h"]) assert.ok(kit.byId(tree, id), id);
  const cx = kit.fakeCx();
  kit.handlerOf(kit.byId(tree, "window:24h"), "on_click")({}, cx);
  assert.equal(cx.notified, 1);
  const after = render();
  assert.ok(kit.texts(after).some((t) => /^\d\d:\d\d$/.test(t)));
});

test("with motion off each blip draws its status's whole icon and nothing loops or turns; idle is a faint 16 px icon", async () => {
  fixture();
  const { IDLE_OPACITY } = await import("../mods/herdradar/draw-radar.js");
  const tree = (await mount({ view: "radar", showIdle: true, motion: false })).render();
  const glyph = (key) => kit.all(kit.byId(tree, `blip:${key}`)).find((n) => n.kind === "svg");
  const argOf = (n, name) => n?.calls.find(([k]) => k === name)?.[1][0];
  const path = (name) => `mods/herdradar/icons/${name}.svg`;
  assert.deepEqual(["t1", "t2", "t3", "t4", "t9"].map((k) => glyph(k)?.path),
    [path("agent-blocked"), path("agent-done"), path("agent-working"), path("agent-idle"), path("agent-sub")]);
  assert.equal(argOf(glyph("t4"), "size"), 16);
  assert.equal(argOf(glyph("t4"), "text_color"), SENTINELS.idle);
  assert.equal(argOf(kit.byId(tree, "blip:t4"), "opacity"), IDLE_OPACITY);
  assert.equal(argOf(kit.byId(tree, "blip:t3"), "opacity"), undefined);
  for (const k of ["t1", "t2", "t3", "t4", "t9"]) {
    assert.ok(!kit.all(kit.byId(tree, `blip:${k}`)).some((n) => n.calls.some(([c]) => c === "spin" || c === "loop")), k);
  }
});

test("with motion on (the default) only the working blip turns", async () => {
  fixture();
  const tree = (await mount({ view: "radar", showIdle: true })).render();
  const moving = (key) => kit.all(kit.byId(tree, `blip:${key}`))
    .flatMap((n) => n.calls.filter(([c]) => c === "spin" || c === "loop").map(([c, a]) => [n.path.split("/").at(-1), c, ...a]));
  assert.deepEqual(moving("t3"), [["agent-working.svg", "spin", 12000]]);
  for (const k of ["t1", "t2", "t4", "t9"]) assert.deepEqual(moving(k), [], k);
});

test("a press on a blip, a row or a window preset keeps its press", async () => {
  fixture();
  const tree = (await mount({ view: "both" })).render();
  for (const id of ["blip:t1", "row:t1", "window:1h"]) {
    const n = kit.byId(tree, id);
    assert.ok(n, id);
    const press = kit.fakeCx();
    kit.handlerOf(n, "on_mouse_down")({}, press);
    assert.equal(press.stopped, 1, `${id} stops its press`);
  }
});

// ---- the provider inbox ----

const inboxDir = () => `${host.io.root}/mods/herdradar/.inbox`;
const MIN = 60000;
const pstate = (ts, agentKey, to, over = {}) => ({ v: 1, id: `s${ts}-${agentKey}`, ts, kind: "state", agent: agentKey, to, ...over });

// A provider's folder: its manifest and its events, each in the file of its UTC day.
function writeProvider(name, events, extraLines = []) {
  const dir = `${inboxDir()}/${name}`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${dir}/provider.json`, JSON.stringify({ version: 1, name, roles: ["attention"], priority: 50 }));
  const byDay = new Map();
  for (const e of events) {
    const file = `${dir}/${new Date(e.ts).toISOString().slice(0, 10)}.jsonl`;
    byDay.set(file, (byDay.get(file) ?? "") + JSON.stringify(e) + "\n");
  }
  if (extraLines.length) byDay.set(`${dir}/${today()}.jsonl`, (byDay.get(`${dir}/${today()}.jsonl`) ?? "") + extraLines.join("\n") + "\n");
  for (const [file, text] of byDay) fs.writeFileSync(file, text);
}

const glyphOf = (tree, key) => kit.all(kit.byId(tree, `blip:${key}`)).find((n) => n.kind === "svg");
const callArg = (n, name) => n?.calls.find(([k]) => k === name)?.[1][0];
// An element's box inside its focus ring's border (a blip's icon box): {left, top, w, h}.
const inner = (n) => {
  const b = callArg(n, "border") ?? 0;
  return { left: callArg(n, "left") + b, top: callArg(n, "top") + b, w: callArg(n, "w") - 2 * b, h: callArg(n, "h") - 2 * b };
};
// How far into its ring's padded band a blip sits: 0 at the outer edge, 1 at the inner.
async function depthInRing(tree, key, ring) {
  const { RINGS, WAIT_PAD } = await import("../mods/herdradar/radar.js");
  const { radiusPx } = await import("../mods/herdradar/labels.js");
  const size = callArg(kit.byId(tree, "radar"), "w");
  const blip = kit.byId(tree, `blip:${key}`);
  const cx = callArg(blip, "left") + callArg(blip, "w") / 2 - size / 2;
  const cy = callArg(blip, "top") + callArg(blip, "h") / 2 - size / 2;
  const r = Math.hypot(cx, cy) / radiusPx(size);
  const { inner, outer } = RINGS[ring];
  return (outer - WAIT_PAD - r) / (outer - inner - 2 * WAIT_PAD);
}
// A node's calls as data, handlers dropped, to compare two drawings.
const shape = (n) => JSON.stringify(kit.all(n).map((m) => m.calls.map(([k, a]) => [k, a.filter((x) => typeof x !== "function")])));

test("a provider's blocked state redraws a working agent in the blocked ring, with its importance", async () => {
  fixture();
  const plain = (await mount({ view: "radar" })).render();
  fixture();
  writeProvider("tracker", [pstate(Date.now() - MIN, "t3", "blocked", { importance: 0.8 })]);
  const tree = (await mount({ view: "radar" })).render();
  const glyph = glyphOf(tree, "t3");
  assert.equal(glyph.path, "mods/herdradar/icons/agent-blocked.svg");
  assert.equal(callArg(glyph, "text_color"), SENTINELS.blocked);
  assert.ok(kit.texts(tree).includes("3"), "the centre counts the provider's blocked agent");
  assert.match(kit.handlerOf(kit.byId(tree, "blip:t3"), "tooltip"), /deploy · api · blocked · waiting 1m · from tracker/);
  assert.ok((await depthInRing(tree, "t3", "blocked")) >= 0.8 - 1e-9);
  // An agent the provider says nothing about is drawn exactly as before.
  assert.equal(shape(kit.byId(tree, "blip:t1")), shape(kit.byId(plain, "blip:t1")));
  assert.doesNotMatch(kit.handlerOf(kit.byId(tree, "blip:t1"), "tooltip"), /from/);
});

// ---- Herdr's own since ----

test("an agent blocked 12 minutes ago by Herdr's since, first seen now with no history, shows that wait", async () => {
  fixture();
  const now = Date.now();
  host.agents[0] = agent("t1", "s1", "login", "blocked", { since: now - 12 * MIN });
  host.agents.push(agent("t5", "s1", "review", "blocked", { since: now - 3 * MIN }));
  const { render } = await mount({ view: "radar" });
  const tree = render();
  assert.match(kit.handlerOf(kit.byId(tree, "blip:t1"), "tooltip"), /login · web · blocked · waiting 12m$/);
  // Default driftMinutes 30: twelve minutes is 0.4 of the way in.
  assert.ok(Math.abs((await depthInRing(tree, "t1", "blocked")) - 0.4) < 0.01);
  // The longer wait comes first in Herdr's order.
  assert.deepEqual(host.agentOrders, [["t1", "t5", "t2", "t3", "t4"]]);
  // The card opened from the blip is told the same wait.
  kit.handlerOf(kit.byId(tree, "blip:t1"), "on_click")({ click_count: 1 }, kit.fakeCx());
  assert.equal(host.overlays.at(-1).props.since, now - 12 * MIN);
});

test("a provider's since wins over Herdr's", async () => {
  fixture();
  host.agents[2] = agent("t3", "s2", "deploy", "working", { since: Date.now() - 50 * MIN });
  writeProvider("tracker", [pstate(Date.now() - MIN, "t3", "blocked")]);
  const tree = (await mount({ view: "radar" })).render();
  assert.match(kit.handlerOf(kit.byId(tree, "blip:t3"), "tooltip"), /blocked · waiting 1m · from tracker/);
});

test("a since in the future is ignored: the wait is unknown as before", async () => {
  fixture();
  host.agents[0] = agent("t1", "s1", "login", "blocked", { since: Date.now() + 10 * MIN });
  const tree = (await mount({ view: "radar" })).render();
  assert.match(kit.handlerOf(kit.byId(tree, "blip:t1"), "tooltip"), /wait unknown/);
  assert.ok(Math.abs(await depthInRing(tree, "t1", "blocked")) < 1e-9);
});

test("a status change the View sees with a fresh Herdr since waits from Herdr's time", async () => {
  fixture();
  host.agents[0] = agent("t1", "s1", "login", "working");
  const { render, cx } = await mount({ view: "radar" });
  // Herdr says it turned blocked 5 minutes ago; this copy only sees it now.
  host.agents[0] = agent("t1", "s1", "login", "blocked", { since: Date.now() - 5 * MIN });
  await cx.tick();
  assert.match(kit.handlerOf(kit.byId(render(), "blip:t1"), "tooltip"), /blocked · waiting 5m$/);
});

test("Herdr's since gives blocked, done and working their time; an idle agent keeps the old rule", async () => {
  fixture();
  const hour = Date.now() - 60 * MIN;
  host.agents = host.agents.map((a) => ({ ...a, since: hour }));
  const tree = (await mount({ view: "radar", showIdle: true })).render();
  const tip = (key) => kit.handlerOf(kit.byId(tree, `blip:${key}`), "tooltip");
  assert.match(tip("t1"), /blocked · waiting 1h 0m$/);
  assert.match(tip("t2"), /done · waiting 1h 0m$/);
  assert.match(tip("t3"), /working · for 1h 0m$/);
  // Looked at after it was done, an idle agent still carries its done time: not used.
  assert.match(tip("t4"), /idle · since unknown$/);
});

test("a pane-less sub-agent's status_ms reaches the hover; without one the wait is unknown", async () => {
  fixture();
  host.terminals[1] = { ...host.terminals[1], status_ms: Date.now() - 7 * MIN };
  let tree = (await mount({ view: "radar" })).render();
  assert.match(kit.handlerOf(kit.byId(tree, "blip:t9"), "tooltip"), /blocked · waiting 7m/);
  fixture();
  host.terminals[1] = { ...host.terminals[1], status_ms: null };
  tree = (await mount({ view: "radar" })).render();
  assert.match(kit.handlerOf(kit.byId(tree, "blip:t9"), "tooltip"), /wait unknown \(began before herdradar was watching\)/);
});

test("removing the provider's folder restores the built-in drawing after the next reload", async () => {
  fixture();
  writeProvider("tracker", [pstate(Date.now() - MIN, "t3", "blocked")]);
  const { view, render, cx } = await mount({ view: "radar" });
  assert.equal(glyphOf(render(), "t3").path, "mods/herdradar/icons/agent-blocked.svg");
  fs.rmSync(`${inboxDir()}/tracker`, { recursive: true });
  view.loadedAt = 0; // the next sample is due to reload
  await cx.tick();
  const tree = render();
  assert.equal(glyphOf(tree, "t3").path, "mods/herdradar/icons/agent-working.svg");
  assert.doesNotMatch(kit.handlerOf(kit.byId(tree, "blip:t3"), "tooltip"), /from/);
});

test("a provider's event for an agent that is not live draws nothing", async () => {
  fixture();
  writeProvider("tracker", [pstate(Date.now() - MIN, "t77", "blocked")]);
  const tree = (await mount({ view: "both" })).render();
  assert.equal(kit.byId(tree, "blip:t77"), null);
  assert.equal(kit.byId(tree, "row:t77"), null);
  assert.ok(kit.texts(tree).includes("2"));
});

test("a provider silent for 15 minutes no longer changes an agent", async () => {
  fixture();
  writeProvider("tracker", [pstate(Date.now() - 16 * MIN, "t3", "blocked")]);
  const tree = (await mount({ view: "radar" })).render();
  assert.equal(glyphOf(tree, "t3").path, "mods/herdradar/icons/agent-working.svg");
});

test("the timeline draws a provider's blocked bar over the built-in working bar", async () => {
  fixture();
  const now = Date.now();
  fs.mkdirSync(historyDir(), { recursive: true });
  fs.writeFileSync(`${historyDir()}/writer.json`, JSON.stringify({ id: "other", ts: now }));
  const line = { v: 1, t: "st", ts: now - 30 * MIN, k: "t3", space: "api", tab: "deploy", app: "claude", sub: false, from: "idle", to: "working" };
  fs.writeFileSync(`${historyDir()}/${new Date(line.ts).toISOString().slice(0, 10)}.jsonl`, JSON.stringify(line) + "\n");
  writeProvider("tracker", [pstate(now - 10 * MIN, "t3", "blocked")]);
  const tree = (await mount({ view: "timeline", window: "1h" })).render();
  assert.deepEqual(barsOf(tree, "t3").map((b) => b.status), ["gap", "working", "blocked"]);
});

test("a provider-blocked agent that Herdr reports idle is shown with default props", async () => {
  fixture();
  const before = (await mount({ view: "radar" })).render();
  assert.equal(kit.byId(before, "blip:t4"), null);
  fixture();
  writeProvider("tracker", [pstate(Date.now() - MIN, "t4", "blocked")]);
  const tree = (await mount({ view: "radar" })).render();
  assert.ok(kit.byId(tree, "blip:t4"));
});

test("a bad provider line is counted in the note under the timeline", async () => {
  fixture();
  writeProvider("tracker", [pstate(Date.now() - MIN, "t3", "working")], ['{"v":1,"id":"x"']);
  const { render } = await mount({ view: "timeline" });
  assert.match(noteOf(render()), /1 provider line skipped/);
});

test("render never throws when the inbox cannot be read", async () => {
  fixture();
  fs.mkdirSync(`${host.io.root}/mods/herdradar`, { recursive: true });
  fs.writeFileSync(inboxDir(), "a file where the folder should be");
  const { render, cx } = await mount();
  assert.ok(kit.byId(render(), "radar"));
  await cx.tick();
  assert.ok(kit.byId(render(), "radar"));
  assert.match(noteOf(render()), /providers not loading/);
});

test("the recorder keeps writing Herdr's own statuses, never a provider's", async () => {
  fixture();
  writeProvider("tracker", [pstate(Date.now() - MIN, "t3", "blocked")]);
  const { cx } = await mount({ view: "radar" });
  await cx.tick();
  const files = fs.readdirSync(historyDir()).filter((f) => f.endsWith(".jsonl"));
  const lines = files.flatMap((f) => fs.readFileSync(`${historyDir()}/${f}`, "utf8").trim().split("\n").map((l) => JSON.parse(l)));
  assert.deepEqual(lines.filter((l) => l.k === "t3").map((l) => l.to), ["working"]);
  assert.deepEqual(fs.readdirSync(`${inboxDir()}/tracker`).sort(), [`${today()}.jsonl`, "provider.json"].sort());
});

test("with no inbox folder there is no note and no folder is made", async () => {
  fixture();
  const { render, cx } = await mount({ view: "timeline" });
  await cx.tick();
  assert.equal(kit.byId(render(), "timeline-note"), null);
  assert.equal(fs.existsSync(inboxDir()), false);
});

// The width of a timeline row's name column.
// The name column, after the 20 px lead lane that holds a waiting agent's glyph.
const nameWidth = (tree, key) => callArg(kit.nodeOf(kit.byId(tree, `row:${key}`).kids[0]), "w") - 20;

test("the timeline's name column fits its names, up to 96 px in the column and 160 px large, each with the 8 px rows' indent under a space", async () => {
  fixture();
  const { textPx } = await import("../mods/herdradar/labels.js");
  let tree = (await mount({ view: "timeline" })).render();
  const w = nameWidth(tree, "t1");
  assert.ok(w >= textPx("signup", 13) && w < 96, `short names: ${w}`);
  assert.equal(nameWidth(tree, "t3"), w, "one width for every row");
  host.agents[0] = agent("t1", "s1", "a-rather-long-tab-name-for-the-login-work", "blocked");
  tree = (await mount({ view: "timeline" })).render();
  assert.equal(nameWidth(tree, "t1"), 96 + 8);
  tree = (await mount({ view: "both", large: true })).render();
  assert.equal(nameWidth(tree, "t1"), 160 + 8);
  const name = kit.nodeOf(kit.byId(tree, "row:t1").kids[0]);
  assert.ok(kit.all(name).some((n) => n.calls.some(([k]) => k === "text_ellipsis")));
});

test("slice names are drawn at the rim, and no blip label meets one", async () => {
  fixture();
  const tree = (await mount({ view: "radar" })).render();
  const box = (n) => ({ x: callArg(n, "left"), y: callArg(n, "top"), w: callArg(n, "w"), h: callArg(n, "h") });
  const meet = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const names = kit.all(kit.byId(tree, "radar")).filter((n) => (kit.idOf(n) ?? "").startsWith("rim:"));
  assert.deepEqual(names.map((n) => kit.idOf(n)).sort(), ["rim:s1", "rim:s2", "rim:s3"]);
  const others = kit.all(kit.byId(tree, "radar")).filter((n) => /^(blip|label):/.test(kit.idOf(n) ?? ""));
  assert.ok(others.length > 0);
  for (const n of names) for (const o of others) assert.ok(!meet(box(n), box(o)), `${kit.idOf(n)} meets ${kit.idOf(o)}`);
});

// ---- two copies on one store ----

// Runs `body` with Date.now() reading `clock.now`, restored afterwards.
async function withClock(start, body) {
  const real = Date.now;
  const clock = { now: start };
  Date.now = () => clock.now;
  try {
    await body(clock);
  } finally {
    Date.now = real;
  }
}

const dayLines = () => fs.readdirSync(historyDir()).filter((f) => f.endsWith(".jsonl"))
  .flatMap((f) => fs.readFileSync(`${historyDir()}/${f}`, "utf8").trim().split("\n").map((l) => JSON.parse(l)));

test("two copies: the reader takes over from the recorded history: no start, waits kept, the stale window recorded", async () => {
  const { CLAIM_STALE_MS } = await import("../mods/herdradar/store.js");
  fixture();
  host.agents[0] = agent("t1", "s1", "login", "working");
  // Early in a UTC day, so the run never crosses a midnight.
  await withClock(Math.floor(Date.now() / 86400000) * 86400000 + 3600000, async (clock) => {
    const writer = await mount({ view: "radar" });
    const reader = await mount({ view: "both" });
    const step = async (ms, copies) => {
      clock.now += ms;
      for (const c of copies) await c.cx.tick();
    };
    await step(60000, [writer, reader]);
    host.agents[0] = agent("t1", "s1", "login", "blocked");
    const changedAt = clock.now + 60000;
    await step(60000, [writer, reader]);
    const toBlocked = () => dayLines().filter((l) => l.t === "st" && l.k === "t1" && l.to === "blocked");
    assert.equal(toBlocked().length, 1, "recorded once");
    assert.deepEqual(toBlocked().map((l) => l.ts), [changedAt]);
    // The reader shows it once it reloads the files.
    await step(60000, [writer, reader]);
    assert.equal(barsOf(reader.render(), "t1").at(-1).status, "blocked");
    // The writer stops sampling. Inside the claim's stale window one agent changes, one
    // appears and one goes; the reader sees them before it takes over.
    host.agents = host.agents.filter((a) => a.address !== "t2");
    host.agents[1] = agent("t3", "s2", "deploy", "done");
    host.agents.push(agent("t5", "s2", "lint", "working"));
    await step(60000, [reader]);
    while (clock.now - changedAt < 12 * 60000 || clock.now - changedAt < 3 * 60000 + CLAIM_STALE_MS) {
      await step(60000, [reader]);
    }
    await step(60000, [reader]);
    const lines = dayLines();
    assert.equal(lines.filter((l) => l.t === "start").length, 1, "no second start");
    assert.equal(toBlocked().length, 1, "still recorded once");
    assert.ok(lines.at(-1).ts > changedAt + CLAIM_STALE_MS, "the reader writes after taking over");
    // Each change from the stale window is written once, against what the file recorded.
    const sts = (k) => lines.filter((l) => l.t === "st" && l.k === k && l.ts > changedAt).map((l) => [l.from, l.to]);
    assert.deepEqual(sts("t3"), [["working", "done"]]);
    assert.deepEqual(sts("t5"), [[null, "working"]]);
    assert.deepEqual(sts("t2"), [["done", null]]);
    const tip = kit.handlerOf(kit.byId(reader.render(), "blip:t1"), "tooltip");
    assert.match(tip, /blocked · waiting 1[2-9]m/);
  });
});

test("with groupBy none a blip's tooltip names the space once", async () => {
  fixture();
  const tip = kit.handlerOf(kit.byId((await mount({ view: "radar", groupBy: "none" })).render(), "blip:t1"), "tooltip");
  assert.match(tip, /^login · web · blocked · /);
  assert.equal(tip.split("web").length - 1, 1);
});

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

test("a prune that fails is tried again on the next sample", async () => {
  const { faults } = await import("./harness/fs.js");
  fixture();
  const old = `${dayOf(Date.now() - 40 * 86400000)}.jsonl`;
  fs.mkdirSync(historyDir(), { recursive: true });
  fs.writeFileSync(`${historyDir()}/${old}`, "");
  faults.readdir = true;
  try {
    const { cx } = await mount({ view: "timeline" });
    assert.ok(fs.existsSync(`${historyDir()}/${old}`));
    faults.readdir = false;
    await cx.tick();
  } finally {
    faults.readdir = false;
  }
  assert.equal(fs.existsSync(`${historyDir()}/${old}`), false);
  assert.ok(fs.existsSync(`${historyDir()}/writer.json`));
});

test("the writer prunes again when the UTC day changes", async () => {
  fixture();
  const day = Math.floor(Date.now() / 86400000) * 86400000 + 23 * 3600000 + 59 * 60000;
  // 29 days old today, 30 days old (stale) tomorrow.
  const edge = `${dayOf(day - 29 * 86400000)}.jsonl`;
  fs.mkdirSync(historyDir(), { recursive: true });
  fs.writeFileSync(`${historyDir()}/${edge}`, "");
  await withClock(day, async (clock) => {
    const { cx } = await mount({ view: "timeline" });
    assert.ok(fs.existsSync(`${historyDir()}/${edge}`));
    clock.now += 2 * 60000;
    await cx.tick();
  });
  assert.equal(fs.existsSync(`${historyDir()}/${edge}`), false);
});

test("a day file over 1 MiB stops loading and saving, and the note says both", async () => {
  fixture();
  fs.mkdirSync(historyDir(), { recursive: true });
  const beat = JSON.stringify({ v: 1, t: "beat", ts: Date.now() - 1000 }) + "\n";
  fs.writeFileSync(`${historyDir()}/${today()}.jsonl`, beat.repeat(Math.ceil(1100000 / beat.length)));
  const { render, cx } = await mount({ view: "timeline" });
  host.agents[0] = agent("t1", "s1", "login", "working");
  await cx.tick();
  assert.match(noteOf(render()), /history not saving · history not loading/);
});

test("a takeover just after a UTC midnight writes the day's re-statements", async () => {
  const { CLAIM_STALE_MS } = await import("../mods/herdradar/store.js");
  fixture();
  const midnight = Math.ceil(Date.now() / 86400000) * 86400000;
  await withClock(midnight - 6 * 60000, async (clock) => {
    const writer = await mount({ view: "radar" });
    const reader = await mount({ view: "radar" });
    // The writer stops a minute before midnight; the reader crosses it before taking over.
    while (clock.now < midnight - 60000) {
      clock.now += 60000;
      await writer.cx.tick();
      await reader.cx.tick();
    }
    const stopped = clock.now;
    while (clock.now - stopped <= CLAIM_STALE_MS + 60000) {
      clock.now += 60000;
      await reader.cx.tick();
    }
  });
  const today = dayLines().filter((l) => l.ts >= midnight);
  assert.equal(today.filter((l) => l.t === "start").length, 0);
  const restated = today.filter((l) => l.t === "st" && l.from === l.to).map((l) => l.k).sort();
  assert.deepEqual(restated, ["t1", "t2", "t3", "t4", "t9"]);
});

const recordedLine = (ts, k, from, to) => JSON.stringify({ v: 1, t: "st", ts, k, space: "web", tab: "login", app: "claude", sub: false, from, to });
function writeRecorded(lines) {
  fs.mkdirSync(historyDir(), { recursive: true });
  for (const l of lines) fs.appendFileSync(`${historyDir()}/${dayOf(JSON.parse(l).ts)}.jsonl`, l + "\n");
}

test("a new copy within minutes of the last line continues it: no start, and the file's waits", async () => {
  fixture();
  const now = Date.now();
  writeRecorded([
    JSON.stringify({ v: 1, t: "start", ts: now - 40 * MIN }),
    recordedLine(now - 40 * MIN, "t1", null, "working"),
    recordedLine(now - 20 * MIN, "t1", "working", "blocked"),
    recordedLine(now - 3 * MIN, "t3", null, "working"),
  ]);
  const { render, cx } = await mount({ view: "radar" });
  await cx.tick();
  const lines = dayLines();
  assert.equal(lines.filter((l) => l.t === "start").length, 1);
  assert.equal(lines.filter((l) => l.k === "t1").length, 2, "t1 unchanged: nothing written for it");
  assert.match(kit.handlerOf(kit.byId(render(), "blip:t1"), "tooltip"), /blocked · waiting 20m/);
});

test("a new copy 30 minutes after the last line writes a start", async () => {
  fixture();
  const now = Date.now();
  writeRecorded([JSON.stringify({ v: 1, t: "start", ts: now - 30 * MIN }), recordedLine(now - 30 * MIN, "t1", null, "blocked")]);
  const { cx } = await mount({ view: "radar" });
  await cx.tick();
  assert.equal(dayLines().filter((l) => l.t === "start").length, 2);
});

// ---- what a click does (`click`) ----

const press = (tree, id, how = "click") => {
  const n = kit.byId(tree, id);
  assert.ok(n, id);
  if (how === "click") kit.handlerOf(n, "on_click")({ click_count: 1 }, kit.fakeCx());
  else kit.handlerOf(n, "on_key_down")({ key: "enter", keystroke: "enter" }, kit.fakeCx());
};

test("click \"go\": a click or Enter on a blip or a row goes to the agent and opens no card", async () => {
  fixture();
  const { render } = await mount({ view: "both", click: "go" });
  press(render(), "blip:t1");
  press(render(), "row:t2", "enter");
  press(render(), "row:t3");
  assert.deepEqual(host.overlays, []);
  assert.deepEqual(host.actions, [
    ["run", "agent.focus", { terminal: "t1" }],
    ["run", "agent.focus", { terminal: "t2" }],
    ["run", "agent.focus", { terminal: "t3" }],
  ]);
  // The blip's hover text is the same as with the card.
  assert.match(kit.handlerOf(kit.byId(render(), "blip:t1"), "tooltip"), /^login · web · blocked · /);
});

test("click \"go\" in a large copy goes to the agent and closes nothing, whatever id Herdr adds", async () => {
  fixture();
  const { render } = await mount({ view: "both", large: true, overlay: "ov-5", click: "go" });
  press(render(), "blip:t1", "enter");
  assert.deepEqual(host.actions, [["run", "agent.focus", { terminal: "t1" }]]);
  assert.deepEqual(host.overlays, []);
});

test("a bad click value opens the card, as the default does", async () => {
  fixture();
  const { render } = await mount({ view: "radar", click: "jump" });
  press(render(), "blip:t1");
  assert.equal(host.overlays.length, 1);
  assert.equal(host.overlays[0].props.agent, "t1");
  assert.deepEqual(host.actions, []);
});

test("the large copy gets click and centerOpens with the other public props", async () => {
  fixture();
  const { render } = await mount({ view: "timeline", click: "go", centerOpens: "my-list" });
  press(render(), "expand:tab");
  const [, name, args] = host.actions.at(-1);
  assert.equal(name, "tab.new");
  assert.equal(args.props.click, "go");
  assert.equal(args.props.centerOpens, "my-list");
});

// ---- the centre: the interrupt pulse and `centerOpens` ----

const loopsIn = (n) => kit.all(n).flatMap((m) => m.calls.filter(([k]) => k === "loop").map(([, a]) => ({ node: m, args: a })));

test("the centre pulses in the blocked colour while a shown agent has a live interrupt", async () => {
  const { CENTRE_PULSE_MS } = await import("../mods/herdradar/draw-radar.js");
  fixture();
  writeProvider("tracker", [pstate(Date.now() - MIN, "t3", "blocked", { interrupt: true })]);
  const centre = kit.byId((await mount({ view: "radar" })).render(), "radar-centre");
  const loops = loopsIn(centre);
  assert.equal(loops.length, 1);
  const [property, policy] = loops[0].args;
  assert.equal(property, "opacity");
  assert.equal(policy.period, CENTRE_PULSE_MS);
  assert.ok(CENTRE_PULSE_MS >= 1400 && CENTRE_PULSE_MS <= 1800);
  assert.ok(policy.from >= 0 && policy.to <= 1 && policy.from < policy.to);
  assert.equal(callArg(loops[0].node, "bg"), SENTINELS.blocked);
  // The interrupt also makes t3 the most urgent: the centre goes there.
  assert.equal(kit.handlerOf(centre, "tooltip"), "3 blocked · 1 done · interrupt · go to deploy · blocked · waiting 1m");
});

test("without a live interrupt on a shown agent the centre is exactly as before", async () => {
  fixture();
  // centerOpens keeps the centre's hover the same whoever is most urgent (it reads "open my-list").
  const plain = kit.byId((await mount({ view: "radar", centerOpens: "my-list" })).render(), "radar-centre");
  assert.deepEqual(loopsIn(plain), []);
  assert.equal(kit.handlerOf(plain, "tooltip"), "2 blocked · 1 done · open my-list");
  const before = shape(plain); // once: stringifying a tree records calls on it
  // A provider without interrupts, an interrupt that ended, and one on a hidden sub-agent.
  for (const [events, props] of [
    [[pstate(Date.now() - MIN, "t1", "blocked")], {}],
    [[pstate(Date.now() - 2 * MIN, "t1", "blocked", { interrupt: true }), pstate(Date.now() - MIN, "t1", "blocked")], {}],
    [[pstate(Date.now() - 16 * MIN, "t1", "blocked", { interrupt: true })], {}],
    [[pstate(Date.now() - MIN, "t9", "blocked", { interrupt: true })], { subagents: "off" }],
  ]) {
    fixture();
    writeProvider("tracker", events);
    const centre = kit.byId((await mount({ view: "radar", centerOpens: "my-list", ...props })).render(), "radar-centre");
    assert.deepEqual(loopsIn(centre), []);
    if (!props.subagents) assert.equal(shape(centre), before);
  }
});

// ---- the centre's pulse ends: a still ring after PULSE_MS, `motion`, and a replay from the away line ----

const ringsIn = (n) => kit.all(n).filter((m) => m.calls.some(([k, a]) => k === "border_color" && a[0] === SENTINELS.blocked));
const centreOf = (copy) => kit.byId(copy.render(), "radar-centre");

test("an interrupt pulses for PULSE_MS, then holds a still ring and nothing loops", async () => {
  const { PULSE_MS, CENTRE_PULSE_MS, RING_OPACITY } = await import("../mods/herdradar/draw-radar.js");
  assert.equal(PULSE_MS % CENTRE_PULSE_MS, 0, "a whole number of pulse periods");
  assert.ok(PULSE_MS >= 4000 && PULSE_MS <= 6000);
  assert.ok(RING_OPACITY >= 0.4 && RING_OPACITY <= 1);
  fixture();
  await withClock(Date.now(), async (clock) => {
    writeProvider("tracker", [pstate(clock.now - MIN, "t3", "blocked", { interrupt: true })]);
    const copy = await mount({ view: "radar" });
    assert.equal(loopsIn(centreOf(copy)).length, 1, "pulsing");
    assert.deepEqual(ringsIn(centreOf(copy)), [], "no ring while it pulses");
    assert.ok(copy.cx.slept.includes(PULSE_MS), "a one-shot timer ends it");
    clock.now += PULSE_MS - 1;
    assert.equal(loopsIn(centreOf(copy)).length, 1);
    clock.now += 1;
    for (let i = 0; i < 3; i++) {
      const centre = centreOf(copy);
      assert.deepEqual(loopsIn(centre), [], "nothing loops");
      const rings = ringsIn(centre);
      assert.equal(rings.length, 1);
      assert.equal(callArg(rings[0], "opacity"), RING_OPACITY);
      assert.equal(kit.handlerOf(centre, "tooltip").includes("interrupt"), true);
      clock.now += MIN;
      await copy.cx.tick();
    }
    assert.deepEqual(loopsIn(kit.byId(copy.render(), "radar")), [], "no sample restarts it");
  });
});

test("a different agent's interrupt, or the same one after it cleared, pulses again", async () => {
  const { PULSE_MS } = await import("../mods/herdradar/draw-radar.js");
  fixture();
  await withClock(Date.now(), async (clock) => {
    writeProvider("tracker", [pstate(clock.now - MIN, "t3", "blocked", { interrupt: true })]);
    const copy = await mount({ view: "radar" });
    clock.now += PULSE_MS;
    assert.deepEqual(loopsIn(centreOf(copy)), []);
    const next = async (events) => {
      writeProvider("tracker", events);
      for (let i = 0; i < 40 && loopsIn(centreOf(copy)).length === 0; i++) {
        clock.now += 1000;
        await copy.cx.tick();
      }
    };
    await next([pstate(clock.now - MIN, "t1", "blocked", { interrupt: true })]);
    assert.equal(loopsIn(centreOf(copy)).length, 1, "another agent");
    clock.now += PULSE_MS;
    assert.deepEqual(loopsIn(centreOf(copy)), []);
    writeProvider("tracker", [pstate(clock.now - MIN, "t1", "blocked")]);
    for (let i = 0; i < 40 && ringsIn(centreOf(copy)).length; i++) {
      clock.now += 1000;
      await copy.cx.tick();
    }
    assert.deepEqual(ringsIn(centreOf(copy)), [], "cleared: no ring");
    await next([pstate(clock.now - MIN, "t1", "blocked", { interrupt: true })]);
    assert.equal(loopsIn(centreOf(copy)).length, 1, "the same one again");
  });
});

test("with motion off an interrupt never pulses: the still ring from the start", async () => {
  fixture();
  writeProvider("tracker", [pstate(Date.now() - MIN, "t3", "blocked", { interrupt: true })]);
  const copy = await mount({ view: "radar", motion: false });
  const centre = centreOf(copy);
  assert.deepEqual(loopsIn(centre), []);
  assert.equal(ringsIn(centre).length, 1);
  assert.equal(copy.cx.slept.includes(4800), false);
});

test("the away line's click replays the pulse once while someone is waiting, and not otherwise", async () => {
  const { PULSE_MS } = await import("../mods/herdradar/draw-radar.js");
  const click = (copy, cx) => {
    copy.view.last = {};
    kit.handlerOf(awayOf(copy.render()), "on_click")({}, cx);
  };
  for (const [name, props, setup, pulses] of [
    ["waiting", { view: "both", window: "1h" }, () => {}, true],
    ["nothing waiting", { view: "both", window: "1h" }, () => {
      host.agents = host.agents.map((a) => ({ ...a, status: "working" }));
      host.terminals = [];
    }, false],
    ["motion off", { view: "both", window: "1h", motion: false }, () => {}, false],
  ]) {
    fixture();
    setup();
    await withClock(DAY_START(), async (clock) => {
      const copy = await mount(props);
      await goAway(clock, copy, 12, { change: false });
      assert.ok(awayOf(copy.render()), name);
      assert.deepEqual(loopsIn(kit.byId(copy.render(), "radar-centre")), [], name);
      const cx = kit.fakeCx();
      click(copy, cx);
      await cx.settle();
      const loops = loopsIn(kit.byId(copy.render(), "radar-centre")).length;
      assert.equal(loops, pulses ? 1 : 0, name);
      assert.equal(cx.slept.includes(PULSE_MS), pulses, name);
      if (!pulses) return;
      assert.equal(copy.view.zoom !== null, true, "the click still shows the stretch");
      clock.now += PULSE_MS;
      assert.deepEqual(loopsIn(kit.byId(copy.render(), "radar-centre")), [], "it stops");
      assert.deepEqual(ringsIn(centreOf(copy)), [], "no interrupt: nothing stays");
    });
  }
});

test("the away line's click with a live interrupt pulses, then leaves the ring; two clicks 400 ms apart pulse twice", async () => {
  const { PULSE_MS } = await import("../mods/herdradar/draw-radar.js");
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "both", window: "1h" });
    await goAway(clock, copy, 12, { change: false });
    writeProvider("tracker", [pstate(clock.now - MIN, "t3", "blocked", { interrupt: true })]);
    for (let i = 0; i < 40 && !ringsIn(centreOf(copy)).length; i++) {
      clock.now += 1000;
      await copy.cx.tick();
    }
    clock.now += PULSE_MS;
    assert.deepEqual(loopsIn(centreOf(copy)), []);
    const cx = kit.fakeCx();
    const click = () => kit.handlerOf(awayOf(copy.render()), "on_click")({}, cx);
    click();
    clock.now += 400;
    click();
    await cx.settle();
    assert.equal(cx.slept.filter((ms) => ms === PULSE_MS).length, 2);
    assert.equal(loopsIn(centreOf(copy)).length, 1);
    clock.now += PULSE_MS;
    assert.deepEqual(loopsIn(centreOf(copy)), []);
    assert.equal(ringsIn(centreOf(copy)).length, 1, "the live interrupt keeps its ring");
  });
});

test("an interrupt whose agent goes during its pulse leaves no ring and ends the loop at its time", async () => {
  const { PULSE_MS } = await import("../mods/herdradar/draw-radar.js");
  fixture();
  await withClock(Date.now(), async (clock) => {
    writeProvider("tracker", [pstate(clock.now - MIN, "t3", "blocked", { interrupt: true })]);
    const copy = await mount({ view: "radar" });
    host.agents = host.agents.filter((x) => x.address !== "t3");
    clock.now += 1000;
    await copy.cx.tick();
    assert.equal(kit.handlerOf(centreOf(copy), "tooltip").includes("interrupt"), false);
    assert.deepEqual(ringsIn(centreOf(copy)), []);
    clock.now += PULSE_MS;
    assert.deepEqual(loopsIn(centreOf(copy)), []);
    assert.deepEqual(ringsIn(centreOf(copy)), []);
  });
});

test("a view without a radar starts no pulse task", async () => {
  const { PULSE_MS } = await import("../mods/herdradar/draw-radar.js");
  fixture();
  writeProvider("tracker", [pstate(Date.now() - MIN, "t3", "blocked", { interrupt: true })]);
  const copy = await mount({ view: "timeline" });
  assert.equal(copy.cx.slept.includes(PULSE_MS), false);
});

test("centerOpens unset or invalid and nobody needing you: the centre is no control", async () => {
  for (const props of [{}, { centerOpens: "herdradar" }, { centerOpens: "Not A Mod" }]) {
    fixture();
    host.agents = host.agents.filter((a) => a.status === "working" || a.status === "idle");
    host.terminals = [];
    const centre = kit.byId((await mount({ view: "radar", ...props })).render(), "radar-centre");
    for (const name of ["on_click", "on_key_down", "on_mouse_down", "tab_index", "track_focus", "tooltip"]) {
      assert.equal(kit.handlerOf(centre, name), null, `${JSON.stringify(props)}: ${name}`);
    }
  }
});

test("centerOpens set: a click or Enter on the centre opens that mod's window once, and never drags", async () => {
  fixture();
  const { render, cx } = await mount({ view: "radar", centerOpens: "my-list" });
  const handles = cx.handles;
  const tree = render();
  assert.equal(cx.handles, handles, "no handle made in render");
  const centre = kit.byId(tree, "radar-centre");
  assert.equal(kit.handlerOf(centre, "tooltip"), "2 blocked · 1 done · open my-list");
  assert.ok(focusOf(centre), "keyboard reachable");
  assert.ok(centre.calls.some(([k]) => k === "tab_index"));
  const down = kit.fakeCx();
  kit.handlerOf(centre, "on_mouse_down")({}, down);
  assert.equal(down.stopped, 1);
  press(tree, "radar-centre");
  press(tree, "radar-centre", "enter"); // the same press arriving as a key too
  assert.deepEqual(host.actions, []);
  assert.deepEqual(host.overlays, [{ mod: "my-list", kind: "window", props: {} }], "no press seen with a place: Herdr places it");
});

test("centerOpens with an interrupt: the hover names both", async () => {
  fixture();
  writeProvider("tracker", [pstate(Date.now() - MIN, "t3", "blocked", { interrupt: true })]);
  const centre = kit.byId((await mount({ view: "radar", centerOpens: "my-list" })).render(), "radar-centre");
  assert.equal(kit.handlerOf(centre, "tooltip"), "3 blocked · 1 done · interrupt · open my-list");
  assert.equal(loopsIn(centre).length, 1);
});

test("the timeline's tick labels never run together in a 360 px column; each drawn label has its tick line", async () => {
  const { textPx } = await import("../mods/herdradar/labels.js");
  fixture();
  const d = new Date();
  for (const [h, m, marks] of [[13, 47, 7], [23, 30, 12]]) {
    await withClock(new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime(), async () => {
      const tree = (await mount({ view: "timeline", window: "today" })).render();
      const labels = kit.byId(tree, "timeline-axis").kids.map(kit.nodeOf).filter((n) => kit.texts(n).length)
        .map((n) => ({ x: callArg(n, "left"), w: callArg(n, "w"), text: kit.texts(n)[0] }));
      assert.equal(labels[0].text, "00:00");
      const spans = labels.map((l) => [l.x + l.w / 2 - textPx(l.text, 9) / 2, l.x + l.w / 2 + textPx(l.text, 9) / 2]);
      for (let i = 1; i < spans.length; i++) assert.ok(spans[i - 1][1] < spans[i][0], `${h}:${m} ${labels[i - 1].text} meets ${labels[i].text}`);
      assert.equal(ticksOf(tree).length, labels.length, "a tick line for each tick label drawn, on the axis");
      assert.ok(labels.length <= marks);
    });
  }
});

// ---- contract 1.1: activity and comms on the View ----

function writeTracks(name, roles, events, priority = 50) {
  const dir = `${inboxDir()}/${name}`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${dir}/provider.json`, JSON.stringify({ version: 1, name, roles, priority }));
  const byDay = new Map();
  for (const e of events) {
    const file = `${dir}/${new Date(e.ts).toISOString().slice(0, 10)}.jsonl`;
    byDay.set(file, (byDay.get(file) ?? "") + JSON.stringify(e) + "\n");
  }
  for (const [file, text] of byDay) fs.writeFileSync(file, text);
}
const pwork = (ts, agentKey, area, over = {}) => ({ v: 1, id: `w${ts}-${agentKey}`, ts, kind: "work", agent: agentKey, area, ...over });

test("after a reload the View holds lanes, clashes, handoffs, messages and areas for live agents only", async () => {
  fixture();
  const now = Date.now();
  writeTracks("tracks", ["activity", "comms"], [
    pwork(now - 2 * MIN, "t1", "api"), pwork(now - 2 * MIN, "t77", "billing"), pwork(now - MIN, "t3", "web-app", { sub: "s1" }),
    { v: 1, id: "c1", ts: now - MIN, kind: "clash", agents: ["t1", "t3"], area: "api", firstTs: now - 3 * MIN, lastTs: now - MIN },
    { v: 1, id: "c2", ts: now - MIN, kind: "clash", agents: ["t1", "t77"], area: "docs-site", firstTs: now - 3 * MIN, lastTs: now - MIN },
    { v: 1, id: "h1", ts: now - MIN, kind: "handoff", from: "t1", to: "t3", area: "api" },
    { v: 1, id: "h2", ts: now - MIN, kind: "handoff", from: "t77", to: "t3", area: "billing" },
    { v: 1, id: "msg-a", ts: now - MIN, kind: "msg", from: "t3", to: "t1", type: "request" },
    { v: 1, id: "msg-b", ts: now - MIN, kind: "msg", from: "t1", to: "t77", type: "relay" },
  ]);
  const { view, render, cx } = await mount({ view: "both" });
  assert.deepEqual([...view.lanes.keys()].sort(), ["t1", "t3"]);
  assert.deepEqual(view.lanes.get("t3").map((l) => [l.sub, l.spans.map((s) => s.area)]), [["s1", ["web-app"]]]);
  assert.deepEqual(view.clashList.map((c) => c.agents), [["t1", "t3"]]);
  assert.deepEqual(view.handoffList.map((h) => [h.from, h.to]), [["t1", "t3"]]);
  assert.deepEqual(view.msgList.map((m) => [m.from, m.to, m.type]), [["t3", "t1", "request"]]);
  assert.deepEqual(view.areas, ["api", "web-app"]);
  // An activity-only provider changes no attention state and is not counted as skipped.
  assert.deepEqual(view.providers, []);
  assert.equal(noteOf(render()), "");
  // render reads what the reload made and makes none of it itself.
  const held = [view.lanes, view.clashList, view.handoffList, view.msgList, view.areas];
  render();
  await cx.tick(); // a sample within RELOAD_MS: no reload either
  render();
  assert.deepEqual([view.lanes, view.clashList, view.handoffList, view.msgList, view.areas].map((x, i) => x === held[i]), [true, true, true, true, true]);
});

test("a 72h or 7d window loads the days it shows; today loads from the start of yesterday as before", async () => {
  const now = Date.now();
  const back = (h) => now - h * 3600000;
  for (const [window, areas] of [["today", ["api"]], ["72h", ["api", "billing"]], ["7d", ["api", "billing", "docs-site"]]]) {
    fixture();
    writeTracks("tracks", ["activity"], [
      pwork(back(150), "t1", "docs-site"), pwork(back(150) + MIN, "t1", null),
      pwork(back(60), "t1", "billing"), pwork(back(60) + MIN, "t1", null),
      pwork(now - MIN, "t1", "api"),
    ]);
    const { view } = await mount({ view: "timeline", window });
    assert.deepEqual(view.areas, areas, window);
  }
});

test("the timeline header has 72 h and 7 d buttons after the three before", async () => {
  fixture();
  const { render } = await mount({ view: "timeline", window: "7d" });
  const tree = render();
  const ids = kit.all(tree).map((n) => n.calls.find(([k]) => k === "id")?.[1][0]).filter((id) => typeof id === "string" && id.startsWith("window:"));
  assert.deepEqual(ids, ["window:1h", "window:today", "window:24h", "window:72h", "window:7d"]);
  assert.ok(kit.texts(tree).some((t) => /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2}$/.test(t)), "day labels on the axis");
});

test("lanes are resolved for the window shown, and again when the window changes, without a reload", async () => {
  fixture();
  const now = Date.now();
  writeTracks("tracks", ["activity"], [pwork(now - 20 * 3600000, "t1", "api"), pwork(now - 20 * 3600000 + MIN, "t1", null)], 90);
  writeTracks("tracker", ["activity"], [pwork(now - 30 * MIN, "t1", "billing")], 10);
  const { view, render } = await mount({ view: "timeline", window: "1h" });
  assert.deepEqual(view.lanes.get("t1")[0].spans.map((s) => s.area), ["billing"]);
  assert.deepEqual(view.areas, ["billing"]);
  // The files go; the window switch works from what the last reload held.
  fs.rmSync(inboxDir(), { recursive: true });
  const loadedAt = view.loadedAt;
  const cx = kit.fakeCx();
  kit.handlerOf(kit.byId(render(), "window:24h"), "on_click")({}, cx);
  assert.equal(cx.notified, 1);
  assert.equal(view.loadedAt, loadedAt, "no reload");
  assert.deepEqual(view.lanes.get("t1")[0].spans.map((s) => s.area), ["api"]);
  assert.deepEqual(view.areas, ["api"]);
});

// ---- contract 1.1: activity and comms drawn; the collapsible timeline ----

const fx = await import("./harness/draw-fixtures.js");
const tipsIn = (tree, prefix) => kit.all(tree).filter((n) => (kit.idOf(n) ?? "").startsWith(prefix)).map((n) => kit.handlerOf(n, "tooltip"));
const msgEvent = (ts, from, to, type = "request") => ({ v: 1, id: `m${ts}-${from}`, ts, kind: "msg", from, to, type });

function writeActivity(now) {
  writeTracks("tracks", ["activity", "comms"], [
    pwork(now - 10 * MIN, "t1", "api"), pwork(now - 8 * MIN, "t1", "web-app", { sub: "s1" }),
    { v: 1, id: "c1", ts: now - MIN, kind: "clash", agents: ["t1", "t3"], area: "api", firstTs: now - 10 * MIN, lastTs: now - 5 * MIN },
    { v: 1, id: "h1", ts: now - 4 * MIN, kind: "handoff", from: "t1", to: "t3", area: "api" },
    msgEvent(now - 3 * MIN, "t3", "t1"),
  ]);
}

test("activity is drawn on the rows with its hovers, only in theme colours, with a legend", async () => {
  fixture();
  const now = Date.now();
  writeActivity(now);
  const { render, cx } = await mount({ view: "both", window: "1h" });
  const before = kit.notifyViolations().length;
  const tree = render();
  assert.equal(kit.notifyViolations().length, before);
  const lanes = tipsIn(kit.byId(tree, "row:t1"), "lane:");
  assert.equal(lanes.length, 2);
  assert.match(lanes[0], /^api · (9|10)m$/);
  assert.match(lanes[1], /^web-app · (7|8)m · sub-agent$/);
  assert.deepEqual(tipsIn(kit.byId(tree, "row:t1"), "clash:"), ["clash in api with deploy · 5m"]);
  assert.deepEqual(tipsIn(kit.byId(tree, "row:t3"), "clash:"), ["clash in api with login · 5m"]);
  assert.deepEqual(tipsIn(tree, "handoff:"), ["handoff from login · api"]);
  assert.equal(kit.byId(tree, "handoff:t3:0") !== null, true, "on the receiver");
  assert.deepEqual(tipsIn(tree, "msg:"), ["request to login"]);
  assert.ok(kit.byId(tree, "msg:t3:0"), "on the sender");
  assert.ok(!JSON.stringify(kit.texts(tree)).includes("s1") && !tipsIn(tree, "lane:").some((x) => x.includes("s1")), "no provider id on screen");
  assert.deepEqual(kit.texts(kit.byId(tree, "timeline-legend")), ["api", "web-app"]);
  const laneBg = kit.all(tree).filter((n) => (kit.idOf(n) ?? "").startsWith("lane:")).map((n) => callArg(n, "bg"));
  assert.deepEqual(laneBg, [SENTINELS.ansi2, SENTINELS.ansi3]);
  for (const c of coloursIn(tree)) assert.ok(fromTheme(c), `colour ${c} is not from theme()`);
  for (const n of kit.all(tree).filter((x) => x.kind === "svg")) {
    for (const [name] of n.calls) assert.doesNotMatch(name, /^on_|^tooltip$|^hover$|^tab_index$/);
  }
  await cx.tick();
  render();
  assert.equal(kit.notifyViolations().length, before);
});

test("a row without activity draws exactly as before while another row has some", async (t) => {
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  fixture();
  const plain = (await mount({ view: "timeline", window: "1h" })).render();
  fixture();
  writeActivity(now);
  const tree = (await mount({ view: "timeline", window: "1h" })).render();
  assert.ok(kit.byId(tree, "lane:t1:0:0"));
  assert.deepEqual(fx.shape(kit.byId(tree, "row:t2")), fx.shape(kit.byId(plain, "row:t2")));
});

test("no legend without a lane span in the window", async () => {
  fixture();
  const now = Date.now();
  writeTracks("tracks", ["activity", "comms"], [
    msgEvent(now - MIN, "t3", "t1"), pwork(now - 3 * 3600000, "t1", "api"), pwork(now - 3 * 3600000 + MIN, "t1", null),
  ]);
  const tree = (await mount({ view: "timeline", window: "1h" })).render();
  assert.equal(kit.byId(tree, "timeline-legend"), null);
  assert.ok(kit.byId(tree, "msg:t3:0"));
});

const arcOf = (tree) => kit.nodeOf(kit.byId(tree, "radar")).kids.map(kit.nodeOf)
  .filter((n) => n.kind === "paint_path" && n.background?.color === `${SENTINELS.accent}99`);

test("a message under 30 s old draws one accent line between the two blips; an older one draws as before", async () => {
  fixture();
  const plain = (await mount({ view: "radar" })).render();
  fixture();
  writeTracks("tracks", ["comms"], [msgEvent(Date.now() - 10000, "t3", "t1")]);
  assert.equal(arcOf((await mount({ view: "radar" })).render()).length, 1);
  fixture();
  writeTracks("tracks", ["comms"], [msgEvent(Date.now() - 31000, "t3", "t1"), msgEvent(Date.now() - 5000, "t3", "t77")]);
  const old = (await mount({ view: "radar" })).render();
  assert.equal(arcOf(old).length, 0);
  assert.deepEqual(fx.shape(kit.byId(old, "radar")), fx.shape(kit.byId(plain, "radar")));
});

const toggleOf = (tree) => kit.byId(tree, "timeline-toggle");

test("the title collapses the timeline to its header with a summary, by click and Enter, and keeps it", async () => {
  fixture();
  writeProvider("tracker", [pstate(Date.now() - MIN, "t3", "working")], ["not json"]);
  const now = Date.now();
  writeTracks("tracks", ["activity"], [pwork(now - 5 * MIN, "t1", "api")]);
  const { view, render } = await mount({ view: "both", window: "1h" });
  let tree = render();
  assert.ok(kit.byId(tree, "timeline-legend") && kit.byId(tree, "timeline-note") && kit.byId(tree, "window:1h"));
  const radarBefore = callArg(kit.byId(tree, "radar"), "w");
  const cx = kit.fakeCx();
  kit.handlerOf(toggleOf(tree), "on_click")({}, cx);
  assert.equal(cx.notified, 1);
  assert.equal(host.storage.get("herdradar.timeline.collapsed"), "1");
  tree = render();
  for (const id of ["timeline-axis", "timeline-rows", "timeline-legend", "timeline-note", "window:1h", "row:t1"]) {
    assert.equal(kit.byId(tree, id), null, id);
  }
  assert.deepEqual(kit.texts(toggleOf(tree)), ["▸", "timeline"]);
  assert.deepEqual(kit.texts(kit.byId(tree, "timeline")), ["▸", "timeline", "2 blocked · 1 done"]);
  assert.equal(callArg(kit.byId(tree, "radar"), "w"), radarBefore, "the radar keeps its square");
  // A key can also click: a second activation straight after is the same one.
  kit.handlerOf(toggleOf(tree), "on_key_down")({ key: "enter" }, cx);
  assert.equal(view.collapsed, true);
  view.last = {};
  kit.handlerOf(toggleOf(tree), "on_key_down")({ key: "enter" }, cx);
  assert.equal(view.collapsed, false);
  assert.equal(host.storage.has("herdradar.timeline.collapsed"), false);
  assert.ok(kit.byId(render(), "row:t1"));
});

test("a new copy starts collapsed from localStorage; the title tracks a handle made in init and keeps its press", async () => {
  fixture();
  host.storage.set("herdradar.timeline.collapsed", "1");
  const { view, render } = await mount({ view: "timeline" });
  const tree = render();
  assert.equal(view.collapsed, true);
  assert.equal(kit.byId(tree, "timeline-rows"), null);
  const toggle = toggleOf(tree);
  assert.equal(focusOf(toggle), view.toggleFocus);
  const cx = kit.fakeCx();
  kit.handlerOf(toggle, "on_mouse_down")({}, cx);
  assert.equal(cx.stopped, 1);
  assert.equal(focusOf(toggleOf(render())), view.toggleFocus, "the same handle across renders");
});

test("a localStorage that throws starts expanded, and a toggle still works", async () => {
  fixture();
  host.storageThrows = true;
  const { view, render } = await mount({ view: "timeline" });
  assert.equal(view.collapsed, false);
  assert.ok(kit.byId(render(), "timeline-rows"));
  kit.handlerOf(toggleOf(render()), "on_click")({}, kit.fakeCx());
  assert.equal(view.collapsed, true);
  assert.equal(kit.byId(render(), "timeline-rows"), null);
});

function writeOld(now) {
  writeTracks("tracks", ["activity"], [pwork(now - 60 * 3600000, "t1", "billing"), pwork(now - 60 * 3600000 + MIN, "t1", null), pwork(now - MIN, "t1", "api")]);
}

test("a window button reaching further back than what is loaded reloads at once", async () => {
  fixture();
  writeOld(Date.now());
  const { view, render } = await mount({ view: "timeline", window: "today" });
  assert.deepEqual(view.areas, ["api"]);
  const cx = kit.fakeCx();
  kit.handlerOf(kit.byId(render(), "window:7d"), "on_click")({}, cx);
  assert.equal(view.loadedAt, 0, "due");
  await cx.settle();
  assert.ok(view.loadedAt > 0, "reloaded");
  assert.deepEqual(view.areas, ["api", "billing"]);
  assert.ok(cx.notified >= 2);
});

test("a window already covered by what is loaded does not reload", async () => {
  fixture();
  writeOld(Date.now());
  const { view, render } = await mount({ view: "timeline", window: "72h" });
  const loadedAt = view.loadedAt;
  for (const id of ["24h", "1h", "today", "72h"]) {
    const cx = kit.fakeCx();
    kit.handlerOf(kit.byId(render(), `window:${id}`), "on_click")({}, cx);
    await cx.settle();
    assert.equal(view.loadedAt, loadedAt, id);
  }
});

test("a window switch during a running sample starts no second reload; the next sample reloads", async () => {
  fixture();
  writeOld(Date.now());
  const { view, render, cx: mountCx } = await mount({ view: "timeline", window: "today" });
  view.busy = true;
  const cx = kit.fakeCx();
  kit.handlerOf(kit.byId(render(), "window:7d"), "on_click")({}, cx);
  await cx.settle();
  assert.equal(view.loadedAt, 0, "no reload while busy");
  assert.deepEqual(view.areas, ["api"]);
  view.busy = false;
  await mountCx.tick();
  assert.deepEqual(view.areas, ["api", "billing"]);
});

test("historyDays 0 keeps this session's lines for the widest window, whatever window is shown", async () => {
  const line = (ts) => ({ v: 1, t: "st", ts, k: "t1", space: "web", tab: "login", app: "claude", sub: false, from: null, to: "working" });
  for (const window of ["today", "7d"]) {
    fixture();
    const { view, cx } = await mount({ view: "timeline", historyDays: 0, window });
    const now = Date.now();
    view.session = [line(now - 8 * 86400000), line(now - 4 * 86400000), ...view.session];
    await cx.tick();
    assert.deepEqual(view.session.filter((l) => l.ts < now - 2 * 86400000).map((l) => l.ts), [now - 4 * 86400000], window);
  }
});

test("a load that failed covers no window: the next switch reloads", async () => {
  const { faults } = await import("./harness/fs.js");
  fixture();
  writeOld(Date.now());
  faults.readdir = true;
  try {
    const { view, render } = await mount({ view: "timeline", window: "today" });
    assert.ok(view.loadedAt > 0, "a reload was tried");
    const cx = kit.fakeCx();
    kit.handlerOf(kit.byId(render(), "window:24h"), "on_click")({}, cx);
    assert.equal(view.loadedAt, 0, "due again");
    faults.readdir = false;
    await cx.settle();
    assert.deepEqual(view.areas, ["api"]);
    const loadedAt = view.loadedAt;
    kit.handlerOf(kit.byId(render(), "window:1h"), "on_click")({}, cx);
    assert.equal(view.loadedAt, loadedAt, "now covered");
  } finally {
    faults.readdir = false;
  }
});

test("marks are merged by the drawn track's width: two messages half a minute apart on 7d are one", async () => {
  fixture();
  const now = Date.now();
  writeTracks("tracks", ["comms"], [msgEvent(now - 10 * MIN, "t3", "t1", "request"), { ...msgEvent(now - 10 * MIN + 30000, "t3", "t1", "reply"), id: "msg-two" }]);
  const { render } = await mount({ view: "timeline", window: "7d" });
  assert.deepEqual(tipsIn(render(), "msg:"), ["2 messages"]);
  const one = (await mount({ view: "timeline", window: "1h" })).render();
  assert.deepEqual(tipsIn(one, "msg:"), ["request to login", "reply to login"]);
});

// ---- urgency: Herdr's agent keys and the centre ----

test("every copy drawing the radar or the timeline gives Herdr the urgency order of its real agents", async () => {
  for (const view of ["radar", "timeline", "both"]) {
    fixture();
    // t1 blocked (wait unknown), t2 done, t3 working, t4 idle; the sub-agent t9 is shown but has no pane.
    (await mount({ view })).render();
    assert.deepEqual(host.agentOrders, [["t1", "t2", "t3", "t4"]], view);
  }
});

test("a blocked agent with a long wait comes first in Herdr's order", async () => {
  fixture();
  writeProvider("tracker", [pstate(Date.now() - 10 * MIN, "t2", "blocked")]);
  (await mount({ view: "timeline" })).render();
  assert.deepEqual(host.agentOrders, [["t2", "t1", "t3", "t4"]]);
});

test("a status change reorders; an unchanged order is not sent again", async () => {
  fixture();
  const { render, cx } = await mount({ view: "radar" });
  render();
  render();
  assert.equal(host.agentOrders.length, 1, "sent once");
  host.agents[2] = agent("t3", "s2", "deploy", "blocked");
  await cx.tick();
  render();
  // t3's wait is known (seen to change), t1's is not.
  assert.deepEqual(host.agentOrders, [["t1", "t2", "t3", "t4"], ["t3", "t1", "t2", "t4"]]);
});

test("each sampler tick sends the order once more, so another mod's order gives way within a moment", async () => {
  fixture();
  const { render, cx } = await mount({ view: "timeline" });
  render();
  await cx.tick();
  render();
  render();
  assert.deepEqual(host.agentOrders, [["t1", "t2", "t3", "t4"], ["t1", "t2", "t3", "t4"]]);
});

// A layout with a radar copy and a timeline copy in one window.
test("a radar copy and a timeline copy side by side each send the order once, and send it again only when it changes", async () => {
  fixture();
  const radar = await mount({ view: "radar" });
  const timeline = await mount({ view: "timeline" });
  for (let i = 0; i < 3; i++) {
    radar.render();
    timeline.render();
  }
  assert.deepEqual(host.agentOrders, [["t1", "t2", "t3", "t4"], ["t1", "t2", "t3", "t4"]], "once each, no back and forth");
  host.agents[2] = agent("t3", "s2", "deploy", "blocked");
  host.agentOrders = [];
  await radar.cx.tick();
  await timeline.cx.tick();
  for (let i = 0; i < 3; i++) {
    radar.render();
    timeline.render();
  }
  assert.deepEqual(host.agentOrders, [["t3", "t1", "t2", "t4"], ["t3", "t1", "t2", "t4"]]);
});

test("beside a radar copy, the timeline copy's folds and collapse are its own", async () => {
  fixture();
  const radar = await mount({ view: "radar" });
  const timeline = await mount({ view: "timeline" });
  kit.handlerOf(kit.byId(timeline.render(), "fold:s1"), "on_click")({}, kit.fakeCx());
  const kept = new Map(host.storage);
  const tree = radar.render();
  assert.equal(kit.byId(tree, "timeline"), null, "the radar copy draws no timeline");
  kit.handlerOf(kit.byId(tree, "blip:t3"), "on_click")({}, kit.fakeCx());
  await radar.cx.tick();
  radar.render();
  assert.deepEqual(host.storage, kept, "the radar copy stores nothing");
  assert.deepEqual([...timeline.view.groups], ["s1"]);
  assert.equal(timeline.view.collapsed, false);
  assert.deepEqual(kit.texts(headingLine(timeline.render(), "s1")), ["▸", "W", "web", "1", "1"]);
});

test("the card copy never sets Herdr's agent order", async () => {
  fixture();
  const { render, cx } = await mount({ view: "card", agent: "t1" });
  render();
  await cx.tick();
  render();
  assert.deepEqual(host.agentOrders, []);
});

test("centerOpens unset: with someone needing you the centre goes to the most urgent agent, once", async () => {
  fixture();
  writeProvider("tracker", [pstate(Date.now() - 10 * MIN, "t2", "blocked")]);
  const { view, render, cx } = await mount({ view: "radar" });
  const handles = cx.handles;
  const tree = render();
  assert.equal(cx.handles, handles, "no handle made in render");
  const centre = kit.byId(tree, "radar-centre");
  assert.equal(kit.handlerOf(centre, "tooltip"), "3 blocked · go to signup · blocked · waiting 10m");
  assert.equal(kit.handlerOf(centre, "accessibility_label"), "3 blocked · go to signup · blocked · waiting 10m");
  assert.equal(focusOf(centre), view.centreFocus, "keyboard reachable");
  assert.ok(centre.calls.some(([k]) => k === "tab_index"));
  const down = kit.fakeCx();
  kit.handlerOf(centre, "on_mouse_down")({}, down);
  assert.equal(down.stopped, 1, "never drags");
  press(tree, "radar-centre");
  press(tree, "radar-centre", "enter"); // the same press arriving as a key too
  assert.deepEqual(host.actions, [["run", "agent.focus", { terminal: "t2" }]]);
  assert.deepEqual(host.overlays, []);
});

test("centerOpens unset: the centre's hover names the row as the timeline does, and an unknown wait", async () => {
  fixture();
  const centre = kit.byId((await mount({ view: "radar" })).render(), "radar-centre");
  assert.equal(kit.handlerOf(centre, "tooltip"), "2 blocked · 1 done · go to login · blocked · wait unknown (began before herdradar was watching)");
  assert.match(kit.handlerOf(kit.byId((await mount({ view: "radar", groupBy: "none" })).render(), "radar-centre"), "tooltip"), /^2 blocked · 1 done · go to web \/ login · blocked · /);
});

test("centerOpens unset in a large copy: the centre goes to the agent and closes nothing", async () => {
  fixture();
  const { render } = await mount({ view: "both", large: true, overlay: "ov-5" });
  press(render(), "radar-centre");
  assert.deepEqual(host.actions, [["run", "agent.focus", { terminal: "t1" }]]);
});

// ---- the card on a right press, and where the card opens ----

// The handler for one button's mouse down (handlerOf finds the first: the left one).
const downOf = (n, button) => n?.calls.find(([k, a]) => k === "on_mouse_down" && a[0] === button)?.[1][1] ?? null;
const rightPress = (tree, id, position = { x: 400, y: 300 }) => {
  const cx = kit.fakeCx();
  downOf(kit.byId(tree, id), "right")({ button: "right", click_count: 1, position }, cx);
  return cx;
};

test("click \"go\": a right press on a blip or a row opens the card there; a left click still goes", async () => {
  fixture();
  const { view, render } = await mount({ view: "both", click: "go" });
  const cx = rightPress(render(), "blip:t1", { x: 640, y: 120 });
  assert.equal(cx.stopped, 1, "the press is kept");
  assert.deepEqual(host.actions, [], "no agent.focus");
  assert.equal(host.overlays.length, 1);
  assert.deepEqual([host.overlays[0].kind, host.overlays[0].props.view, host.overlays[0].props.agent], ["popup", "card", "t1"]);
  assert.deepEqual(host.overlays[0].at, { x: 640, y: 120 });
  rightPress(render(), "row:t3");
  assert.deepEqual(host.overlays.map((o) => o.props.agent), ["t1", "t3"]);
  view.last = {};
  press(render(), "blip:t2");
  assert.deepEqual(host.actions, [["run", "agent.focus", { terminal: "t2" }]]);
  assert.equal(host.overlays.length, 2);
});

test("click \"card\": a right press and a left click each open the card once", async () => {
  fixture();
  const { view, render } = await mount({ view: "both" });
  rightPress(render(), "blip:t1");
  // The release of that press, should it also arrive as a click, opens nothing more.
  press(render(), "blip:t1");
  assert.equal(host.overlays.length, 1);
  view.last = {};
  leftClick(render, "row:t1");
  assert.equal(host.overlays.length, 2);
  assert.deepEqual(host.actions, []);
});

test("only blips and rows take the right press: the centre, slice names and the toggle leave it alone", async () => {
  fixture();
  const tree = (await mount({ view: "both" })).render();
  for (const id of ["radar-centre", "rim:s1", "timeline-toggle", "window:1h", "herdradar", "radar", "timeline"]) {
    assert.equal(downOf(kit.byId(tree, id), "right"), null, id);
  }
});

// A left press and its click, each from its own render (Herdr may draw in between).
const leftClick = (render, id, position = { x: 500, y: 200 }) => {
  kit.handlerOf(kit.byId(render(), id), "on_mouse_down")({ button: "left", click_count: 1, position }, kit.fakeCx());
  kit.handlerOf(kit.byId(render(), id), "on_click")({ click_count: 1 }, kit.fakeCx());
};

test("a right press never reaches a click's action, even when the button is held past the guard", async () => {
  for (const click of ["go", "card"]) {
    fixture();
    await withClock(Date.now(), async (clock) => {
      const { render } = await mount({ view: "both", click });
      rightPress(render(), "blip:t1");
      clock.now += 2000;
      // Should the kit report the right button's release as a click, it does nothing.
      press(render(), "blip:t1");
      assert.deepEqual(host.actions, [], `${click}: no agent.focus`);
      assert.equal(host.overlays.length, 1, `${click}: exactly one card`);
      clock.now += 2000;
      leftClick(render, "blip:t1");
      if (click === "go") assert.deepEqual(host.actions, [["run", "agent.focus", { terminal: "t1" }]]);
      else assert.equal(host.overlays.length, 2);
    });
  }
});

test("a key clears a right press: a later click acts again", async () => {
  fixture();
  await withClock(Date.now(), async (clock) => {
    const { render } = await mount({ view: "both", click: "go" });
    rightPress(render(), "blip:t1");
    clock.now += 1000;
    press(render(), "blip:t1", "enter");
    clock.now += 1000;
    press(render(), "blip:t1");
    assert.deepEqual(host.actions, [["run", "agent.focus", { terminal: "t1" }], ["run", "agent.focus", { terminal: "t1" }]]);
  });
});

test("a press counts for its own agent's click within a second; otherwise the card has no at", async () => {
  fixture();
  await withClock(Date.now(), async (clock) => {
    const { view, render } = await mount({ view: "both" });
    kit.handlerOf(kit.byId(render(), "blip:t1"), "on_mouse_down")({ button: "left", position: { x: 9, y: 9 } }, kit.fakeCx());
    press(render(), "blip:t2");
    assert.equal("at" in host.overlays.at(-1), false, "another agent's press");
    kit.handlerOf(kit.byId(render(), "blip:t1"), "on_mouse_down")({ button: "left", position: { x: 9, y: 9 } }, kit.fakeCx());
    clock.now += 1500;
    view.last = {};
    press(render(), "blip:t1");
    assert.equal("at" in host.overlays.at(-1), false, "a stale press");
  });
});

// The root's pointer move: `position` in the window, `local_position` in the copy's own box.
const moveIn = (tree, position, local) => kit.handlerOf(kit.byId(tree, "herdradar"), "on_mouse_move")(
  { position, local_position: local, bounds: { x: 0, y: 0, width: 1, height: 1 } }, kit.fakeCx());

test("with the mod in a column and in a tab, a card opens in the copy that was clicked", async () => {
  fixture();
  const column = await mount({ view: "both" });
  const columnTree = column.render();
  const tab = await mount({ view: "both", large: true });
  const tabTree = tab.render();
  // The column sits at the window's right; the tab's box starts at (220, 30).
  moveIn(columnTree, { x: 1300, y: 200 }, { x: 60, y: 170 });
  moveIn(tabTree, { x: 400, y: 300 }, { x: 180, y: 270 });
  // A click in the tab opens where the press was, in the tab.
  const blip = kit.byId(tabTree, "blip:t1");
  kit.handlerOf(blip, "on_mouse_down")({ button: "left", position: { x: 333, y: 222 } }, kit.fakeCx());
  kit.handlerOf(blip, "on_click")({ click_count: 1 }, kit.fakeCx());
  assert.deepEqual(host.overlays.at(-1).at, { x: 333, y: 222 });
  // Enter in the tab opens beside the blip, from the tab's own origin.
  tab.view.last = {};
  kit.handlerOf(blip, "on_key_down")({ key: "enter" }, kit.fakeCx());
  const at = host.overlays.at(-1).at;
  assert.deepEqual(at, { x: 220 + inner(blip).left + inner(blip).w, y: 30 + inner(blip).top });
  assert.ok(at.x < 1240, "never at the column's place");
  // And Enter in the column opens from the column's origin.
  const columnBlip = kit.byId(columnTree, "blip:t1");
  kit.handlerOf(columnBlip, "on_key_down")({ key: "enter" }, kit.fakeCx());
  assert.ok(host.overlays.at(-1).at.x >= 1240, "the column's card opens in the column");
});

test("a card whose place is not known opens at Herdr's default (the pointer): no at", async () => {
  fixture();
  const { view, render } = await mount({ view: "both" });
  // A click with no press seen, and Enter before the pointer has moved over the copy.
  press(render(), "blip:t1");
  view.last = {};
  press(render(), "blip:t1", "enter");
  view.last = {};
  press(render(), "row:t2");
  assert.equal(host.overlays.length, 3);
  for (const o of host.overlays) assert.equal("at" in o, false);
});

// ---- slice names switch spaces ----

test("a slice's name is a control: a click or Enter selects that space", async () => {
  fixture();
  const { render, cx } = await mount({ view: "radar" });
  const handles = cx.handles;
  const tree = render();
  assert.equal(cx.handles, handles, "no handle made in render");
  const name = kit.byId(tree, "rim:s2");
  assert.equal(kit.handlerOf(name, "tooltip"), "go to api");
  assert.equal(kit.handlerOf(name, "accessibility_label"), "go to api");
  assert.ok(focusOf(name), "keyboard reachable");
  assert.ok(name.calls.some(([k]) => k === "tab_index"));
  const down = kit.fakeCx();
  kit.handlerOf(name, "on_mouse_down")({}, down);
  assert.equal(down.stopped, 1, "never drags");
  press(tree, "rim:s2");
  press(tree, "rim:s1", "enter");
  assert.deepEqual(host.actions, [["run", "space.select", { id: "s2" }], ["run", "space.select", { id: "s1" }]]);
  assert.equal(focusOf(kit.byId(render(), "rim:s2")), focusOf(name), "the same handle across renders");
});

test("a space with no agents has a clickable name", async () => {
  fixture();
  const tree = (await mount({ view: "radar" })).render();
  press(tree, "rim:s3");
  assert.deepEqual(host.actions, [["run", "space.select", { id: "s3" }]]);
});

test("a slice name cut short keeps the full name in its hover", async () => {
  fixture();
  host.spaces[2] = { id: "s3", name: "orchard-and-a-much-longer-name", tabs: [] };
  const name = kit.byId((await mount({ view: "radar" })).render(), "rim:s3");
  assert.ok(name, "named");
  assert.notEqual(kit.texts(name)[0], "orchard-and-a-much-longer-name", "cut short");
  assert.equal(kit.handlerOf(name, "tooltip"), "go to orchard-and-a-much-longer-name");
});

// ---- one space's rows collapse on the timeline ----

const GROUPS_KEY = "herdradar.timeline.groups";
// A space's row: its chevron, number and name, a folded space's track, and its marks.
const headingLine = (tree, space) => kit.byId(tree, `group:${space}`);
const rowIds = (tree) => kit.all(tree).map((n) => kit.idOf(n) ?? "").filter((id) => id.startsWith("row:"));

test("a space's chevron folds its rows into its row, which keeps its marks, by click and by Left and Right, and keeps it", async () => {
  fixture();
  const { view, render } = await mount({ view: "timeline" });
  let tree = render();
  assert.deepEqual(kit.texts(headingLine(tree, "s1")), ["▾", "W", "web", "1", "1"]);
  assert.equal(kit.handlerOf(kit.byId(tree, "fold:s1"), "tooltip"), "fold web");
  assert.deepEqual(rowIds(tree), ["row:t1", "row:t2", "row:t3", "row:t9", "row:t4"]);
  const cx = kit.fakeCx();
  kit.handlerOf(kit.byId(tree, "fold:s1"), "on_click")({}, cx);
  assert.equal(cx.notified, 1);
  assert.equal(host.storage.get(GROUPS_KEY), '["s1"]');
  tree = render();
  assert.deepEqual(kit.texts(headingLine(tree, "s1")), ["▸", "W", "web", "1", "1"]);
  assert.equal(kit.handlerOf(kit.byId(tree, "fold:s1"), "tooltip"), "unfold web");
  assert.deepEqual(rowIds(tree), ["row:t3", "row:t9", "row:t4"]);
  // A second activation straight after is the same one.
  kit.handlerOf(kit.byId(tree, "fold:s1"), "on_click")({}, cx);
  assert.equal(view.groups.has("s1"), true);
  kit.handlerOf(kit.byId(tree, "group:s2"), "on_key_down")({ key: "left" }, cx);
  tree = render();
  assert.deepEqual(kit.texts(headingLine(tree, "s2")), ["▸", "A", "api", "1"]);
  assert.equal(host.storage.get(GROUPS_KEY), '["s1","s2"]');
  assert.deepEqual(rowIds(tree), []);
  view.last = {};
  kit.handlerOf(kit.byId(tree, "fold:s1"), "on_click")({}, cx);
  assert.equal(host.storage.get(GROUPS_KEY), '["s2"]');
  assert.deepEqual(rowIds(render()), ["row:t1", "row:t2"]);
});

test("a space's row tracks a handle made outside render and keeps its press", async () => {
  fixture();
  const { render, cx } = await mount({ view: "timeline" });
  const handles = cx.handles;
  const tree = render();
  assert.equal(cx.handles, handles, "no handle made in render");
  const header = kit.byId(tree, "group:s2");
  assert.ok(focusOf(header), "keyboard reachable");
  assert.ok(header.calls.some(([k]) => k === "tab_index"));
  assert.notEqual(focusOf(header), focusOf(kit.byId(tree, "group:s1")));
  const down = kit.fakeCx();
  kit.handlerOf(header, "on_mouse_down")({}, down);
  assert.equal(down.stopped, 1);
  assert.equal(focusOf(kit.byId(render(), "group:s2")), focusOf(header), "the same handle across renders");
});

test("at 320 px a folded space's track lies under the timeline's track, and its marks stay whole", async () => {
  fixture();
  const { view, render } = await mount({ view: "timeline" });
  kit.handlerOf(kit.byId(render(), "herdradar"), "on_size_change")({ width: 320, height: 700 }, kit.fakeCx());
  kit.handlerOf(kit.byId(render(), "fold:s1"), "on_click")({}, kit.fakeCx());
  assert.ok(view.groups.has("s1"));
  const tree = render();
  const { w } = trackOf(tree);
  const [, track, marks] = kit.nodeOf(headingLine(tree, "s1")).kids.map(kit.nodeOf);
  assert.equal(callArg(track, "w"), w, "as wide as the rows' tracks");
  assert.deepEqual(kit.texts(marks), ["1", "1"]);
});

test("folded spaces come back from localStorage; one not there yet stays folded for when it comes", async () => {
  fixture();
  host.storage.set(GROUPS_KEY, '["later","s2"]');
  const { render, cx } = await mount({ view: "both" });
  assert.deepEqual(rowIds(render()), ["row:t1", "row:t2"]);
  kit.handlerOf(kit.byId(render(), "fold:s1"), "on_click")({}, kit.fakeCx());
  assert.equal(host.storage.get(GROUPS_KEY), '["later","s2","s1"]', "kept, not dropped");
  host.agents.push(agent("t5", "s4", "notes", "working", { space_name: "orchard" }));
  await cx.tick();
  assert.deepEqual(kit.texts(kit.byId(render(), "group:later") ?? kit.div()), []);
  host.agents.push(agent("t6", "later", "deploy", "blocked", { space_name: "ops" }));
  await cx.tick();
  assert.deepEqual(kit.texts(headingLine(render(), "later")), ["▸", "O", "ops", "1"]);
});

test("a localStorage that throws starts with every space open, and a chevron still folds", async () => {
  fixture();
  host.storageThrows = true;
  const { render } = await mount({ view: "timeline" });
  assert.equal(rowIds(render()).length, 5);
  kit.handlerOf(kit.byId(render(), "fold:s1"), "on_click")({}, kit.fakeCx());
  assert.deepEqual(rowIds(render()), ["row:t3", "row:t9", "row:t4"]);
});

test("with groupBy none there are no space headers to collapse", async () => {
  fixture();
  host.storage.set(GROUPS_KEY, '["s1"]');
  const tree = (await mount({ view: "timeline", groupBy: "none" })).render();
  assert.equal(kit.all(tree).filter((n) => (kit.idOf(n) ?? "").startsWith("group:")).length, 0);
  assert.equal(rowIds(tree).length, 5);
});

// ---- the pointer line and drag to zoom ----

// The track's place in the timeline, read from the axis drawn over it.
const trackOf = (tree) => {
  const axis = kit.byId(tree, "timeline-axis");
  return { left: callArg(axis, "ml"), w: callArg(axis, "w") };
};
const ROWS_Y = 60;
const on = (tree, name) => kit.handlerOf(kit.byId(tree, "timeline"), name);
const moveTo = (tree, col, cx = kit.fakeCx()) => {
  on(tree, "on_mouse_move")({ position: { x: 900 + col, y: 300 }, local_position: { x: trackOf(tree).left + col, y: ROWS_Y } }, cx);
  return cx;
};
const dragTo = (tree, col, held = true, cx = kit.fakeCx()) => {
  on(tree, "on_window_mouse_move")({
    position: { x: 900 + col, y: 300 }, local_position: { x: trackOf(tree).left + col, y: ROWS_Y }, ...(held ? { pressed_button: "left" } : {}),
  }, cx);
  return cx;
};
const release = (tree, cx = kit.fakeCx()) => {
  on(tree, "on_window_mouse_up")({ button: "left", click_count: 1, position: { x: 0, y: 0 } }, cx);
  return cx;
};
const rowPress = (tree, id) => kit.handlerOf(kit.byId(tree, id), "on_mouse_down")({ button: "left", click_count: 1, position: { x: 950, y: 300 } }, kit.fakeCx());
const rowClick = (tree, id) => kit.handlerOf(kit.byId(tree, id), "on_click")({ click_count: 1 }, kit.fakeCx());
// The pointer's line, when the box that holds the rows and the line is drawn.
const lineOf = (tree) => {
  const first = kit.nodeOf(kit.byId(tree, "timeline-rows")).kids.map(kit.nodeOf)[0];
  if (!first.calls.some(([k]) => k === "relative")) return null;
  return kit.all(first.kids.map(kit.nodeOf).at(-1)).find((n) => callArg(n, "w") === 1) ?? null;
};
const FROZEN = () => Math.floor(Date.now() / 60000) * 60000;

test("a move over the track shows the line and the time; the same column again does not notify; leaving removes it", async () => {
  fixture();
  await withClock(FROZEN(), async () => {
    const { render } = await mount({ view: "timeline", window: "1h" });
    const before = kit.notifyViolations().length;
    let tree = render();
    assert.equal(lineOf(tree), null, "no line before the pointer comes");
    const cx = moveTo(tree, 30);
    assert.equal(cx.notified, 1);
    tree = render();
    const { w } = trackOf(tree);
    const line = lineOf(tree);
    assert.deepEqual([callArg(line, "left"), callArg(line, "bg")], [30, SENTINELS.muted]);
    const { pointerLabel, timeAt, windowStart } = await import("../mods/herdradar/timeline.js");
    const from = windowStart("1h", Date.now());
    assert.ok(kit.texts(kit.byId(tree, "timeline-axis")).includes(pointerLabel(timeAt(30 / w, from, Date.now()), Date.now() - from)));
    moveTo(tree, 30, cx);
    on(tree, "on_mouse_move")({ position: { x: 0, y: 0 }, local_position: { x: trackOf(tree).left + 30.2, y: ROWS_Y + 20 } }, cx);
    assert.equal(cx.notified, 1, "same column: no redraw");
    moveTo(tree, 31, cx);
    assert.equal(cx.notified, 2);
    on(render(), "on_hover")(false, cx);
    assert.equal(cx.notified, 3);
    tree = render();
    assert.equal(lineOf(tree), null, "gone when the pointer leaves");
    on(tree, "on_mouse_move")({ position: { x: 0, y: 0 }, local_position: { x: 4, y: ROWS_Y } }, cx);
    assert.equal(cx.notified, 3, "the name column is not the track");
    assert.equal(kit.notifyViolations().length, before);
  });
});

test("press, move 3 px, release: an ordinary click; the row's action runs once and nothing zooms", async () => {
  fixture();
  const { view, render } = await mount({ view: "timeline", window: "1h", click: "go" });
  let tree = render();
  moveTo(tree, 30);
  tree = render();
  rowPress(tree, "row:t1");
  const cx = dragTo(tree, 33);
  assert.equal(cx.notified, 0, "not a drag yet: nothing to draw");
  release(tree);
  rowClick(render(), "row:t1");
  assert.deepEqual(host.actions, [["run", "agent.focus", { terminal: "t1" }]]);
  assert.equal(view.zoom, null);
  assert.equal(kit.byId(render(), "zoom-out"), null);
});

test("press, move 40 px, release: the timeline shows the dragged stretch, the row does nothing, zoom out shows", async () => {
  for (const clickFirst of [false, true]) {
    fixture();
    await withClock(FROZEN(), async () => {
      const { view, render } = await mount({ view: "timeline", window: "1h", click: "go" });
      let tree = render();
      moveTo(tree, 30);
      tree = render();
      const { w } = trackOf(tree);
      rowPress(tree, "row:t1");
      dragTo(tree, 50);
      const cx = dragTo(tree, 70);
      assert.equal(cx.notified, 1, "the band is drawn");
      tree = render();
      assert.ok(kit.all(kit.byId(tree, "timeline-rows")).some((n) => callArg(n, "bg") === `${SENTINELS.accent}33`), "a band");
      // The kit may deliver the row's click before or after the window's release.
      if (clickFirst) rowClick(tree, "row:t1");
      const up = release(tree);
      assert.equal(up.notified, 1);
      if (!clickFirst) rowClick(render(), "row:t1");
      assert.deepEqual(host.actions, [], "no row action after a drag");
      assert.equal(host.overlays.length, 0);
      const { timeAt, windowStart } = await import("../mods/herdradar/timeline.js");
      const from = windowStart("1h", Date.now()), to = Date.now();
      assert.deepEqual(view.zoom, { from: timeAt(30 / w, from, to), to: timeAt(70 / w, from, to) });
      tree = render();
      assert.ok(kit.byId(tree, "zoom-out"));
      assert.equal(kit.byId(tree, "window:1h"), null, "no window buttons while zoomed");
    });
  }
});

test("zoomed, the timeline lays out the stretch with no now line; another drag zooms further in", async () => {
  fixture();
  await withClock(FROZEN(), async () => {
    const { view, render } = await mount({ view: "timeline", window: "today" });
    const from = Date.now() - 30 * 60000;
    view.zoom = { from, to: Date.now() - 10 * 60000 };
    let tree = render();
    const accentLines = kit.all(kit.nodeOf(kit.byId(tree, "row:t1")).kids[1]).filter((n) => callArg(n, "bg") === SENTINELS.accent);
    assert.equal(accentLines.length, 0, "now is not in the stretch");
    const { w } = trackOf(tree);
    moveTo(tree, 0);
    tree = render();
    rowPress(tree, "row:t1");
    dragTo(tree, Math.round(w / 2));
    release(tree);
    assert.equal(view.zoom.from, from);
    assert.ok(Math.abs(view.zoom.to - (from + 10 * 60000)) <= 20 * 60000 / w, "half of the stretch shown");
  });
});

test("zoom out goes back to the window, as a change of window would; zoom out is a control with a handle made in init", async () => {
  fixture();
  const { view, render, cx: mountCx } = await mount({ view: "timeline", window: "1h" });
  view.zoom = { from: Date.now() - 20 * 60000, to: Date.now() - 10 * 60000 };
  const tree = render();
  const zoom = kit.byId(tree, "zoom-out");
  assert.equal(kit.handlerOf(zoom, "tooltip"), "back to 1 h");
  const handle = focusOf(zoom);
  assert.ok(handle, "keyboard reachable");
  await mountCx.tick();
  assert.equal(focusOf(kit.byId(render(), "zoom-out")), handle, "the same handle across renders");
  const press = kit.fakeCx();
  kit.handlerOf(zoom, "on_mouse_down")({}, press);
  assert.equal(press.stopped, 1, "keeps its press");
  const cx = kit.fakeCx();
  kit.handlerOf(zoom, "on_click")({}, cx);
  assert.equal(view.zoom, null);
  assert.equal(cx.notified, 1);
  assert.equal(kit.byId(render(), "zoom-out"), null);
  view.zoom = { from: Date.now() - 20 * 60000, to: Date.now() - 10 * 60000 };
  kit.handlerOf(kit.byId(render(), "zoom-out"), "on_key_down")({ key: "enter", keystroke: "enter" }, kit.fakeCx());
  assert.equal(view.zoom, null, "Enter too");
  for (const id of ["1h", "today"]) {
    view.zoom = { from: Date.now() - 20 * 60000, to: Date.now() - 10 * 60000 };
    assert.equal(kit.byId(render(), `window:${id}`), null, "no window buttons while zoomed");
    view.switchWindow(id, kit.fakeCx());
    assert.equal(view.zoom, null, id);
    assert.equal(view.window, id);
  }
});

test("a wobbling click: a drag across less than a minute zooms nothing, and the row's click still happens once", async () => {
  for (const clickFirst of [false, true]) {
    fixture();
    const { view, render } = await mount({ view: "timeline", window: "1h", click: "go" });
    kit.handlerOf(kit.byId(render(), "herdradar"), "on_size_change")({ width: 600, height: 700 }, kit.fakeCx());
    let tree = render();
    const { w } = trackOf(tree);
    assert.ok((5 / w) * 3600000 < 60000, "5 px is under a minute on this track");
    moveTo(tree, 30);
    tree = render();
    rowPress(tree, "row:t1");
    dragTo(tree, 35);
    if (clickFirst) rowClick(render(), "row:t1");
    release(tree);
    if (!clickFirst) rowClick(render(), "row:t1");
    assert.equal(view.zoom, null);
    assert.deepEqual(host.actions, [["run", "agent.focus", { terminal: "t1" }]]);
  }
});

test("a move in the window with no drag in progress neither notifies nor changes anything", async () => {
  fixture();
  const { view, render } = await mount({ view: "timeline", window: "1h" });
  const tree = render();
  const before = JSON.stringify([view.pointer, view.drag, view.zoom, view.press]);
  for (const held of [true, false]) assert.equal(dragTo(tree, 50, held).notified, 0);
  assert.equal(release(tree).notified, 0);
  assert.equal(JSON.stringify([view.pointer, view.drag, view.zoom, view.press]), before);
});

test("at a Herdr zoom of 1.5 the size is divided by it, so the drawing fits the copy", async () => {
  fixture();
  host.settings = { zoom: 1.5 };
  const { view, render } = await mount({ view: "both", window: "1h" });
  const cx = kit.fakeCx();
  kit.handlerOf(kit.byId(render(), "herdradar"), "on_size_change")({ width: 540, height: 1080 }, cx);
  assert.deepEqual(view.size, { width: 360, height: 720 });
  assert.equal(cx.notified, 1);
  const tree = render();
  assert.equal(callArg(kit.byId(tree, "timeline"), "w"), 360);
  assert.equal(callArg(kit.byId(tree, "radar"), "w"), Math.floor(Math.min(360, (720 - 22) * 0.6)));
  kit.handlerOf(kit.byId(tree, "herdradar"), "on_size_change")({ width: 540, height: 1080 }, cx);
  assert.equal(cx.notified, 1, "the same size again: no redraw");
});

test("at a Herdr zoom of 1.5 the line and the picked stretch sit under the pointer", async () => {
  fixture();
  host.settings = { zoom: 1.5 };
  const { view, render } = await mount({ view: "timeline", window: "1h" });
  let tree = render();
  const { left } = trackOf(tree);
  on(tree, "on_mouse_move")({ position: { x: 0, y: 0 }, local_position: { x: (left + 30) * 1.5, y: ROWS_Y * 1.5 } }, kit.fakeCx());
  assert.equal(view.pointer, 30);
  tree = render();
  assert.equal(callArg(lineOf(tree), "left"), 30);
  rowPress(tree, "row:t1");
  on(tree, "on_window_mouse_move")({ position: { x: 0, y: 0 }, local_position: { x: (left + 90) * 1.5, y: 0 }, pressed_button: "left" }, kit.fakeCx());
  assert.deepEqual([view.drag.start, view.drag.end], [30, 90]);
});

test("a zoom dragged from the left edge of the window survives the next sample", async () => {
  fixture();
  const { view, render, cx } = await mount({ view: "timeline", window: "1h" });
  let tree = render();
  moveTo(tree, 0);
  tree = render();
  rowPress(tree, "row:t1");
  const held = dragTo(tree, 40);
  release(tree, held);
  await held.settle();
  assert.ok(view.zoom, "zoomed from column 0");
  await new Promise((r) => setTimeout(r, 20));
  await cx.tick();
  assert.ok(view.zoom, "the window slid past its start, not past the whole stretch");
});

test("a zoom the window has slid past is dropped at the next sample; one still inside stays", async () => {
  fixture();
  const { view, cx } = await mount({ view: "timeline", window: "1h" });
  view.zoom = { from: Date.now() - 30 * 60000, to: Date.now() - 20 * 60000 };
  await cx.tick();
  assert.ok(view.zoom, "still inside the hour");
  view.zoom = { from: Date.now() - 70 * 60000, to: Date.now() - 50 * 60000 };
  await cx.tick();
  assert.ok(view.zoom, "starts before the hour but ends inside it");
  view.zoom = { from: Date.now() - 70 * 60000, to: Date.now() - 61 * 60000 };
  await cx.tick();
  assert.equal(view.zoom, null, "wholly older than the hour");
});

test("the picture is worked out once per change: a pointer move and an unchanged sample reuse it; a change seen by a sample, a window, a fold and a size change do not", async () => {
  fixture();
  const { view, render, cx } = await mount({ view: "both", window: "1h" });
  let tree = render();
  const pic = view.pic;
  const model = [...pic.parts.entries()].find(([k]) => k.startsWith("timeline:"))[1];
  moveTo(tree, 30);
  tree = render();
  moveTo(tree, 31);
  tree = render();
  assert.equal(view.pic, pic, "the same picture");
  assert.equal([...view.pic.parts.entries()].find(([k]) => k.startsWith("timeline:"))[1], model, "the same timeline model");
  await cx.tick();
  assert.equal(view.pic, pic, "a sample that saw no change");
  const changes = [
    ["a sample that saw a change", async () => {
      host.agents[2] = agent("t3", "s2", "deploy", "blocked");
      await cx.tick();
    }],
    ["a window click", async () => kit.handlerOf(kit.byId(render(), "window:today"), "on_click")({}, kit.fakeCx())],
    ["a fold", async () => kit.handlerOf(kit.byId(render(), "fold:s1"), "on_click")({}, kit.fakeCx())],
    ["a size change", async () => kit.handlerOf(kit.byId(render(), "herdradar"), "on_size_change")({ width: 420, height: 700 }, kit.fakeCx())],
  ];
  for (const [what, change] of changes) {
    const before = view.pic;
    await change();
    render();
    assert.notEqual(view.pic, before, what);
  }
});

test("a drag from the axis zooms too, and it keeps its press; a release outside the window drops it", async () => {
  fixture();
  const { view, render } = await mount({ view: "timeline", window: "1h" });
  const tree = render();
  const { left } = trackOf(tree);
  const press = kit.fakeCx();
  on(tree, "on_mouse_down")({ button: "left", click_count: 1, position: { x: 0, y: 0 }, local_position: { x: left + 10, y: 30 } }, press);
  assert.equal(press.stopped, 1);
  dragTo(tree, 60);
  const gone = dragTo(tree, 80, false);
  assert.equal(gone.notified, 1, "the band goes");
  assert.equal(view.drag, null);
  release(tree);
  assert.equal(view.zoom, null);
  on(tree, "on_mouse_down")({ button: "left", click_count: 1, position: { x: 0, y: 0 }, local_position: { x: left + 10, y: 30 } }, kit.fakeCx());
  dragTo(tree, 60);
  release(tree);
  assert.ok(view.zoom, "zoomed from the axis");
});

test("a drag from a space's row zooms, and neither folds nor goes; a plain click there goes to the space", async () => {
  fixture();
  const { view, render } = await mount({ view: "timeline", window: "1h" });
  const tree = render();
  const heading = kit.byId(tree, "group:s1");
  moveTo(tree, 10);
  kit.handlerOf(heading, "on_mouse_down")({ position: { x: 1, y: 1 } }, kit.fakeCx());
  dragTo(tree, 60);
  release(tree);
  kit.handlerOf(heading, "on_click")({}, kit.fakeCx());
  assert.ok(view.zoom, "zoomed from the space's row");
  assert.deepEqual([view.groups.size, host.storage.get(GROUPS_KEY), host.actions], [0, undefined, []], "nothing folded, nowhere gone");
  kit.handlerOf(heading, "on_mouse_down")({ position: { x: 1, y: 1 } }, kit.fakeCx());
  release(tree);
  kit.handlerOf(heading, "on_click")({}, kit.fakeCx());
  assert.deepEqual(host.actions, [["run", "space.select", { id: "s1" }]], "a plain click goes");
});

test("zooming never starts a load, and the radar is not affected", async () => {
  fixture();
  const { view, render } = await mount({ view: "both", window: "1h" });
  const loadedAt = view.loadedAt;
  const radarBefore = shape(kit.byId(render(), "radar"));
  let tree = render();
  moveTo(tree, 10);
  tree = render();
  rowPress(tree, "row:t2");
  const cx = dragTo(tree, 80);
  release(tree, cx);
  await cx.settle();
  assert.ok(view.zoom);
  assert.equal(view.loadedAt, loadedAt);
  assert.equal(view.busy, false);
  assert.equal(shape(kit.byId(render(), "radar")), radarBefore);
});

test("with the line and a band showing: no notify in render, no handler on a bare svg, rows keep their hovers and clicks", async () => {
  fixture();
  const { view, render } = await mount({ view: "both", window: "1h" });
  const before = kit.notifyViolations().length;
  moveTo(render(), 40);
  view.drag = { start: 10, end: 40, moved: true, row: false };
  const tree = render();
  assert.ok(lineOf(tree));
  assert.equal(kit.notifyViolations().length, before);
  for (const n of kit.all(tree).filter((x) => x.kind === "svg")) {
    for (const [name] of n.calls) assert.doesNotMatch(name, /^on_|^tooltip$|^hover$/);
  }
  view.drag = null;
  assert.match(kit.handlerOf(kit.byId(tree, "bar:t1:0"), "tooltip"), /^(not recorded|blocked) · /);
  assert.ok(kit.handlerOf(kit.byId(tree, "row:t1"), "hover"));
  leftClick(render, "row:t1");
  assert.equal(host.overlays.at(-1).props.agent, "t1", "a click without a drag opens the card");
  downOf(kit.byId(render(), "row:t3"), "right")({ button: "right", click_count: 1, position: { x: 1, y: 2 } }, kit.fakeCx());
  assert.equal(host.overlays.at(-1).props.agent, "t3", "a right press still opens the card");
});

test("collapsed, the timeline has no pointer line and no drag", async () => {
  fixture();
  const { view, render } = await mount({ view: "timeline" });
  moveTo(render(), 40);
  kit.handlerOf(kit.byId(render(), "timeline-toggle"), "on_click")({}, kit.fakeCx());
  const root = kit.byId(render(), "timeline");
  assert.equal(root.calls.some(([k]) => /^on_/.test(k)), false);
  assert.equal(view.pointer, null, "a pointer from before is forgotten");
});

// ---- a restarted agent keeps its row ----

// t1 ("login" in web, claude) was restarted: its earlier terminal t8 worked 50 to 40 minutes ago.
function restartedFixture() {
  fixture();
  const now = Date.now();
  const st = (ts, from, to) => ({ v: 1, t: "st", ts, k: "t8", space: "web", tab: "login", app: "claude", sub: false, from, to });
  fs.mkdirSync(historyDir(), { recursive: true });
  for (const l of [{ v: 1, t: "start", ts: now - 50 * MIN }, st(now - 50 * MIN, null, "working"), st(now - 40 * MIN, "working", null)]) {
    fs.appendFileSync(`${historyDir()}/${new Date(l.ts).toISOString().slice(0, 10)}.jsonl`, JSON.stringify(l) + "\n");
  }
}
// A row's bar hovers: the pointer on each painted bar in turn, its hover read from the box over it.
const barTips = (render, key) => barsOf(render(), key).map((b) => {
  const tree = render();
  moveTo(tree, Math.floor((b.x0 + b.x1) / 2));
  const box = kit.all(kit.byId(render(), `row:${key}`)).find((n) => /^bar:/.test(kit.idOf(n) ?? ""));
  return box && kit.handlerOf(box, "tooltip");
});

test("a restarted agent's row shows its earlier terminal's bars; no row for the gone terminal", async () => {
  restartedFixture();
  const { render, cx } = await mount({ view: "timeline", window: "1h" });
  await cx.tick();
  const tips = barTips(render, "t1");
  assert.ok(tips.some((tip) => /^working · /.test(tip)), `earlier bars in ${tips}`);
  assert.ok(tips.some((tip) => /^not recorded · /.test(tip)), "the time between is a gap");
  assert.equal(kit.byId(render(), "row:t8"), null);
});

test("a restarted agent: the stitching is part of the picture's timeline, and a pointer move computes nothing", async () => {
  restartedFixture();
  const { view, render, cx } = await mount({ view: "timeline", window: "1h" });
  await cx.tick();
  let tree = render();
  const pic = view.pic;
  const timelineOf = (p) => [...p.parts.entries()].find(([k]) => k.startsWith("timeline:"))[1];
  const model = timelineOf(pic);
  assert.ok(model.groups.flatMap((g) => g.rows).find((r) => r.key === "t1").bars.some((b) => b.status === "working"));
  moveTo(tree, 30);
  tree = render();
  assert.equal(view.pic, pic, "the same picture");
  assert.equal(timelineOf(view.pic), model, "the same timeline model");
});

// ---- closed agents keep a row ----

// Besides the fixture: t7 ("review" in web) worked 30 to 20 minutes ago and went; t6 ("notes"
// in a space no live agent is in, "lab") was idle 25 to 15 minutes ago and went.
function closedFixture() {
  fixture();
  const now = Date.now();
  const st = (ts, k, space, tab, from, to) => ({ v: 1, t: "st", ts, k, space, tab, app: "claude", sub: false, from, to });
  fs.mkdirSync(historyDir(), { recursive: true });
  const lines = [{ v: 1, t: "start", ts: now - 30 * MIN }, st(now - 30 * MIN, "t7", "web", "review", null, "working"),
    st(now - 25 * MIN, "t6", "lab", "notes", null, "idle"), st(now - 20 * MIN, "t7", "web", "review", "working", null),
    st(now - 15 * MIN, "t6", "lab", "notes", "idle", null)];
  for (const l of lines) fs.appendFileSync(`${historyDir()}/${new Date(l.ts).toISOString().slice(0, 10)}.jsonl`, JSON.stringify(l) + "\n");
}

test("a closed agent's row: after its space's live rows, its name muted, hovered, and no control", async () => {
  closedFixture();
  const { render, cx } = await mount({ view: "timeline", window: "1h" });
  await cx.tick();
  const tree = render();
  assert.deepEqual(rowIds(tree), ["row:t1", "row:t2", "row:t7", "row:t3", "row:t9", "row:t4", "row:t6"]);
  const name = kit.byId(tree, "closed:t7");
  assert.match(kit.handlerOf(name, "tooltip"), /^review · closed 2[01]m ago$/);
  assert.ok(name.calls.some(([k, a]) => k === "text_color" && a[0] === SENTINELS.muted) || kit.all(name).some((n) => n.calls.some(([k, a]) => k === "text_color" && a[0] === SENTINELS.muted)));
  for (const n of [kit.byId(tree, "row:t7"), ...kit.all(name)]) {
    for (const [k] of n.calls) assert.doesNotMatch(k, /^on_|^tab_index$|^track_focus$|^hover$|^cursor/, `${kit.idOf(n)} ${k}`);
  }
  assert.ok(barTips(render, "t7").some((tip) => /^working · /.test(tip)), "its bars hover as a live row's");
  // A space with only closed agents: a plain heading, no control.
  assert.ok(kit.texts(kit.byId(tree, "timeline-rows")).includes("lab"));
  assert.equal(kit.byId(tree, "group:"), null);
});

test("closed agents are counted nowhere: radar, centre, summaries, order and folded spaces stay live-only", async () => {
  fixture();
  const plain = await mount({ view: "both", window: "1h", showIdle: true });
  await plain.cx.tick();
  const before = { tree: plain.render(), order: plain.view.pic.order, sent: host.agentOrders.at(-1) };
  closedFixture();
  const { view, render, cx } = await mount({ view: "both", window: "1h", showIdle: true });
  await cx.tick();
  const tree = render();
  assert.ok(kit.byId(tree, "row:t7"));
  const blips = (t) => kit.all(t).map((n) => kit.idOf(n) ?? "").filter((id) => id.startsWith("blip:"));
  assert.deepEqual(blips(tree), blips(before.tree));
  assert.equal(kit.handlerOf(kit.byId(tree, "radar-centre"), "tooltip"), kit.handlerOf(kit.byId(before.tree, "radar-centre"), "tooltip"));
  assert.deepEqual(view.pic.order, before.order);
  assert.deepEqual(host.agentOrders.at(-1), before.sent);
  kit.handlerOf(kit.byId(tree, "fold:s1"), "on_click")({}, kit.fakeCx());
  let folded = render();
  assert.deepEqual(kit.texts(headingLine(folded, "s1")), ["▸", "W", "web", "1", "1"]);
  assert.equal(kit.byId(folded, "row:t7"), null, "a folded space hides its closed rows");
  kit.handlerOf(toggleOf(folded), "on_click")({}, kit.fakeCx());
  folded = render();
  assert.deepEqual(kit.texts(kit.byId(folded, "timeline")), ["▸", "timeline", "2 blocked · 1 done"]);
});

test("closed rows are part of the picture's timeline: a pointer move computes nothing", async () => {
  closedFixture();
  const { view, render, cx } = await mount({ view: "timeline", window: "1h" });
  await cx.tick();
  const tree = render();
  const pic = view.pic;
  const timelineOf = (p) => [...p.parts.entries()].find(([k]) => k.startsWith("timeline:"))[1];
  const model = timelineOf(pic);
  assert.ok(model.groups.flatMap((g) => g.rows).some((r) => r.key === "t7" && r.closed));
  moveTo(tree, 30);
  render();
  assert.equal(view.pic, pic, "the same picture");
  assert.equal(timelineOf(view.pic), model, "the same timeline model");
});

test("a closed name that widens the name column costs no second layout: the lines are read as often as with a short one", async () => {
  // The lines one picture reads, with t7 named `tab`: the picture is worked out again on a size change.
  const readsWith = async (tab) => {
    closedFixture();
    // Every day file the fixture wrote (its lines are an hour back, so they may fall in yesterday's).
    for (const f of fs.readdirSync(historyDir()).filter((f) => f.endsWith(".jsonl"))) {
      const file = `${historyDir()}/${f}`;
      fs.writeFileSync(file, fs.readFileSync(file, "utf8").replaceAll('"tab":"review"', `"tab":"${tab}"`));
    }
    const { view, render, cx } = await mount({ view: "timeline", window: "1h" });
    await cx.tick();
    render();
    const lines = view.history();
    let reads = 0;
    const counted = new Proxy(lines, {
      get(target, prop, receiver) {
        if (typeof prop === "string" && /^\d+$/.test(prop)) reads++;
        return Reflect.get(target, prop, receiver);
      },
    });
    view.history = () => counted;
    kit.handlerOf(kit.byId(render(), "herdradar"), "on_size_change")({ width: 400, height: 700 }, kit.fakeCx());
    const tree = render();
    assert.ok(kit.byId(tree, "row:t7"));
    return { reads, n: lines.length, tree };
  };
  const short = await readsWith("rv");
  const long = await readsWith("a closed agent with a much longer name");
  assert.equal(long.n, short.n);
  assert.ok(trackOf(long.tree).left > trackOf(short.tree).left, "the long name widens the name column");
  assert.equal(long.reads, short.reads);
});

test("a press on a closed row's track starts the timeline's own drag", async () => {
  closedFixture();
  const { view, render, cx } = await mount({ view: "timeline", window: "1h" });
  await cx.tick();
  const tree = render();
  moveTo(tree, 30);
  on(render(), "on_mouse_down")({ button: "left", position: { x: 930, y: 300 }, local_position: { x: trackOf(tree).left + 30, y: ROWS_Y } }, kit.fakeCx());
  assert.deepEqual(view.drag, { start: 30, end: 30, moved: false, row: false });
});

// ---- after you were away ----

const SEEN_KEY = "herdradar.away.seen";
const STRIP_KEY = "herdradar.away.strip";
const awayOf = (tree) => kit.byId(tree, "away");
const { AWAY_SPARE_PX, AWAY_FIT_SCALE } = await import("../mods/herdradar/main.js");
// The pill holding the line's body and its dismiss control, and that control.
const pillOf = (tree) => kit.byId(tree, "away-pill");
const dismissOf = (tree) => kit.byId(tree, "away:dismiss");
// The line's text as read: its parts and separators, each its own node, joined.
const lineText = (away) => kit.texts(away).join("");
// Early in a UTC day and on a whole minute, so a run never crosses a midnight.
const DAY_START = () => Math.floor(Date.now() / 86400000) * 86400000 + 3 * 3600000;

// Herdr in front, then not for `minutes` (one sample a minute, recording on), during which t1
// (login, blocked) is done and t3 (deploy, working) becomes blocked unless `change` is false; then
// in front again.
async function goAway(clock, copy, minutes, { active = () => (host.window.active = false), change = true } = {}) {
  await copy.cx.tick();
  active();
  for (let i = 0; i < minutes; i++) {
    clock.now += MIN;
    if (i === 2 && change) {
      host.agents[0] = agent("t1", "s1", "login", "done");
      host.agents[2] = agent("t3", "s2", "deploy", "blocked");
    }
    await copy.cx.tick();
  }
  host.window = { ...host.window, active: true };
  clock.now += MIN;
  await copy.cx.tick();
}

test("away 10 minutes or more: one line in the tab row says what changed; under 10 minutes nothing", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const start = clock.now;
    const copy = await mount({ view: "both", window: "1h" });
    await copy.cx.tick();
    host.window.active = false;
    clock.now += 8 * MIN;
    await copy.cx.tick();
    host.window.active = true;
    clock.now += MIN;
    await copy.cx.tick();
    assert.equal(awayOf(copy.render()), null, "9 minutes is no away");
    assert.equal(host.storage.has(STRIP_KEY), false);
    await goAway(clock, copy, 10);
    const tree = copy.render();
    const away = awayOf(tree);
    assert.ok(away, "a line after 11 minutes");
    assert.deepEqual([lineText(away)], ["away 11m · 1 blocked · 1 done"]);
    const tip = kit.handlerOf(away, "tooltip");
    assert.equal(tip, "away 11m · deploy blocked · login done · show on the timeline");
    assert.equal(callArg(away, "accessibility_label"), tip);
    // In the tab row, left of the button: nothing gets taller and the radar does not move.
    const row = kit.byId(tree, "expand");
    assert.deepEqual(kit.nodeOf(row).kids.map((k) => kit.idOf(kit.nodeOf(k))), ["away-pill", "expand:tab"]);
    assert.equal(callArg(row, "h"), 22);
    assert.equal(kit.all(away).some((n) => n.kind === "svg"), false, "no clock: the timeline's own is right under it");
    assert.deepEqual(JSON.parse(host.storage.get(STRIP_KEY)), { left: start + 9 * MIN, back: clock.now });
  });
});

test("nothing that matters changed: the line says nothing new, and still goes 15 minutes after the return", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await copy.cx.tick();
    host.window.active = false;
    for (let i = 0; i < 12; i++) {
      clock.now += MIN;
      if (i === 2) host.agents[3] = agent("t4", "s2", "docs", "working");
      await copy.cx.tick();
    }
    host.window.active = true;
    clock.now += MIN;
    await copy.cx.tick();
    assert.ok(host.storage.has(STRIP_KEY), "the away is kept");
    const tree = copy.render();
    const away = awayOf(tree);
    assert.deepEqual([lineText(away)], ["away 13m · nothing new"], "idle to working asks nothing");
    assert.equal(kit.handlerOf(away, "tooltip"), "away 13m · nothing new · show on the timeline");
    assert.deepEqual(kit.nodeOf(kit.byId(tree, "expand")).kids.map((k) => kit.idOf(kit.nodeOf(k))), ["away-pill", "expand:tab"]);
    for (let i = 0; i < 14; i++) {
      clock.now += MIN;
      await copy.cx.tick();
    }
    assert.ok(awayOf(copy.render()), "14 minutes after");
    clock.now += MIN;
    await copy.cx.tick();
    assert.equal(awayOf(copy.render()), null, "15 minutes after");
  });
});

test("a click or Enter on the line zooms the timeline to the away and expands it, once; the line stays and names the stretch", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "both", window: "1h" });
    const left = clock.now;
    await goAway(clock, copy, 12);
    const back = clock.now;
    kit.handlerOf(kit.byId(copy.render(), "timeline-toggle"), "on_click")({}, kit.fakeCx());
    assert.equal(copy.view.collapsed, true);
    copy.view.last = {};
    let tree = copy.render();
    const away = awayOf(tree);
    assert.equal(focusOf(away), copy.view.awayFocus, "a handle made in init");
    assert.equal(callArg(pillOf(tree), "bg"), SENTINELS.surface, "resting");
    const stop = kit.fakeCx();
    kit.handlerOf(away, "on_mouse_down")({}, stop);
    assert.equal(stop.stopped, 1, "it stops its own press");
    const cx = kit.fakeCx();
    kit.handlerOf(away, "on_click")({}, cx);
    kit.handlerOf(away, "on_key_down")({ key: "enter" }, cx);
    assert.equal(cx.notified, 1, "a key that also clicks acts once");
    assert.deepEqual(copy.view.zoom, { from: left, to: back });
    assert.equal(copy.view.collapsed, false);
    assert.equal(host.storage.has("herdradar.timeline.collapsed"), false);
    assert.ok(host.storage.has(STRIP_KEY), "the line is kept");
    tree = copy.render();
    const showing = awayOf(tree);
    const head = showingHead({ left, back }, clock.now);
    assert.match(head, /^showing \d\d:\d\d–\d\d:\d\d$/);
    assert.deepEqual([lineText(showing)], [`${head} · 1 blocked · 1 done`]);
    assert.equal(kit.handlerOf(showing, "tooltip"), `${head} · deploy blocked · login done · back to 1 h`);
    assert.equal(callArg(showing, "accessibility_label"), kit.handlerOf(showing, "tooltip"));
    // The selected look: the background the shown window's button and the way back use.
    assert.equal(callArg(pillOf(tree), "bg"), SENTINELS.selected);
    assert.deepEqual(kit.texts(kit.byId(tree, "zoom-out")), ["back to 1 h"]);
    // The axis names the stretch's start and end, as the line does.
    const axis = kit.texts(kit.byId(tree, "timeline-axis"));
    const [from, to] = head.slice("showing ".length).split("–");
    assert.ok(axis.includes(from) && axis.includes(to), axis.join(","));
    // The zoom stays while the window still reaches it, and so does the line.
    clock.now += 5 * MIN;
    await copy.cx.tick();
    assert.deepEqual(copy.view.zoom, { from: left, to: back });
    assert.ok(awayOf(copy.render()));
  });
});

test("a second click on the showing line goes back to the window, as the way back does, and the line rests again", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await goAway(clock, copy, 12);
    kit.handlerOf(awayOf(copy.render()), "on_click")({}, kit.fakeCx());
    assert.ok(copy.view.zoom);
    copy.view.last = {};
    const cx = kit.fakeCx();
    kit.handlerOf(awayOf(copy.render()), "on_click")({}, cx);
    assert.equal(cx.notified, 1);
    assert.equal(copy.view.zoom, null, "the window again");
    const tree = copy.render();
    assert.deepEqual([lineText(awayOf(tree))], ["away 13m · 1 blocked · 1 done"]);
    assert.equal(kit.handlerOf(awayOf(tree), "tooltip"), "away 13m · deploy blocked · login done · show on the timeline");
    assert.equal(callArg(pillOf(tree), "bg"), SENTINELS.surface);
    assert.ok(kit.byId(tree, "window:1h"), "the window buttons are back");
    // The header's way back does the same.
    copy.view.last = {};
    kit.handlerOf(awayOf(copy.render()), "on_key_down")({ key: "enter" }, kit.fakeCx());
    assert.ok(copy.view.zoom);
    kit.handlerOf(kit.byId(copy.render(), "zoom-out"), "on_click")({}, kit.fakeCx());
    assert.equal(copy.view.zoom, null);
    assert.equal(callArg(pillOf(copy.render()), "bg"), SENTINELS.surface);
  });
});

test("the dismiss control removes the line and its storage, and leaves the timeline's range alone", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "both", window: "1h" });
    const left = clock.now;
    await goAway(clock, copy, 12);
    const back = clock.now;
    let tree = copy.render();
    const x = dismissOf(tree);
    assert.ok(x, "a control of its own");
    assert.equal(focusOf(x), copy.view.awayDismissFocus, "its own focus stop, made in init");
    assert.notEqual(focusOf(x), focusOf(awayOf(tree)));
    assert.equal(callArg(x, "accessibility_label"), "dismiss");
    assert.equal(kit.handlerOf(x, "tooltip"), "dismiss");
    assert.ok(kit.all(x).some((n) => n.kind === "svg" && n.path.endsWith("close.svg")));
    // Inside the pill, after the body, and not inside the body.
    assert.deepEqual(kit.nodeOf(pillOf(tree)).kids.map((k) => kit.idOf(kit.nodeOf(k))), ["away", "away:dismiss"]);
    assert.equal(kit.byId(awayOf(tree), "away:dismiss"), null);
    const stop = kit.fakeCx();
    kit.handlerOf(x, "on_mouse_down")({}, stop);
    assert.equal(stop.stopped, 1, "it stops its own press");
    // Showing the stretch, then dismissed: the zoom stays.
    kit.handlerOf(awayOf(tree), "on_click")({}, kit.fakeCx());
    tree = copy.render();
    const cx = kit.fakeCx();
    kit.handlerOf(dismissOf(tree), "on_click")({}, cx);
    kit.handlerOf(dismissOf(tree), "on_key_down")({ key: "enter" }, cx);
    assert.equal(cx.notified, 1, "once");
    assert.deepEqual(copy.view.zoom, { from: left, to: back }, "the range is left alone");
    assert.equal(host.storage.has(STRIP_KEY), false);
    tree = copy.render();
    assert.equal(awayOf(tree), null);
    assert.equal(pillOf(tree), null);
    assert.ok(kit.byId(tree, "zoom-out"));
  });
  // Resting, dismissed: no zoom appears.
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await goAway(clock, copy, 12);
    kit.handlerOf(dismissOf(copy.render()), "on_click")({}, kit.fakeCx());
    assert.equal(copy.view.zoom, null);
    assert.equal(awayOf(copy.render()), null);
  });
});

test("while the line shows its stretch it does not expire; once the view leaves it, it goes at the next sample", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await goAway(clock, copy, 12);
    kit.handlerOf(awayOf(copy.render()), "on_click")({}, kit.fakeCx());
    for (let i = 0; i < 20; i++) {
      clock.now += MIN;
      await copy.cx.tick();
    }
    assert.ok(awayOf(copy.render()), "20 minutes after, still shown");
    assert.ok(host.storage.has(STRIP_KEY));
    kit.handlerOf(kit.byId(copy.render(), "zoom-out"), "on_click")({}, kit.fakeCx());
    clock.now += 5000;
    await copy.cx.tick();
    assert.equal(awayOf(copy.render()), null, "its 15 minutes are over");
    assert.equal(host.storage.has(STRIP_KEY), false);
  });
  // Left within the 15 minutes: it rests until they are over.
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await goAway(clock, copy, 12);
    kit.handlerOf(awayOf(copy.render()), "on_click")({}, kit.fakeCx());
    clock.now += 5 * MIN;
    await copy.cx.tick();
    copy.view.last = {};
    kit.handlerOf(awayOf(copy.render()), "on_click")({}, kit.fakeCx());
    assert.equal(copy.view.zoom, null);
    clock.now += 5 * MIN;
    await copy.cx.tick();
    assert.ok(awayOf(copy.render()), "10 minutes after");
    clock.now += 5 * MIN;
    await copy.cx.tick();
    assert.equal(awayOf(copy.render()), null, "15 minutes after");
  });
});

test("any other zoom puts the line back to resting: a drag inside the shown stretch", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await goAway(clock, copy, 12);
    kit.handlerOf(awayOf(copy.render()), "on_click")({}, kit.fakeCx());
    let tree = copy.render();
    assert.equal(callArg(pillOf(tree), "bg"), SENTINELS.selected);
    // A drag across the zoomed track picks a part of the stretch.
    moveTo(tree, 10);
    tree = copy.render();
    on(tree, "on_mouse_down")({ button: "left", position: { x: 910, y: 300 }, local_position: { x: trackOf(tree).left + 10, y: ROWS_Y } }, kit.fakeCx());
    dragTo(tree, 60);
    release(tree);
    assert.ok(copy.view.zoom && copy.view.zoom.to - copy.view.zoom.from < 13 * MIN, "zoomed further in");
    tree = copy.render();
    assert.equal(callArg(pillOf(tree), "bg"), SENTINELS.surface);
    assert.match(lineText(awayOf(tree)), /^away 13m · /);
    assert.match(kit.handlerOf(awayOf(tree), "tooltip"), / · show on the timeline$/);
    // A click from there zooms to the stretch again.
    copy.view.last = {};
    kit.handlerOf(awayOf(tree), "on_click")({}, kit.fakeCx());
    assert.equal(callArg(pillOf(copy.render()), "bg"), SENTINELS.selected);
  });
});

test("at 240 px the showing line with its dismiss control fits its room, its span given up for the word showing", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width: 240, height: 700 }, kit.fakeCx());
    await goAway(clock, copy, 12);
    kit.handlerOf(awayOf(copy.render()), "on_click")({}, kit.fakeCx());
    const tree = copy.render();
    const shown = lineText(awayOf(tree));
    assert.equal(shown, "showing · 1 blocked · 1 done", "the span gives way, the word showing stays");
    assert.match(kit.handlerOf(awayOf(tree), "tooltip"), /^showing \d\d:\d\d–\d\d:\d\d · deploy blocked · login done · back to 1 h$/);
    assert.ok(dismissOf(tree));
    assert.equal(callArg(pillOf(tree), "bg"), SENTINELS.selected);
    // The room: 240 less the row's padding, the tab button, the gap, the pill's padding, border
    // and dismiss control; the estimate scaled as the line scales it.
    assert.ok(textPx(shown, 11) * AWAY_FIT_SCALE <= 240 - AWAY_SPARE_PX, `${shown}: ${textPx(shown, 11)} px`);
  });
});

test("Enter on the line zooms too", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await goAway(clock, copy, 12);
    kit.handlerOf(awayOf(copy.render()), "on_key_down")({ key: "enter" }, kit.fakeCx());
    assert.ok(copy.view.zoom);
    assert.match(lineText(awayOf(copy.render())), /^showing /);
  });
});

test("with window today, a click just after local midnight on an away that ended before it shows 24 h, zoomed", async () => {
  fixture();
  const d = new Date(DAY_START());
  const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  await withClock(midnight - 20 * MIN, async (clock) => {
    const copy = await mount({ view: "timeline", window: "today" });
    await goAway(clock, copy, 12);
    const back = clock.now;
    clock.now = midnight + 2 * MIN;
    kit.handlerOf(awayOf(copy.render()), "on_click")({}, kit.fakeCx());
    assert.equal(copy.view.window, "24h");
    assert.equal(copy.view.zoom.to, back);
    await copy.cx.tick();
    assert.ok(copy.view.zoom, "not dropped by the next sample");
  });
});

test("the line survives a reload, goes 15 minutes after the return, and a newer away replaces it", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await goAway(clock, copy, 12);
    const kept = host.storage.get(STRIP_KEY);
    const again = await mount({ view: "timeline", window: "1h" });
    await again.cx.tick();
    assert.equal(host.storage.get(STRIP_KEY), kept);
    assert.deepEqual([lineText(awayOf(again.render()))], ["away 13m · 1 blocked · 1 done"]);
    for (let i = 0; i < 14; i++) {
      clock.now += MIN;
      await again.cx.tick();
    }
    assert.ok(awayOf(again.render()), "14 minutes after");
    clock.now += MIN;
    await again.cx.tick();
    assert.equal(awayOf(again.render()), null, "15 minutes after");
    assert.equal(host.storage.has(STRIP_KEY), false);
    // A newer away replaces an older one.
    host.agents[0] = agent("t1", "s1", "login", "blocked");
    await goAway(clock, again, 20);
    assert.match(lineText(awayOf(again.render())), /^away 21m · /);
  });
});

test("Herdr closed or asleep: a gap between samples is an away, from the time kept before it", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await copy.cx.tick();
    const seen = Number(host.storage.get(SEEN_KEY));
    assert.equal(seen, clock.now);
    host.agents[2] = agent("t3", "s2", "deploy", "blocked");
    clock.now += 40 * MIN;
    const reopened = await mount({ view: "timeline", window: "1h" });
    await reopened.cx.tick();
    assert.deepEqual(JSON.parse(host.storage.get(STRIP_KEY)), { left: seen, back: clock.now });
  });
});

test("without window() or a boolean active, only a gap between samples makes an away", async () => {
  for (const win of [null, { platform: "linux" }, { active: "no" }]) {
    fixture();
    host.window = win;
    await withClock(DAY_START(), async (clock) => {
      const copy = await mount({ view: "timeline", window: "1h" });
      for (let i = 0; i < 15; i++) {
        clock.now += MIN;
        if (i === 2) host.agents[2] = agent("t3", "s2", "deploy", "blocked");
        await copy.cx.tick();
      }
      assert.equal(awayOf(copy.render()), null, JSON.stringify(win));
      clock.now += 11 * MIN;
      host.agents[1] = agent("t2", "s1", "signup", "blocked");
      await copy.cx.tick();
      assert.ok(awayOf(copy.render()), `a gap: ${JSON.stringify(win)}`);
    });
  }
});

test("the time last seen is written at most once a minute", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const writes = [];
    const real = globalThis.localStorage.setItem;
    globalThis.localStorage.setItem = (k, v) => {
      if (k === SEEN_KEY) writes.push(Number(v));
      real(k, v);
    };
    try {
      const copy = await mount({ view: "timeline", window: "1h" });
      for (let i = 0; i < 24; i++) {
        clock.now += 5000;
        await copy.cx.tick();
      }
    } finally {
      globalThis.localStorage.setItem = real;
    }
    assert.ok(writes.length >= 2 && writes.length <= 3, `${writes.length} writes in 2 minutes`);
    for (let i = 1; i < writes.length; i++) assert.ok(writes[i] - writes[i - 1] >= MIN);
  });
});

test("only a column copy with the tab row tracks: not radar-only, not large, not the card; checking writes nothing", async () => {
  for (const props of [{ view: "radar" }, { view: "both", large: true }]) {
    fixture();
    await withClock(DAY_START(), async (clock) => {
      const copy = await mount({ ...props, window: "1h" });
      await goAway(clock, copy, 12);
      assert.equal(awayOf(copy.render()), null, JSON.stringify(props));
      assert.equal(host.storage.has(SEEN_KEY) || host.storage.has(STRIP_KEY), false, JSON.stringify(props));
    });
  }
  fixture();
  host.checking = true;
  host.storage.set(STRIP_KEY, "not json");
  const { render } = await mount({ view: "both" });
  assert.equal(awayOf(render()), null);
  assert.deepEqual([...host.storage.keys()], [STRIP_KEY], "nothing written while checking");
});

test("unreadable storage gives no line; a throwing storage keeps the line in memory only", async () => {
  fixture();
  host.storage.set(STRIP_KEY, JSON.stringify({ left: "x", back: 1 }));
  host.storage.set(SEEN_KEY, "");
  const { view, render, cx } = await mount({ view: "timeline" });
  await cx.tick();
  assert.equal(awayOf(render()), null);
  assert.equal(view.awayStrip, null, "an empty time kept is no time");
  fixture();
  host.storageThrows = true;
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await goAway(clock, copy, 12);
    assert.ok(awayOf(copy.render()), "kept in memory for this copy's life, though not stored");
    kit.handlerOf(dismissOf(copy.render()), "on_click")({}, kit.fakeCx());
    assert.equal(awayOf(copy.render()), null);
  });
});

test("the line is part of the picture: a pointer move computes nothing; a dismissal works it out again", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "both", window: "1h" });
    await goAway(clock, copy, 12);
    let tree = copy.render();
    const pic = copy.view.pic;
    const part = pic.parts.get("away");
    assert.ok(part);
    moveTo(tree, 30);
    tree = copy.render();
    assert.equal(copy.view.pic, pic, "the same picture");
    assert.equal(copy.view.pic.parts.get("away"), part, "the same line");
    kit.handlerOf(dismissOf(tree), "on_click")({}, kit.fakeCx());
    copy.render();
    assert.notEqual(copy.view.pic, pic);
  });
});

// ---- a quiet stretch: Herdr in front, no sign of the person ----

const SIGN_KEY = "herdradar.away.sign";
const SIGN_MARK = "herdradar.sign";
// Herdr in front for `minutes` (one sample a minute) with no sign of the person; t1 (login,
// blocked) is done meanwhile unless `change` is false.
async function goQuiet(clock, copy, minutes, { change = true, also = [] } = {}) {
  for (let i = 0; i < minutes; i++) {
    clock.now += MIN;
    if (i === 2 && change) host.agents[0] = agent("t1", "s1", "login", "done");
    await copy.cx.tick();
    for (const other of also) await other.cx.tick();
  }
}
const rootMove = (tree, x = 5) => moveIn(tree, { x, y: 5 }, { x, y: 5 });

test("in front and untouched 30 minutes or more, then a pointer move over the column: a since line; the move computes nothing", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "both", window: "1h" });
    const left = clock.now;
    await goQuiet(clock, copy, 31);
    let tree = copy.render();
    assert.equal(awayOf(tree), null, "no sign yet: no line");
    assert.equal(host.storage.has(STRIP_KEY), false);
    const pic = copy.view.pic;
    clock.now += 1000;
    const back = clock.now;
    rootMove(tree);
    tree = copy.render();
    assert.equal(copy.view.pic, pic, "a pointer move computes nothing");
    assert.equal(awayOf(tree), null, "the line comes with the next sample");
    clock.now += 4000;
    await copy.cx.tick();
    const away = awayOf(copy.render());
    const head = stretchHead({ left, back, quiet: true }, clock.now);
    assert.match(head, /^since (\w{3} )?\d\d:\d\d$/);
    assert.deepEqual([lineText(away)], [`${head} · 1 done`]);
    assert.equal(kit.handlerOf(away, "tooltip"), `${head} · login done · show on the timeline`);
    assert.deepEqual(JSON.parse(host.storage.get(STRIP_KEY)), { left, back, quiet: true });
    // A click zooms to the stretch and the line shows it, as after an away.
    kit.handlerOf(away, "on_click")({}, kit.fakeCx());
    assert.deepEqual(copy.view.zoom, { from: left, to: back });
    assert.deepEqual([lineText(awayOf(copy.render()))], [`${showingHead({ left, back }, clock.now)} · 1 done`]);
  });
});

test("a move of Herdr's focus is a sign: under 30 minutes it ends nothing, after 30 or more a since line", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await goQuiet(clock, copy, 10, { change: false });
    host.focused = { ...host.focused, pane: "p-t2", terminal: "t2", agent: "t2" };
    const left = clock.now + MIN;
    await goQuiet(clock, copy, 30);
    assert.equal(clock.now - left, 29 * MIN);
    assert.equal(awayOf(copy.render()), null, "the focus moved 29 minutes ago");
    clock.now += MIN;
    host.focused = { ...host.focused, tab: "tab-t3", pane: "p-t3", terminal: "t3", agent: "t3" };
    await copy.cx.tick();
    const head = stretchHead({ left, back: clock.now, quiet: true }, clock.now);
    assert.deepEqual([lineText(awayOf(copy.render()))], [`${head} · 1 done`]);
  });
});

test("focus unknown (null) is no move; a sign while Herdr is not in front is ignored", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await goQuiet(clock, copy, 31);
    host.focused = null;
    clock.now += MIN;
    await copy.cx.tick();
    assert.equal(awayOf(copy.render()), null, "focus that cannot be read is no sign");
    host.window = { ...host.window, active: false };
    host.focused = { space: "s2", tab: "tab-t3", pane: "p-t3", terminal: "t3", shown: null, agent: "t3", cwd: null, selection: null };
    rootMove(copy.render());
    clock.now += MIN;
    await copy.cx.tick();
    host.window = { ...host.window, active: true };
    clock.now += MIN;
    await copy.cx.tick();
    assert.equal(awayOf(copy.render()), null, "the move and the focus change came while not in front");
  });
});

test("a quiet stretch with nothing counted: a since line saying nothing new; a click still zooms to it", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await goQuiet(clock, copy, 35, { change: false });
    rootMove(copy.render());
    await copy.cx.tick();
    const kept = JSON.parse(host.storage.get(STRIP_KEY));
    assert.equal(kept.quiet, true);
    const head = stretchHead(kept, clock.now);
    const away = awayOf(copy.render());
    assert.deepEqual([lineText(away)], [`${head} · nothing new`]);
    assert.equal(kit.handlerOf(away, "tooltip"), `${head} · nothing new · show on the timeline`);
    kit.handlerOf(away, "on_click")({}, kit.fakeCx());
    assert.deepEqual(copy.view.zoom, { from: kept.left, to: kept.back });
    assert.deepEqual([lineText(awayOf(copy.render()))], [`${showingHead(kept, clock.now)} · nothing new`]);
  });
});

test("the last sign is kept beside the time in front and read back on a reload mid-stretch; an old kept time is both", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    const left = clock.now;
    assert.equal(Number(host.storage.get(SIGN_KEY)), left);
    await goQuiet(clock, copy, 20);
    assert.equal(Number(host.storage.get(SIGN_KEY)), left, "no sign since");
    const again = await mount({ view: "timeline", window: "1h" });
    await goQuiet(clock, again, 12, { change: false });
    rootMove(again.render());
    await again.cx.tick();
    assert.equal(JSON.parse(host.storage.get(STRIP_KEY)).left, left);
    assert.ok(awayOf(again.render()));
  });
  // Only the time in front kept (as before the sign was): it stands for the last sign too.
  fixture();
  await withClock(DAY_START(), async (clock) => {
    host.storage.set(SEEN_KEY, String(clock.now - 40 * MIN));
    const copy = await mount({ view: "timeline", window: "1h" });
    assert.deepEqual(JSON.parse(host.storage.get(STRIP_KEY)), { left: clock.now - 40 * MIN, back: clock.now });
  });
  fixture();
  await withClock(DAY_START(), async (clock) => {
    host.storage.set(SEEN_KEY, String(clock.now - MIN));
    host.storage.set(SIGN_KEY, "soon");
    const copy = await mount({ view: "timeline", window: "1h" });
    rootMove(copy.render());
    clock.now += 5000;
    await copy.cx.tick();
    assert.equal(host.storage.has(STRIP_KEY), false, "an unreadable sign is the time in front, not a quiet stretch");
  });
});

test("two blocks: a pointer over the radar block is a sign for the timeline block, through one shared time", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const radar = await mount({ view: "radar", window: "1h" });
    const column = await mount({ view: "timeline", window: "1h" });
    const left = clock.now;
    await goQuiet(clock, column, 31, { also: [radar] });
    assert.equal(host.shared[SIGN_MARK], undefined, "nothing shared without a sign");
    const tree = radar.render();
    const pic = radar.view.pic;
    clock.now += 1000;
    const back = clock.now;
    rootMove(tree);
    radar.render();
    assert.equal(radar.view.pic, pic, "a pointer move computes nothing");
    clock.now += 4000;
    await radar.cx.tick();
    assert.equal(host.shared[SIGN_MARK], back);
    await column.cx.tick();
    assert.deepEqual(JSON.parse(host.storage.get(STRIP_KEY)), { left, back, quiet: true });
    assert.ok(awayOf(column.render()));
    // Shared at most once a minute while the pointer keeps moving.
    for (let i = 0; i < 6; i++) {
      clock.now += 5000;
      rootMove(radar.render(), 10 + i);
      await radar.cx.tick();
    }
    assert.equal(host.shared[SIGN_MARK], back, "30 s later, not again");
    for (let i = 0; i < 6; i++) {
      clock.now += 5000;
      rootMove(radar.render(), 10 + i);
      await radar.cx.tick();
    }
    assert.ok(host.shared[SIGN_MARK] >= back + MIN);
  });
});

test("a pointer resting still is no sign: a move at the same window position is not stamped again", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    rootMove(copy.render());
    assert.equal(copy.view.signAt, clock.now);
    await copy.cx.tick();
    const left = clock.now;
    assert.equal(copy.view.signAt, null, "taken by the sample");
    rootMove(copy.render());
    assert.equal(copy.view.signAt, null, "two moves at one position: one sign");
    // A move reported at the same position every sample (a redraw under a resting pointer).
    for (let i = 0; i < 31; i++) {
      clock.now += MIN;
      if (i === 2) host.agents[0] = agent("t1", "s1", "login", "done");
      rootMove(copy.render());
      await copy.cx.tick();
    }
    assert.equal(host.storage.has(STRIP_KEY), false, "no sign yet");
    clock.now += 1000;
    const back = clock.now;
    rootMove(copy.render(), 6);
    await copy.cx.tick();
    assert.deepEqual(JSON.parse(host.storage.get(STRIP_KEY)), { left, back, quiet: true });
    assert.ok(awayOf(copy.render()));
  });
});

test("a copy that does not track shares its pointer's last move of the minute", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const radar = await mount({ view: "radar", window: "1h" });
    rootMove(radar.render(), 1);
    await radar.cx.tick();
    const first = clock.now;
    assert.equal(host.shared[SIGN_MARK], first);
    clock.now += 30000;
    const last = clock.now;
    rootMove(radar.render(), 2);
    for (let i = 0; i < 12; i++) {
      clock.now += 5000;
      await radar.cx.tick();
    }
    assert.equal(host.shared[SIGN_MARK], last, "shared once a minute had passed since the last share");
  });
});

test("after an update the sign key is written at the first chance: a reload in the first quiet stretch keeps its start", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    // Kept by the version before the sign key: the time in front alone.
    const left = clock.now - MIN;
    host.storage.set(SEEN_KEY, String(left));
    const copy = await mount({ view: "timeline", window: "1h" });
    await goQuiet(clock, copy, 20);
    assert.equal(Number(host.storage.get(SIGN_KEY)), left);
    const again = await mount({ view: "timeline", window: "1h" });
    await goQuiet(clock, again, 12, { change: false });
    rootMove(again.render());
    await again.cx.tick();
    assert.equal(JSON.parse(host.storage.get(STRIP_KEY)).left, left);
  });
});

test("a shared time kept from before the copy started is no sign", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    host.shared[SIGN_MARK] = clock.now + 40 * MIN;
    const copy = await mount({ view: "timeline", window: "1h" });
    await goQuiet(clock, copy, 41);
    assert.equal(host.storage.has(STRIP_KEY), false);
  });
});

test("the line and the timeline share one picture's restart chains: worked out once", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "both", window: "1h" });
    await goAway(clock, copy, 12);
    const built = [];
    const part = copy.view.part.bind(copy.view);
    copy.view.part = (pic, key, build) => part(pic, key, () => {
      built.push(key);
      return build();
    });
    let stitched = 0;
    const raw = copy.view.stitched.bind(copy.view);
    copy.view.stitched = (...args) => {
      stitched++;
      return raw(...args);
    };
    // A change the line and the timeline both follow: the chains are worked out once for both.
    host.agents[1] = agent("t2", "s1", "signup", "working");
    clock.now += 5000;
    await copy.cx.tick();
    copy.render();
    assert.ok(copy.view.pic.parts.get("away"), "the line is drawn");
    assert.ok(built.some((k) => k.startsWith("timeline:")), "the timeline is laid out");
    assert.equal(stitched, 1);
  });
});

test("at 240 px a nothing new line keeps its prefix, its last part cut by the draw's ellipsis; the hover is uncut", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width: 240, height: 700 }, kit.fakeCx());
    await goAway(clock, copy, 12, { change: false });
    const away = awayOf(copy.render());
    assert.deepEqual([lineText(away)], ["away 13m · nothing new"]);
    const cut = kit.all(away).filter((n) => n.calls.some(([k]) => k === "text_ellipsis"));
    assert.equal(cut.length, 1, "only the last part can be cut");
    assert.deepEqual(kit.texts(cut[0]), ["nothing new"]);
    assert.equal(kit.handlerOf(away, "tooltip"), "away 13m · nothing new · show on the timeline");
  });
});

// A copy whose first render comes before its first sample (`mount` settles that sample).
async function mountUnsampled(props) {
  const { default: Radar } = await import("../mods/herdradar/main.js");
  host.props = props;
  const view = new Radar();
  const cx = kit.fakeCx();
  view.init(undefined, cx);
  return { view, cx, render: () => view.render(cx) };
}

test("after a reload with a kept stretch, the prefix alone until the history is read, then the counts", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await goAway(clock, copy, 12);
    const again = await mountUnsampled({ view: "timeline", window: "1h" });
    const first = awayOf(again.render());
    assert.deepEqual([lineText(first)], ["away 13m"], "nothing read yet: nothing claimed");
    assert.equal(kit.handlerOf(first, "tooltip"), "away 13m · show on the timeline");
    await again.cx.settle();
    assert.deepEqual([lineText(awayOf(again.render()))], ["away 13m · 1 blocked · 1 done"]);
  });
});

test("historyDays 0: a stretch kept across a reload shows the prefix alone for its life; one in the session is compared", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const props = { view: "timeline", window: "1h", historyDays: 0 };
    const copy = await mount(props);
    await goAway(clock, copy, 12);
    assert.deepEqual([lineText(awayOf(copy.render()))], ["away 13m · 1 blocked · 1 done"]);
    const again = await mount(props);
    for (let i = 0; i < 14; i++) {
      assert.deepEqual([lineText(awayOf(again.render()))], ["away 13m"], `${i} minutes after`);
      clock.now += MIN;
      await again.cx.tick();
    }
    assert.deepEqual([lineText(awayOf(again.render()))], ["away 13m"]);
    clock.now += MIN;
    await again.cx.tick();
    assert.equal(awayOf(again.render()), null, "15 minutes after");
  });
});

test("at 240 px the prefix goes first; the hover keeps everything", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width: 240, height: 700 }, kit.fakeCx());
    await goAway(clock, copy, 12, { active: () => {
      host.window.active = false;
      host.agents = host.agents.filter((a) => a.address !== "t4");
    } });
    const away = awayOf(copy.render());
    assert.deepEqual([lineText(away)], ["1 blocked · 1 done · 1 gone"]);
    assert.match(kit.handlerOf(away, "tooltip"), /^away 13m · /);
  });
});

// The node drawing `text` in the line, and the colour it is drawn in.
const partOf = (away, text) => kit.all(away).find((n) => n.kind === "div" && n.kids.length === 1 && n.kids[0] === text);
const colourOf = (n) => callArg(n, "text_color");

test("the line is a small pill in the tab row: quiet surface, 11 px, counts in their status colours, prefix muted", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "both", window: "1h" });
    await goAway(clock, copy, 10);
    const tree = copy.render();
    const away = awayOf(tree);
    const pill = pillOf(tree);
    assert.equal(lineText(away), "away 11m · 1 blocked · 1 done");
    // A rounded background in the colour of the tab button at rest, inside the 22 px row.
    const tab = kit.byId(tree, "expand:tab");
    assert.equal(callArg(pill, "bg"), callArg(tab, "bg"));
    assert.equal(callArg(pill, "bg"), SENTINELS.surface);
    assert.ok(pill.calls.some(([k]) => k === "rounded_full"));
    // An outline in the theme's border colour, so the pill reads on the column in any theme.
    assert.equal(callArg(pill, "border"), 1);
    assert.equal(callArg(pill, "border_color"), SENTINELS.border);
    assert.equal(callArg(pill, "h"), 18);
    assert.ok(callArg(pill, "h") <= 22);
    assert.equal(callArg(kit.byId(tree, "expand"), "h"), 22, "the row gets no taller");
    // Each part its own colour from the theme; separators muted; 11 px.
    assert.equal(colourOf(partOf(away, "away 11m")), SENTINELS.muted);
    assert.equal(colourOf(partOf(away, "1 blocked")), SENTINELS.blocked);
    assert.equal(colourOf(partOf(away, "1 done")), SENTINELS.done);
    const seps = kit.all(away).filter((n) => n.kids[0] === " · ");
    assert.equal(seps.length, 2);
    for (const n of seps) assert.equal(colourOf(n), SENTINELS.muted);
    const sizes = kit.all(away).filter((n) => n.calls.some(([k]) => k === "text_size")).map((n) => callArg(n, "text_size"));
    assert.ok(sizes.length > 0 && sizes.every((z) => z === 11), JSON.stringify(sizes));
    assert.equal(kit.all(away).find((n) => n.kind === "svg"), undefined, "no clock icon");
    // The hover and label stay whole; the press is kept.
    assert.equal(kit.handlerOf(away, "tooltip"), "away 11m · deploy blocked · login done · show on the timeline");
    assert.equal(callArg(away, "accessibility_label"), kit.handlerOf(away, "tooltip"));
  });
});

test("nothing new, gone and new are drawn in the full text colour", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await goAway(clock, copy, 12, { change: false });
    assert.equal(colourOf(partOf(awayOf(copy.render()), "nothing new")), SENTINELS.foreground);
  });
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await goAway(clock, copy, 12, { change: false, active: () => {
      host.window.active = false;
      host.agents = [...host.agents.filter((a) => a.address !== "t4"), agent("t6", "s2", "build", "idle")];
    } });
    const away = awayOf(copy.render());
    assert.equal(lineText(away), "away 13m · 1 gone · 1 new");
    assert.equal(colourOf(partOf(away, "1 gone")), SENTINELS.foreground);
    assert.equal(colourOf(partOf(away, "1 new")), SENTINELS.foreground);
  });
});

test("at 240 px a long line keeps whole parts that fit its room, then an ellipsis; the hover is whole", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width: 240, height: 700 }, kit.fakeCx());
    await goAway(clock, copy, 12, { active: () => {
      host.window.active = false;
      host.agents = [...host.agents.filter((a) => a.address !== "t4"), agent("t6", "s2", "build", "idle")];
    } });
    const away = awayOf(copy.render());
    const whole = ["1 blocked", "1 done", "1 gone", "1 new"];
    const shown = lineText(away);
    assert.notEqual(shown, whole.join(" · "), "too long for 240 px");
    assert.match(shown, / · …$/);
    const kept = shown.split(" · ").slice(0, -1);
    assert.ok(kept.length >= 1);
    assert.deepEqual(kept, whole.slice(0, kept.length), "whole parts, in order, the prefix dropped");
    // The room: 240 less the row's padding, the tab button, the gap, the pill's padding, border
    // and dismiss control; the estimate scaled as the line scales it.
    assert.ok(textPx(shown, 11) * AWAY_FIT_SCALE <= 240 - AWAY_SPARE_PX, `${shown}: ${textPx(shown, 11)} px`);
    assert.equal(colourOf(partOf(away, "…")), SENTINELS.muted);
    assert.equal(kit.handlerOf(away, "tooltip"),
      "away 13m · deploy blocked · login done · docs gone · build new · show on the timeline");
  });
});

test("at 360 px an away of 1h 5m with five parts is shown whole", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width: 360, height: 700 }, kit.fakeCx());
    await copy.cx.tick();
    host.window.active = false;
    for (let i = 0; i < 64; i++) {
      clock.now += MIN;
      if (i === 2) {
        // login done, deploy blocked, docs done, signup gone, build new.
        host.agents = [
          agent("t1", "s1", "login", "done"), agent("t3", "s2", "deploy", "blocked"),
          agent("t4", "s2", "docs", "done"), agent("t6", "s2", "build", "idle"),
        ];
      }
      await copy.cx.tick();
    }
    host.window = { ...host.window, active: true };
    clock.now += MIN;
    await copy.cx.tick();
    assert.equal(lineText(awayOf(copy.render())), "away 1h 5m · 1 blocked · 2 done · 1 gone · 1 new");
  });
});

test("a gone agent is named in the hover by its last recorded label", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await goAway(clock, copy, 12, { active: () => {
      host.window.active = false;
      host.agents = host.agents.filter((a) => a.address !== "t4");
    } });
    assert.match(kit.handlerOf(awayOf(copy.render()), "tooltip"), / · docs gone · /);
  });
});

test("a restart counts once: one that needs you by its status, one working as restarted, never as gone or new", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await goAway(clock, copy, 12, { active: () => {
      host.window.active = false;
      // signup and docs come back in fresh terminals under the same names.
      host.agents[1] = agent("t8", "s1", "signup", "blocked");
      host.agents[3] = agent("t7", "s2", "docs", "working");
    } });
    const away = awayOf(copy.render());
    // At the default 360 px the prefix and all three parts fit.
    assert.deepEqual([lineText(away)], ["away 13m · 2 blocked · 1 done · 1 restarted"]);
    assert.equal(kit.handlerOf(away, "tooltip"),
      "away 13m · signup blocked · deploy blocked · login done · docs restarted · show on the timeline");
  });
});

test("a clock that went back writes the time last seen at once", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await copy.cx.tick();
    clock.now -= 30 * MIN;
    await copy.cx.tick();
    assert.equal(Number(host.storage.get(SEEN_KEY)), clock.now);
  });
});

// ---- the away stretch on the timeline, and where the line sits ----

const MARK_BG = () => `${SENTINELS.foreground}0f`;
const markIn = (tree) => kit.all(kit.byId(tree, "timeline-rows") ?? kit.div()).find((n) => callArg(n, "bg") === MARK_BG()) ?? null;

test("while the line rests, the timeline marks its stretch with a faint band; showing, dismissed or expired, none", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "both", window: "1h" });
    const left = clock.now;
    await goAway(clock, copy, 12);
    const back = clock.now;
    let tree = copy.render();
    const band = markIn(tree);
    assert.ok(band, "a band while the line rests");
    const { w } = trackOf(tree);
    const from = back - 3600000;
    const x = (ts) => ((ts - from) / 3600000) * w;
    // On whole px.
    assert.equal(callArg(band, "left"), Math.round(x(left)));
    assert.equal(callArg(band, "w"), Math.round(x(back)) - Math.round(x(left)));
    // Showing: the stretch is the whole width, so no band.
    kit.handlerOf(awayOf(tree), "on_click")({}, kit.fakeCx());
    assert.equal(markIn(copy.render()), null);
    // Back to the window: the band again.
    copy.view.last = {};
    kit.handlerOf(awayOf(copy.render()), "on_click")({}, kit.fakeCx());
    assert.ok(markIn(copy.render()));
    // Dismissed: gone with the line.
    kit.handlerOf(dismissOf(copy.render()), "on_click")({}, kit.fakeCx());
    assert.equal(markIn(copy.render()), null);
  });
  // Expired: gone with the line.
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await goAway(clock, copy, 12);
    assert.ok(markIn(copy.render()));
    for (let i = 0; i < 15; i++) {
      clock.now += MIN;
      await copy.cx.tick();
    }
    assert.equal(awayOf(copy.render()), null);
    assert.equal(markIn(copy.render()), null);
  });
});

test("the band is clipped to the window, and a zoom elsewhere still shows the part inside it; no band in a radar-only copy", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    const left = clock.now;
    await goAway(clock, copy, 12);
    const back = clock.now;
    // A zoom on the stretch's second half: the band covers the zoom's left part, to the return.
    copy.view.zoom = { from: left + 6 * MIN, to: back + 6 * MIN };
    const tree = copy.render();
    const band = markIn(tree);
    const { w } = trackOf(tree);
    assert.equal(callArg(band, "left"), 0);
    assert.equal(callArg(band, "w"), Math.round(w * ((back - left - 6 * MIN) / (back - left))), "on whole px");
    // A zoom wholly before the stretch: nothing.
    copy.view.zoom = { from: left - 30 * MIN, to: left - 10 * MIN };
    assert.equal(markIn(copy.render()), null);
  });
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "radar", window: "1h" });
    await goAway(clock, copy, 12);
    const tree = copy.render();
    assert.equal(kit.byId(tree, "timeline"), null);
    assert.equal(kit.all(tree).some((n) => callArg(n, "bg") === MARK_BG()), false);
  });
});

test("in the single column the tab row sits between the radar and the timeline; nothing changes height when the line comes or goes", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "both", window: "1h" });
    const order = (tree) => kit.nodeOf(kit.byId(tree, "herdradar")).kids.map(kit.nodeOf).map((n) =>
      (kit.idOf(n) === "expand" ? "row" : kit.idOf(n) === "timeline" ? "timeline" : kit.byId(n, "radar") ? "radar" : "?"));
    const sizes = (tree) => [callArg(kit.byId(tree, "radar"), "w"), callArg(kit.byId(tree, "radar"), "h"), callArg(kit.byId(tree, "expand"), "h")];
    let tree = copy.render();
    assert.deepEqual(order(tree), ["radar", "row", "timeline"]);
    // The radar keeps the size it had with the row above it: the column less the row, at 60%.
    assert.equal(callArg(kit.byId(tree, "radar"), "w"), Math.floor(Math.min(360, (720 - 22) * 0.6)));
    const before = sizes(tree);
    await goAway(clock, copy, 12);
    tree = copy.render();
    assert.ok(awayOf(tree));
    assert.deepEqual(order(tree), ["radar", "row", "timeline"]);
    assert.deepEqual(sizes(tree), before, "the line adds no height");
    kit.handlerOf(dismissOf(tree), "on_click")({}, kit.fakeCx());
    assert.deepEqual(sizes(copy.render()), before);
  });
  // A timeline block of its own: the row, then the timeline, as before.
  fixture();
  const block = await mount({ view: "timeline", window: "1h" });
  assert.deepEqual(kit.nodeOf(kit.byId(block.render(), "herdradar")).kids.map(kit.nodeOf).map((n) => kit.idOf(n)), ["expand", "timeline"]);
});

test("the line sits right above the timeline's header and its clock: the pill draws no clock of its own", async () => {
  for (const view of ["both", "timeline"]) {
    fixture();
    await withClock(DAY_START(), async (clock) => {
      const copy = await mount({ view, window: "1h" });
      await goAway(clock, copy, 12);
      const tree = copy.render();
      assert.equal(kit.all(pillOf(tree)).some((n) => n.kind === "svg" && n.path.endsWith("history.svg")), false, view);
      const kids = kit.nodeOf(kit.byId(tree, "herdradar")).kids.map(kit.nodeOf);
      const at = kids.findIndex((n) => kit.idOf(n) === "expand");
      assert.equal(kit.idOf(kids[at + 1]), "timeline", `${view}: the timeline follows the row`);
    });
  }
});

test("Enter on a blip in the single column still opens beside it: the radar now starts at the column's top", async () => {
  fixture();
  const column = await mount({ view: "both" });
  const tree = column.render();
  moveIn(tree, { x: 1300, y: 200 }, { x: 60, y: 170 });
  const blip = kit.byId(tree, "blip:t1");
  kit.handlerOf(blip, "on_key_down")({ key: "enter" }, kit.fakeCx());
  const radar = kit.byId(tree, "radar");
  const offsetX = (360 - callArg(radar, "w")) / 2;
  assert.deepEqual(host.overlays.at(-1).at, { x: 1240 + offsetX + inner(blip).left + inner(blip).w, y: 30 + inner(blip).top });
});

// ---- the away line and its row ----

test("the line's fit: a scale of 0.70 on the text estimate, and a room that counts a 16 px dismiss control", async () => {
  assert.equal(AWAY_FIT_SCALE, 0.7);
  // The row's padding, the tab button, the gap, the body's padding and gap, the border, the control.
  assert.equal(AWAY_SPARE_PX, 16 + 30 + 6 + 6 + 4 + 2 + 16);
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await goAway(clock, copy, 12);
    const x = dismissOf(copy.render());
    assert.deepEqual([callArg(x, "w"), callArg(x, "h")], [16, 16], "a hit size like the other small controls");
    const glyph = kit.all(x).find((n) => n.kind === "svg");
    assert.equal(callArg(glyph, "size"), 10, "the glyph keeps its size");
  });
});

test("collapsed, the line rests: no showing words, no selected look, and a click unfolds and shows the stretch", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    const left = clock.now;
    await goAway(clock, copy, 12);
    const back = clock.now;
    kit.handlerOf(awayOf(copy.render()), "on_click")({}, kit.fakeCx());
    assert.equal(callArg(pillOf(copy.render()), "bg"), SENTINELS.selected);
    kit.handlerOf(kit.byId(copy.render(), "timeline-toggle"), "on_click")({}, kit.fakeCx());
    assert.equal(copy.view.collapsed, true);
    let tree = copy.render();
    assert.match(lineText(awayOf(tree)), /^away 13m · /);
    assert.match(kit.handlerOf(awayOf(tree), "tooltip"), / · show on the timeline$/);
    assert.equal(callArg(pillOf(tree), "bg"), SENTINELS.surface);
    // Unfolded with the header's own control, the zoom is still there: the line shows it again.
    copy.view.last = {};
    kit.handlerOf(kit.byId(tree, "timeline-toggle"), "on_click")({}, kit.fakeCx());
    assert.match(lineText(awayOf(copy.render())), /^showing /);
    copy.view.last = {};
    kit.handlerOf(kit.byId(copy.render(), "timeline-toggle"), "on_click")({}, kit.fakeCx());
    tree = copy.render();
    copy.view.last = {};
    kit.handlerOf(awayOf(tree), "on_click")({}, kit.fakeCx());
    assert.equal(copy.view.collapsed, false, "unfolded");
    assert.deepEqual(copy.view.zoom, { from: left, to: back }, "the stretch shown, not gone back from");
    tree = copy.render();
    assert.match(lineText(awayOf(tree)), /^showing /);
    assert.equal(callArg(pillOf(tree), "bg"), SENTINELS.selected);
  });
});

test("after the dismiss control removes the line, the keyboard moves to the tab button; a pointer click moves nothing", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await goAway(clock, copy, 12);
    let moved = 0;
    copy.view.expandFocus.focus = () => moved++;
    copy.view.awayDismissFocus.is_focused = () => true;
    kit.handlerOf(dismissOf(copy.render()), "on_key_down")({ key: "enter" }, kit.fakeCx());
    assert.equal(awayOf(copy.render()), null);
    assert.equal(moved, 1);
  });
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await goAway(clock, copy, 12);
    let moved = 0;
    copy.view.expandFocus.focus = () => moved++;
    kit.handlerOf(dismissOf(copy.render()), "on_click")({}, kit.fakeCx());
    assert.equal(moved, 0, "the keyboard was not on the line");
  });
});

test("at 240 px a showing line with nothing counted keeps its claim: showing · nothing new", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width: 240, height: 700 }, kit.fakeCx());
    await goAway(clock, copy, 12, { change: false });
    assert.equal(lineText(awayOf(copy.render())), "away 13m · nothing new");
    kit.handlerOf(awayOf(copy.render()), "on_click")({}, kit.fakeCx());
    const tree = copy.render();
    const shown = lineText(awayOf(tree));
    assert.equal(shown, "showing · nothing new");
    const tip = kit.handlerOf(awayOf(tree), "tooltip");
    assert.match(tip, /^showing \d\d:\d\d–\d\d:\d\d · nothing new · back to 1 h$/);
    // The short form fits the room; the line with the span would not have.
    const whole = tip.slice(0, tip.indexOf(" · back to"));
    assert.ok(textPx(shown, 11) * AWAY_FIT_SCALE <= 240 - AWAY_SPARE_PX, shown);
    assert.ok(textPx(whole, 11) * AWAY_FIT_SCALE > 240 - AWAY_SPARE_PX, whole);
  });
});

test("a wheel turn over the column is a sign of the person, as a pointer move is", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    const left = clock.now;
    await goQuiet(clock, copy, 31);
    assert.equal(host.storage.has(STRIP_KEY), false);
    const tree = copy.render();
    const pic = copy.view.pic;
    clock.now += 1000;
    const back = clock.now;
    kit.handlerOf(kit.byId(tree, "herdradar"), "on_scroll_wheel")({}, kit.fakeCx());
    assert.equal(copy.view.signAt, back);
    copy.render();
    assert.equal(copy.view.pic, pic, "a wheel turn computes nothing");
    clock.now += 4000;
    await copy.cx.tick();
    assert.deepEqual(JSON.parse(host.storage.get(STRIP_KEY)), { left, back, quiet: true });
  });
});

test("collapsed, a line whose stretch is zoomed is not held: it goes when its 15 minutes are over, and the zoom stays", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    await goAway(clock, copy, 12);
    kit.handlerOf(awayOf(copy.render()), "on_click")({}, kit.fakeCx());
    const zoom = copy.view.zoom;
    kit.handlerOf(kit.byId(copy.render(), "timeline-toggle"), "on_click")({}, kit.fakeCx());
    for (let i = 0; i < 14; i++) {
      clock.now += MIN;
      await copy.cx.tick();
    }
    assert.ok(awayOf(copy.render()), "14 minutes after");
    clock.now += MIN;
    await copy.cx.tick();
    assert.equal(awayOf(copy.render()), null, "15 minutes after, collapsed: gone");
    assert.deepEqual(copy.view.zoom, zoom, "the zoom is left as it was");
  });
});

test("when not even the first part fits, that part is the one the kit's ellipsis cuts, and the closing … stays whole", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h" });
    kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width: 130, height: 700 }, kit.fakeCx());
    await goAway(clock, copy, 12);
    const away = awayOf(copy.render());
    assert.equal(lineText(away), "1 blocked · …");
    const cut = kit.all(away).filter((n) => n.calls.some(([k]) => k === "text_ellipsis"));
    assert.equal(cut.length, 1);
    assert.deepEqual(kit.texts(cut[0]), ["1 blocked"]);
    assert.ok(cut[0].calls.some(([k]) => k === "min_w"), "it may shrink");
    const more = kit.all(away).find((n) => n.kind === "div" && n.kids.length === 1 && n.kids[0] === "…");
    assert.ok(more.calls.some(([k]) => k === "flex_none"), "the … keeps its width");
  });
});

// ---- a start before Herdr lists its agents ----

const seededStrip = (now) => ({ left: now - 1000 - 60 * MIN, back: now - 1000 });
// History in which t1 (login) became blocked 30 minutes ago and t3 (deploy) is working, and an
// away line kept from before a restart: away for the hour up to a moment ago.
function seedBeforeStart(now) {
  fs.mkdirSync(historyDir(), { recursive: true });
  const st = (ts, k, space, tab, from, to) => ({ v: 1, t: "st", ts, k, space, tab, app: "claude", sub: false, from, to });
  const lines = [
    { v: 1, t: "start", ts: now - 90 * MIN },
    st(now - 90 * MIN, "t1", "web", "login", null, "working"),
    st(now - 90 * MIN, "t3", "api", "deploy", null, "working"),
    st(now - 30 * MIN, "t1", "web", "login", "working", "blocked"),
    { v: 1, t: "beat", ts: now - 2000 },
  ];
  fs.writeFileSync(`${historyDir()}/${new Date(now).toISOString().slice(0, 10)}.jsonl`, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  host.storage.set(STRIP_KEY, JSON.stringify(seededStrip(now)));
  host.storage.set(SEEN_KEY, String(now - 1000));
  host.storage.set("herdradar.away.sign", String(now - 1000));
}
const recorded = () => fs.readdirSync(historyDir()).filter((f) => f.endsWith(".jsonl")).flatMap((f) => fs.readFileSync(`${historyDir()}/${f}`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)));
const liveTwo = () => [agent("t1", "s1", "login", "blocked"), agent("t3", "s2", "deploy", "working")];

test("a first sample while Herdr lists no agents yet records nothing and claims no counts; the next one with agents does", async () => {
  fixture();
  const now = Date.now();
  seedBeforeStart(now);
  host.agents = [];
  host.terminals = [];
  const copy = await mount({ view: "both" });
  assert.equal(lineText(awayOf(copy.render())), stretchHead(seededStrip(now), now), "the prefix alone: no one is gone");
  assert.deepEqual(recorded().filter((l) => l.t === "st" && l.to === null), [], "no gone lines");
  assert.equal(recorded().length, 5, "nothing written");
  host.agents = liveTwo();
  await copy.cx.tick();
  const tree = copy.render();
  assert.equal(lineText(awayOf(tree)), `${stretchHead(seededStrip(now), now)} · 1 blocked`);
  assert.deepEqual(recorded().filter((l) => l.t === "st" && l.to === null), []);
  // The wait began 30 minutes ago, as recorded: not reset by a gone-and-back.
  assert.match(kit.handlerOf(kit.byId(tree, "blip:t1"), "tooltip"), /waiting 30m$/);
});

test("an empty agent list after Herdr has listed agents is real: every agent is recorded gone", async () => {
  fixture();
  const now = Date.now();
  seedBeforeStart(now);
  host.agents = liveTwo();
  host.terminals = [];
  const copy = await mount({ view: "both" });
  host.agents = [];
  await copy.cx.tick();
  const gone = recorded().filter((l) => l.t === "st" && l.to === null).map((l) => l.k).sort();
  assert.deepEqual(gone, ["t1", "t3"]);
});

test("a copy that is not the writer shows the prefix alone until Herdr lists its agents, and writes nothing", async () => {
  fixture();
  const now = Date.now();
  seedBeforeStart(now);
  const { claim } = await import("../mods/herdradar/store.js");
  assert.ok(await claim(host.io, "another-copy", now));
  host.agents = [];
  host.terminals = [];
  const copy = await mount({ view: "both" });
  assert.equal(lineText(awayOf(copy.render())), stretchHead(seededStrip(now), now));
  host.agents = liveTwo();
  await copy.cx.tick();
  assert.equal(lineText(awayOf(copy.render())), `${stretchHead(seededStrip(now), now)} · 1 blocked`);
  assert.equal(recorded().length, 5);
});

test("with no agents and nothing known, a start records as before", async () => {
  fixture();
  host.agents = [];
  host.terminals = [];
  await mount({ view: "both" });
  assert.deepEqual(recorded().map((l) => l.t), ["start"]);
});

test("an empty list that lasts past a short wait is real: the agents are gone, beats go on, and no gap or false away follows", async () => {
  fixture();
  const start = Math.floor(Date.now() / MIN) * MIN + 1000;
  await withClock(start, async (clock) => {
    seedBeforeStart(start);
    host.storage.delete(STRIP_KEY);
    host.agents = [];
    host.terminals = [];
    const copy = await mount({ view: "both", window: "1h" });
    // 30 minutes in front and in use (the focus moves each minute), 20 behind, one in front
    // again, sampled each minute.
    for (let i = 0; i < 30; i++) {
      clock.now += MIN;
      host.focused = { ...host.focused, pane: `p-${i}` };
      await copy.cx.tick();
    }
    const gone = recorded().filter((l) => l.t === "st" && l.to === null);
    assert.deepEqual(gone.map((l) => l.k).sort(), ["t1", "t3"], "recorded gone once the wait is over");
    assert.ok(gone.every((l) => l.ts <= start + MIN), "within the first minute");
    host.window = { ...host.window, active: false };
    for (let i = 0; i < 20; i++) {
      clock.now += MIN;
      await copy.cx.tick();
    }
    host.window = { ...host.window, active: true };
    clock.now += MIN;
    await copy.cx.tick();
    host.agents = [agent("t5", "s1", "notes", "working")];
    clock.now += 5000;
    await copy.cx.tick();
    const lines = recorded();
    assert.equal(lines.filter((l) => l.t === "start").length, 1, "no second start: no gap where Herdr ran");
    assert.ok(lines.filter((l) => l.t === "beat" && l.ts > start).length >= 5, "beats while the list was empty");
    assert.ok(lines.some((l) => l.t === "st" && l.k === "t5" && l.from === null));
    // The stretch is the 20 minutes behind, not the whole time since the start.
    const strip = copy.view.awayStrip;
    assert.ok(strip && strip.left >= start + 30 * MIN - MIN, JSON.stringify(strip));
    assert.doesNotMatch(lineText(awayOf(copy.render())), /gone/);
  });
});

test("a copy that is not the writer works the history's agents out once while the list is empty, not every sample", async () => {
  fixture();
  const now = Date.now();
  seedBeforeStart(now);
  const { claim } = await import("../mods/herdradar/store.js");
  assert.ok(await claim(host.io, "another-copy", now));
  host.agents = [];
  host.terminals = [];
  const { default: Herdradar } = await import("../mods/herdradar/main.js");
  let runs = 0;
  const raw = Herdradar.prototype.historyKnowsAgents;
  Herdradar.prototype.historyKnowsAgents = function (...args) {
    runs++;
    return raw.apply(this, args);
  };
  try {
    const copy = await mount({ view: "both" });
    for (let i = 0; i < 3; i++) await copy.cx.tick();
    assert.equal(runs, 1);
  } finally {
    Herdradar.prototype.historyKnowsAgents = raw;
  }
});

test("resizing through many widths keeps one timeline model, not one per width", async () => {
  fixture();
  const copy = await mount({ view: "both", window: "1h" });
  const resize = kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change");
  for (let w = 300; w < 340; w++) {
    resize({ width: w, height: 720 }, kit.fakeCx());
    copy.render();
  }
  const kept = Object.keys(copy.view.facts).filter((k) => k.startsWith("timeline"));
  assert.deepEqual(kept, ["timeline"]);
  assert.ok(Object.keys(copy.view.facts).length + copy.view.memos.size <= 6, "what is kept does not grow with the widths");
});

// History whose last line is `age` ms before `now`, t1 and t3 known.
function seedAged(now, age) {
  seedBeforeStart(now);
  const file = `${historyDir()}/${new Date(now).toISOString().slice(0, 10)}.jsonl`;
  const lines = fs.readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((l) => l.t !== "beat");
  const shift = age - (now - lines.at(-1).ts);
  fs.writeFileSync(file, lines.map((l) => JSON.stringify({ ...l, ts: l.ts - shift })).join("\n") + "\n");
}

for (const [what, age] of [["too old to go on from", 15 * MIN], ["near the end of what it can go on from", 9.8 * MIN]]) {
  test(`a state ${what} writes nothing while the list is not yet known; the list's arrival writes the start`, async () => {
    fixture();
    const start = Math.floor(Date.now() / MIN) * MIN + 1000;
    await withClock(start, async (clock) => {
      seedAged(start, age);
      host.storage.delete(STRIP_KEY);
      host.agents = [];
      host.terminals = [];
      const before = recorded().length;
      const copy = await mount({ view: "both", window: "1h" });
      for (let i = 0; i < 3; i++) {
        clock.now += 5000;
        await copy.cx.tick();
      }
      assert.equal(recorded().length, before, "no beat that would hide the time nothing was recorded");
      host.agents = liveTwo();
      clock.now += 5000;
      await copy.cx.tick();
      const fresh = recorded().slice(before);
      assert.equal(fresh[0]?.t, "start", "a start: the gap stays a gap");
      assert.deepEqual(fresh.filter((l) => l.t === "st").map((l) => l.k).sort(), ["t1", "t3"]);
      assert.equal(fresh.filter((l) => l.to === null).length, 0, "no one gone");
    });
  });
}

test("with groupBy none the dish label is the agent's own name; the hover keeps the full one", async () => {
  fixture();
  const tree = (await mount({ view: "radar", groupBy: "none", labels: "always" })).render();
  assert.deepEqual(kit.texts(kit.byId(tree, "label:t1")), ["login"]);
  assert.match(kit.handlerOf(kit.byId(tree, "blip:t1"), "tooltip"), /^login · web · blocked/);
});

test("two dish labels alike without their space keep it, and only those", async () => {
  fixture();
  host.agents[2] = agent("t3", "s2", "login", "working");
  const tree = (await mount({ view: "radar", groupBy: "none", labels: "always" })).render();
  assert.deepEqual(kit.texts(kit.byId(tree, "label:t1")), ["web / login"]);
  assert.deepEqual(kit.texts(kit.byId(tree, "label:t3")), ["api / login"]);
  assert.deepEqual(kit.texts(kit.byId(tree, "label:t2")), ["signup"]);
});

test("a click on a dish label opens the card, as on its blip", async () => {
  fixture();
  const { render } = await mount({ view: "radar", labels: "always" });
  kit.handlerOf(kit.byId(render(), "label:t1"), "on_mouse_down")({ button: "left", position: { x: 812, y: 140 } }, kit.fakeCx());
  kit.handlerOf(kit.byId(render(), "label:t1"), "on_click")({ click_count: 1 }, kit.fakeCx());
  assert.equal(host.overlays.length, 1);
  assert.equal(host.overlays[0].props.agent, "t1");
});

test("tab: false: a timeline copy draws no tab button, and its row only while there is an away line to show", async () => {
  const { normalizeProps } = await import("../mods/herdradar/props.js");
  assert.equal(normalizeProps({}).tab, true);
  assert.equal(normalizeProps({ tab: false }).tab, false);
  assert.equal(normalizeProps({ tab: "no" }).tab, true);
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h", tab: false });
    let tree = copy.render();
    assert.equal(kit.byId(tree, "expand:tab"), null);
    assert.equal(kit.byId(tree, "expand"), null, "no strip at rest");
    assert.deepEqual(kit.nodeOf(kit.byId(tree, "herdradar")).kids.map((k) => kit.idOf(kit.nodeOf(k))), ["timeline"]);
    await goAway(clock, copy, 12);
    tree = copy.render();
    assert.ok(awayOf(tree), "the away line still shows");
    assert.deepEqual(kit.nodeOf(kit.byId(tree, "expand")).kids.map((k) => kit.idOf(kit.nodeOf(k))), ["away-pill"]);
    kit.handlerOf(dismissOf(tree), "on_click")({}, kit.fakeCx());
    await copy.cx.settle();
    assert.equal(kit.byId(copy.render(), "expand"), null, "gone with the line");
  });
});

test("tab: false: the keyboard leaves a dismissed line for the timeline's toggle, never the tab button not drawn", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "timeline", window: "1h", tab: false });
    await goAway(clock, copy, 12);
    const moved = [];
    copy.view.expandFocus.focus = () => moved.push("tab");
    copy.view.toggleFocus.focus = () => moved.push("toggle");
    copy.view.awayDismissFocus.is_focused = () => true;
    const tree = copy.render();
    assert.ok(kit.byId(tree, "timeline-toggle"), "the toggle is drawn");
    kit.handlerOf(dismissOf(tree), "on_key_down")({ key: "enter" }, kit.fakeCx());
    assert.deepEqual(moved, ["toggle"]);
  });
});

test("tab: false beside a radar (view both): the row keeps its height, so the radar never resizes as an away line comes and goes", async () => {
  fixture();
  await withClock(DAY_START(), async (clock) => {
    const copy = await mount({ view: "both", window: "1h", tab: false });
    const side = (tree) => callArg(kit.byId(tree, "radar"), "w");
    let tree = copy.render();
    const before = side(tree);
    assert.equal(callArg(kit.byId(tree, "expand"), "h"), 22, "the row is there at rest");
    assert.equal(kit.byId(tree, "expand:tab"), null);
    await goAway(clock, copy, 12);
    tree = copy.render();
    assert.ok(awayOf(tree));
    assert.equal(side(tree), before);
    kit.handlerOf(dismissOf(tree), "on_click")({}, kit.fakeCx());
    tree = copy.render();
    assert.equal(awayOf(tree), null);
    assert.equal(side(tree), before);
  });
});
