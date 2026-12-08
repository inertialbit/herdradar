// The status header (view "status"): a small dish with the list's numbers on its rim, three lines
// of words, one press target doing what the radar's centre does, and a `tab` control.
import test from "node:test";
import assert from "node:assert/strict";
import { SENTINELS, agent, built, mount } from "./harness/view.js";
import { host } from "./harness/herdr.js";
import * as kit from "./harness/gpui-kit.js";
import { normalizeProps } from "../mods/herdradar/props.js";
import { textPx } from "../mods/herdradar/labels.js";

// Imported once the fakes are mapped in (harness/view.js).
const { statusSize, STATUS_SIZES, HEAD_FONT_PX, LINE_FONT_PX, DOT_OPACITY } = await import("../mods/herdradar/draw-status.js");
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
    agent("t1", "s1", "login", "blocked"), agent("t2", "s1", "lead", "working"),
    agent("t3", "s2", "deploy", "done"), agent("t4", "s2", "tests", "idle"), agent("t5", "s2", "lint", "working"),
  ];
  host.terminals = [];
}

const sized = (copy, width, height) => {
  kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width, height }, copy.cx);
  return copy.render();
};
const arg = (n, name) => n?.calls.find(([k]) => k === name)?.[1][0];
const ids = (tree, prefix) => kit.all(tree).map(kit.idOf).filter((id) => typeof id === "string" && id.startsWith(prefix));
const text = (tree, id) => kit.texts(kit.byId(tree, id)).join("");
// The rim's marks: each space's letter and its square's fill.
const rimNumbers = (tree) => Object.fromEntries(ids(tree, "key:").map((id) => [id.slice(4), text(tree, id)]));
const rimFills = (tree) => Object.fromEntries(ids(tree, "key:").map((id) => [id.slice(4), arg(kit.byId(tree, id), "bg")]));
const runs = (name) => host.actions.filter(([k, n]) => k === "run" && n === name);

test("view status is a view of its own; the others stay as they are", () => {
  assert.equal(normalizeProps({ view: "status" }).view, "status");
  assert.equal(normalizeProps({ view: "radar" }).view, "radar");
  assert.equal(normalizeProps({ view: "statuses" }).view, "both");
});

test("the size follows the block: the 132 px dish only at 176 px high and up (the strip and the header) and 300 px wide and up, 52 px from 92 px up, else 40 px", () => {
  assert.equal(statusSize(178, 320).dish, 132);
  assert.equal(statusSize(400, 640).dish, 354, "taller, a larger dish (reflow.harness.test.js)");
  assert.equal(statusSize(177.3, 320).dish, 132, "a fractional zoom's px still gets the tall size");
  assert.equal(statusSize(176, 300).dish, 132);
  for (const [h, w] of [[92, 320], [106, 320], [120, 320], [148, 320], [162, 320], [175, 320], [178, 299], [178, 240], [178, 280]]) {
    assert.equal(statusSize(h, w).dish, 52, `${h} x ${w}`);
    assert.equal(statusSize(h, w).numbers, false);
    assert.equal(statusSize(h, w).lines, 3);
  }
  for (const [h, w] of [[76, 320], [87, 320], [88, 320], [89, 320], [90, 320], [91, 320], [76, 600]]) {
    assert.equal(statusSize(h, w).dish, 40, `${h} x ${w}`);
    assert.equal(statusSize(h, w).lines, 2);
  }
  // Under the 30 px strip, inside the focus ring's 2 px border: at every height a size is picked
  // for, its dish and its lines fit, and the short one's three lines with 2 px to spare.
  const linesPx = (n) => 18 + 14 * (n - 1) + 5 * (n - 1);
  const content = (h) => h - 30 - 4;
  for (const h of [76, 87, 88, 89, 90, 91, 92, 106, 176, 177.3, 178]) {
    const s = statusSize(h, 320);
    assert.ok(content(h) >= s.dish, `${h}: ${content(h)} >= the ${s.dish} px dish`);
    assert.ok(content(h) >= linesPx(s.lines), `${h}: ${content(h)} >= ${linesPx(s.lines)} px of lines`);
    if (s.name === "short") assert.ok(content(h) - linesPx(3) >= 2, `${h}: 2 px to spare`);
  }
  assert.equal(content(92) - linesPx(3), 2);
  assert.equal(content(91) - linesPx(3), 1);
  assert.equal(content(76) - Math.max(linesPx(2), STATUS_SIZES.small.dish), 2);
});

test("178 px: the dish with each space's number on the rim, the headline, the split and who is next", async () => {
  fixture();
  const copy = await mount({ view: "status" });
  const tree = sized(copy, 320, 178);
  assert.equal(arg(kit.byId(tree, "status-dish"), "w"), 132);
  assert.deepEqual(rimNumbers(tree), { s1: "W", s2: "A", s3: "D" }, "each space's letter, no digits");
  // Each a rounded square in its space's colour, the letter in white; the current one outlined.
  const fills = rimFills(tree);
  assert.equal(new Set(Object.values(fills)).size, 3, "three colours");
  for (const id of ["key:s1", "key:s2", "key:s3"]) {
    const sq = kit.byId(tree, id);
    assert.ok(arg(sq, "rounded") > 0 && arg(sq, "w") === arg(sq, "h"), id);
    assert.ok(sq.calls.some(([k, a]) => k === "text_color" && a[0] === "#ffffff"), id);
  }
  assert.equal(arg(kit.byId(tree, "key:s1"), "border_color"), T.foreground, "the current space's square outlined");
  assert.equal(arg(kit.byId(tree, "key:s2"), "border_color"), undefined);
  assert.equal(text(tree, "status-headline"), "2 waiting on you");
  assert.equal(text(tree, "status-split"), "1 blocked · 1 done");
  const split = kit.all(kit.byId(tree, "status-split")).filter((n) => n.kids.some((k) => typeof k === "string"));
  assert.deepEqual(split.map((n) => arg(n, "text_color")), [T.blocked, T.muted, T.done], "each part in its status colour");
  assert.match(text(tree, "status-next"), /^Nextlogin.*web.*›$/);
  // No names on the dish: only digits are written there.
  for (const s of kit.texts(kit.byId(tree, "status-dish"))) assert.match(s, /^\p{Lu}$/u, "only the rim's letters");
  // Working and idle are muted dots, each kind one path; blocked and done their icons.
  assert.ok(kit.byId(tree, "mark:t2") && kit.byId(tree, "mark:t4"), "the working and idle agents' marks");
  const icons = kit.all(kit.byId(tree, "status-dish")).filter((n) => n.kind === "svg");
  assert.deepEqual(icons.map((n) => n.path).sort(), ["mods/herdradar/icons/agent-blocked.svg", "mods/herdradar/icons/agent-done.svg"]);
});

test("106 px: a 52 px dish, no rim numbers, a filled dot for blocked and an open ring for done, the same three lines", async () => {
  fixture();
  const copy = await mount({ view: "status" });
  const tree = sized(copy, 320, 106);
  assert.equal(arg(kit.byId(tree, "status-dish"), "w"), 52);
  assert.deepEqual(rimNumbers(tree), {});
  // Each a round box: the blocked one filled, the done one an outline.
  const markOf = (id) => kit.all(kit.byId(tree, id)).find((n) => n.calls.some(([k]) => k === "rounded_full"));
  assert.equal(arg(markOf("status-blocked"), "bg"), T.blocked);
  assert.equal(arg(markOf("status-done"), "border_color"), T.done);
  assert.equal(arg(markOf("status-done"), "bg"), undefined, "open");
  assert.equal(text(tree, "status-headline"), "2 waiting on you");
  assert.equal(text(tree, "status-split"), "1 blocked · 1 done");
});

test("at rest: All clear, the working and idle counts muted, no next line, and the header is no control", async () => {
  fixture();
  host.agents = [agent("t2", "s1", "lead", "working"), agent("t4", "s2", "tests", "idle"), agent("t5", "s2", "lint", "working")];
  const copy = await mount({ view: "status" });
  const tree = sized(copy, 320, 178);
  assert.equal(text(tree, "status-headline"), "All clear");
  assert.equal(text(tree, "status-split"), "2 working · 1 idle");
  assert.equal(text(tree, "status-next"), "");
  assert.equal(kit.handlerOf(kit.byId(tree, "status"), "on_click"), null);
  // The herd still shows: three muted dots.
  const dots = kit.nodeOf(kit.byId(tree, "status-marks")).kids.length;
  assert.equal(dots, 3);
});

test("no spaces and no agents: All clear and an empty dish, nothing else", async () => {
  fixture();
  host.spaces = [];
  host.agents = [];
  const copy = await mount({ view: "status" });
  const tree = sized(copy, 320, 178);
  assert.equal(text(tree, "status-headline"), "All clear");
  assert.equal(text(tree, "status-split"), "");
  assert.deepEqual(rimNumbers(tree), {});
  assert.equal(kit.byId(tree, "status-here"), null);
});

test("a press anywhere on the header goes to the most urgent agent, as the radar's centre does; Enter too", async () => {
  fixture();
  const copy = await mount({ view: "status" });
  const tree = sized(copy, 320, 178);
  const header = kit.byId(tree, "status");
  const real = Date.now;
  let now = real();
  Date.now = () => now;
  try {
    kit.handlerOf(header, "on_click")({ click_count: 1 }, kit.fakeCx());
    now += 1000;
    kit.handlerOf(header, "on_key_down")({ key: "enter", keystroke: "enter" }, kit.fakeCx());
  } finally {
    Date.now = real;
  }
  assert.deepEqual(runs("agent.focus").map(([, , a]) => a), [{ terminal: "t1" }, { terminal: "t1" }]);
  assert.ok(header.calls.some(([k]) => k === "track_focus"), "a keyboard stop");
  assert.ok(header.calls.some(([k]) => k === "hover"), "a hover");
});

test("with centerOpens the header opens that mod beside the header, as the centre does", async () => {
  fixture();
  const copy = await mount({ view: "status", centerOpens: "my-list" });
  const tree = sized(copy, 320, 178);
  const header = kit.byId(tree, "status");
  const cx = kit.fakeCx();
  kit.handlerOf(header, "on_mouse_down")({ button: "left", click_count: 1, position: { x: 30, y: 50 }, local_position: { x: 30, y: 10 } }, cx);
  kit.handlerOf(header, "on_click")({ click_count: 1 }, cx);
  assert.equal(host.overlays.length, 1);
  assert.equal(host.overlays[0].mod, "my-list");
  assert.deepEqual(host.overlays[0].props.anchor, { x: 0, y: 40, width: 320, height: 178 - 30, side: "right" });
  assert.equal(host.shared["overlay.open.my-list"], "overlay-1");
});

test("the tab control opens the large tab and nothing else", async () => {
  fixture();
  const copy = await mount({ view: "status" });
  const tree = sized(copy, 320, 178);
  const tab = kit.byId(tree, "status:tab");
  const cx = kit.fakeCx();
  kit.handlerOf(tab, "on_mouse_down")({ button: "left", click_count: 1, position: { x: 300, y: 10 } }, cx);
  kit.handlerOf(tab, "on_click")({ click_count: 1 }, cx);
  assert.equal(cx.stopped, 2, "its press and its click stay its own");
  assert.deepEqual(runs("tab.new").map(([, , a]) => [a.mod, a.props.view, a.props.large]), [["herdradar", "both", true]]);
  assert.equal(runs("agent.focus").length, 0);
});

test("the current space's arc is in the foreground colour and its mark outlined in it; it follows the space Herdr shows", async () => {
  fixture();
  const copy = await mount({ view: "status" });
  let tree = sized(copy, 320, 178);
  const colour = (tr, s) => arg(kit.byId(tr, `key:${s}`), "border_color") ?? null;
  assert.equal(kit.byId(tree, "status-here").background.color, T.foreground);
  assert.deepEqual(["s1", "s2", "s3"].map((s) => colour(tree, s)), [T.foreground, null, null]);
  const fills = ["s1", "s2", "s3"].map((s) => arg(kit.byId(tree, `key:${s}`), "bg"));
  host.spaces = host.spaces.map((s) => ({ ...s, active: s.id === "s3" }));
  tree = copy.render();
  assert.deepEqual(["s1", "s2", "s3"].map((s) => colour(tree, s)), [null, null, T.foreground]);
  assert.deepEqual(["s1", "s2", "s3"].map((s) => arg(kit.byId(tree, `key:${s}`), "bg")), fills, "the colours stay; nothing dimmed");
  // Nothing is filtered or dimmed: every agent is still drawn.
  assert.equal(kit.all(kit.byId(tree, "status-dish")).filter((n) => n.kind === "svg").length, 2);
});

test("the rim's marks are the list's squares, letter and colour, also after a space is added, closed or reordered", async () => {
  fixture();
  const status = await mount({ view: "status" });
  const list = await mount({ view: "timeline" });
  const chips = async () => {
    await built(list);
    const tree = list.render();
    return Object.fromEntries(ids(tree, "mark:").map((id) => [id.slice(5), [text(tree, id), arg(kit.byId(tree, id), "bg")]]));
  };
  const agree = async (tag) => {
    const shown = sized(status, 320, 178);
    const rim = Object.fromEntries(Object.entries(rimNumbers(shown)).map(([k, v]) => [k, [v, rimFills(shown)[k]]]));
    assert.deepEqual(rim, await chips(), tag);
    assert.ok(Object.keys(rim).length >= 2, tag);
  };
  await agree("at first");
  host.spaces = [...host.spaces, { id: "s4", name: "ops", tabs: [] }];
  await agree("a space added");
  host.spaces = host.spaces.filter((s) => s.id !== "s2");
  host.agents = host.agents.filter((a) => a.space !== "s2");
  await agree("a space closed");
  host.spaces = [host.spaces[2], host.spaces[0], host.spaces[1]];
  await agree("reordered");
  assert.equal(rimNumbers(status.render()).s4, "O");
  // A space Herdr does not list yet, known from an agent: the same letter and colour in both.
  host.agents = [...host.agents, agent("t9", "s7", "probe", "blocked", { space_name: "lab" })];
  await agree("a space only an agent names");
});

test("the words fit a 320 px column at 148 px: a single-digit count, the split and All clear, by the generous estimate", () => {
  const room = 320 - STATUS_SIZES.tall.left - STATUS_SIZES.tall.dish - 12 - 12;
  for (const s of ["9 waiting on you", "All clear"]) assert.ok(textPx(s, HEAD_FONT_PX) <= room, s);
  for (const s of ["9 blocked · 9 done", "9 working · 9 idle"]) assert.ok(textPx(s, LINE_FONT_PX) <= room, s);
});

test("static at rest: nothing loops or turns, a sample that changes nothing works nothing out again; in the tall size each agent's mark is 2 elements (a working or idle dot), 3 (a waiting icon on its disc), one fewer when drawn as its own control", async () => {
  fixture();
  // A herd of 16 in four spaces: two blocked, two done, the rest working and idle.
  host.spaces = [...host.spaces, { id: "s4", name: "ops", tabs: [] }];
  const statuses = ["blocked", "done", "working", "idle", "working", "working", "idle", "working"];
  host.agents = Array.from({ length: 16 }, (_, i) => agent(`t${i}`, `s${1 + (i % 4)}`, `a${i}`, statuses[i % 8]));
  for (const h of [178, 106]) {
    const copy = await mount({ view: "status" });
    let tree = sized(copy, 320, h);
    assert.equal(kit.all(tree).filter((n) => n.calls.some(([k]) => k === "loop" || k === "spin")).length, 0, `${h}: nothing moves`);
    await copy.cx.tick();
    copy.render();
    const pic = copy.view.pic, before = copy.cx.notified;
    await copy.cx.tick();
    await copy.cx.tick();
    tree = copy.render();
    // A sample asks for one render (it sends Herdr the agent order again); with nothing changed
    // the picture, and so the header's dish and marks, is the one worked out before.
    assert.ok(copy.cx.notified - before <= 2, `${h}: one render a sample`);
    assert.equal(copy.view.pic, pic, `${h}: nothing worked out again`);
    if (h === 178) {
      // The marks' layer, then per agent its control and its dot, or its control, disc and icon; a
      // control with no room past its mark is drawn as the mark itself, one element fewer.
      const waiting = host.agents.filter((a) => a.status === "blocked" || a.status === "done").length;
      const own = kit.nodeOf(kit.byId(tree, "status-marks")).kids.filter((m) => kit.nodeOf(m).calls.some(([k]) => k === "rounded_full")).length;
      assert.equal(kit.all(kit.byId(tree, "status-marks")).length, 1 + 2 * (16 - waiting) + 3 * waiting - own);
    } else assert.equal(kit.byId(tree, "status-marks"), null, "the short dish: no control per mark");
  }
});

test("an interrupt pulses the small dish's centre, then leaves a still ring", async () => {
  fixture();
  host.agents = [agent("t1", "s1", "login", "blocked")];
  const copy = await mount({ view: "status" });
  copy.view.pulseUntil = Date.now() + 10000;
  copy.view.pic = null;
  // An interrupt held by the item, as a provider gives it.
  copy.view.drawn = (items) => items.map((it) => ({ ...it, interrupt: true }));
  copy.view.version++;
  let tree = sized(copy, 320, 178);
  const looping = (tr) => kit.all(kit.byId(tr, "status-dish")).filter((n) => n.calls.some(([k]) => k === "loop"));
  assert.equal(looping(tree).length, 1);
  copy.view.pulseUntil = 0;
  tree = copy.render();
  assert.equal(looping(tree).length, 0);
  assert.ok(kit.all(kit.byId(tree, "status-dish")).some((n) => arg(n, "border_color") === T.blocked), "the still ring");
  assert.match(arg(kit.byId(tree, "status"), "tooltip"), /interrupt/);
});

test("at 240, 280, 300 and 320 px wide, both heights: the dish that fits, and every line shrinks to an ellipsis, the split's parts included", async () => {
  for (const width of [240, 280, 300, 320]) {
    for (const height of [178, 106]) {
      fixture();
      const copy = await mount({ view: "status" });
      const tree = sized(copy, width, height);
      const tag = `${width} x ${height}`;
      const dish = arg(kit.byId(tree, "status-dish"), "w");
      assert.equal(dish, height === 178 && width >= 300 ? 132 : 52, tag);
      const words = kit.byId(tree, "status-words");
      assert.ok(words.calls.some(([k]) => k === "min_w") && words.calls.some(([k]) => k === "flex_1"), `${tag}: the column shrinks`);
      const cuts = (n) => n.calls.some(([k]) => k === "text_ellipsis") && arg(n, "min_w") === 0;
      assert.ok(kit.byId(tree, "status-headline").calls.some(([k]) => k === "text_ellipsis"), `${tag}: headline`);
      const parts = kit.all(kit.byId(tree, "status-split")).filter((n) => n.kids.some((k) => typeof k === "string" && k !== " · "));
      assert.equal(parts.length, 2, tag);
      for (const part of parts) assert.ok(cuts(part), `${tag}: ${kit.texts(part)} shrinks with an ellipsis`);
      const next = kit.all(kit.byId(tree, "status-next")).filter((n) => n.calls.some(([k]) => k === "text_ellipsis"));
      // "login" is no longer than the letters a name keeps: drawn whole, only the space shrinks.
      assert.deepEqual(next.map(kit.idOf), ["next-space"], `${tag}: the space shrinks`);
      assert.ok(next.every(cuts), `${tag}: the space to nothing`);
      assert.ok(kit.byId(tree, "next-agent").calls.some(([k]) => k === "flex_none"), `${tag}: the short name whole`);
      // The tall size leaves the words at least this much room by the estimate at its narrowest.
      if (dish === 132) assert.ok(width - STATUS_SIZES.tall.left - 132 - 12 - 12 >= 136, tag);
    }
  }
});

test("the dish's slices come from the picture's guarded list of spaces: a throwing spaces() at render breaks nothing", async () => {
  fixture();
  const copy = await mount({ view: "status" });
  sized(copy, 320, 178);
  copy.view.pic = null;
  const real = host.spaces;
  // spaces() fails from here on: the picture reads its own guarded copy (empty), and nothing throws.
  Object.defineProperty(host, "spaces", { get() { throw new Error("no spaces"); }, configurable: true });
  try {
    assert.doesNotThrow(() => copy.render());
  } finally {
    Object.defineProperty(host, "spaces", { value: real, writable: true, configurable: true });
  }
});

test("every line height in the header, the column and the large view is px or a small multiple of the font size", async () => {
  const bad = (tree) => kit.all(tree).flatMap((n) => n.calls.filter(([k]) => k === "line_height").map(([, [v]]) => v))
    .filter((v) => !(typeof v === "string" ? /^\d+(\.\d+)?px$/.test(v) : v <= 3));
  for (const [props, w, h] of [[{ view: "status" }, 320, 178], [{ view: "status" }, 320, 106], [{ view: "both" }, 360, 720], [{ view: "timeline" }, 320, 600], [{ view: "radar" }, 320, 320]]) {
    fixture();
    const copy = await mount(props);
    const tree = sized(copy, w, h);
    assert.deepEqual(bad(tree), [], `${props.view} ${h}`);
  }
  fixture();
  const tree = sized(await mount({ view: "status" }), 320, 178);
  for (const id of ["status-headline", "status-split", "status-next"]) {
    assert.match(String(arg(kit.byId(tree, id), "line_height")), /^\d+px$/, `${id}: a px line`);
  }
});

test("the next line: the space gives way first, the agent's name keeps about 5 letters, the wait is never cut", async () => {
  fixture();
  host.agents[0] = agent("t1", "s1", "authentication-service", "blocked", { space_name: "a-very-long-space-name" });
  host.spaces[0].name = "a-very-long-space-name";
  const copy = await mount({ view: "status" });
  const tree = sized(copy, 240, 178);
  const part = (id) => kit.nodeOf(kit.byId(tree, id));
  assert.equal(kit.byId(tree, "next-space"), null, "no room: the space is left out first");
  assert.deepEqual(kit.texts(part("next-agent")), ["authentication-service"]);
  assert.ok(part("next-agent").calls.some(([k]) => k === "text_ellipsis"), "the name is cut");
  // A short name keeps all of itself.
  fixture();
  const short = sized(await mount({ view: "status" }), 240, 178);
  const n = kit.nodeOf(kit.byId(short, "next-agent"));
  assert.equal(arg(n, "min_w"), undefined, "no width of its own: it takes only its text's");
  assert.ok(n.calls.some(([k]) => k === "flex_none"));
});

test("the working and idle dots: 2 px in the tall size, 1.5 px in the short, working at 0.9 and idle at 0.6 of muted", () => {
  assert.deepEqual([STATUS_SIZES.tall.dot, STATUS_SIZES.short.dot], [2, 1.5]);
  assert.deepEqual(DOT_OPACITY, { working: 0.9, idle: 0.6 });
});

// The words' column: the block less the dish, its padding, the gap and the room at the right.
const columnOf = (width, height) => {
  const size = statusSize(height, width);
  return width - size.left - size.dish - 12 - 12;
};

test("the next line always keeps its wait whole: the space, then ›, then Next, then the name's few letters give way", async () => {
  const MIN_MS = 60000;
  const waits = [["14m", 14 * MIN_MS], ["2h 5m", 125 * MIN_MS], ["3d 4h", (3 * 24 + 4) * 60 * MIN_MS]];
  for (const width of [240, 260, 280, 300, 320, 360]) {
    for (const height of [178, 106]) {
      for (const [name, space] of [["api", "web"], ["authentication-service", "a-very-long-space-name"]]) {
        for (const [waitText, ago] of waits) {
          fixture();
          host.agents[0] = agent("t1", "s1", name, "blocked", { space_name: space, since: Date.now() - ago });
          const tree = sized(await mount({ view: "status" }), width, height);
          const tag = `${width} x ${height}, ${name}, ${waitText}`;
          const row = kit.nodeOf(kit.byId(tree, "status-next"));
          const parts = row.kids.map(kit.nodeOf);
          const texts = parts.map((n) => kit.texts(n).join(""));
          const wait = parts.find((n) => kit.idOf(n) === "next-wait");
          assert.ok(wait, `${tag}: the wait is drawn`);
          assert.ok(kit.texts(wait).join("").endsWith(waitText), `${tag}: ${texts}`);
          assert.ok(wait.calls.some(([k]) => k === "flex_none"), `${tag}: never cut`);
          assert.ok(!texts.includes(""), `${tag}: no empty part`);
          // Drawn widths: a part that cannot shrink at its text's width, one that can at its least.
          const least = (n) => (n.calls.some(([k]) => k === "flex_none") ? textPx(kit.texts(n).join(""), LINE_FONT_PX) : arg(n, "min_w") ?? 0);
          const gap = arg(row, "gap") ?? 0;
          const sum = parts.reduce((s, n) => s + least(n), 0) + gap * (parts.length - 1);
          assert.ok(sum <= columnOf(width, height) + 1e-9, `${tag}: ${sum} in ${columnOf(width, height)} (${texts})`);
          // The order of giving way: the agent is there while Next is; Next while › is; › while the space is.
          const has = (id) => parts.some((n) => kit.idOf(n) === id);
          assert.ok(has("next-agent"), tag);
          if (has("next-space")) assert.ok(has("next-more"), `${tag}: › kept while the space is`);
          if (has("next-more")) assert.ok(has("next-word"), `${tag}: Next kept while › is`);
        }
      }
    }
  }
  // Room enough: everything, the space included.
  fixture();
  host.agents[0] = agent("t1", "s1", "api", "blocked", { space_name: "web", since: Date.now() - 14 * MIN_MS });
  const wide = kit.nodeOf(kit.byId(sized(await mount({ view: "status" }), 360, 178), "status-next")).kids.map((n) => kit.idOf(kit.nodeOf(n)));
  assert.deepEqual(wide, ["next-word", "next-agent", "next-space", "next-wait", "next-more"]);
});

test("the next line's parts sit one 5 px gap apart from the left, each as wide as its text: nothing stretches, nothing empty", async () => {
  for (const [width, height, name, space] of [[360, 178, "api", "web"], [240, 106, "api", "web"], [240, 106, "authentication-service", "a-very-long-space-name"]]) {
    fixture();
    host.agents[0] = agent("t1", "s1", name, "blocked", { space_name: space, since: Date.now() - 14 * 60000 });
    const tree = sized(await mount({ view: "status" }), width, height);
    const row = kit.nodeOf(kit.byId(tree, "status-next"));
    const tag = `${width} x ${height} ${name}`;
    assert.equal(arg(row, "gap"), 5, tag);
    for (const k of ["justify_between", "justify_around", "justify_evenly", "justify_end", "justify_center"]) assert.ok(!row.calls.some(([c]) => c === k), `${tag}: ${k}`);
    for (const part of row.kids.map(kit.nodeOf)) {
      const words = kit.texts(part).join("");
      assert.ok(words.length > 0, `${tag}: no empty part`);
      for (const k of ["flex_1", "flex_grow", "flex_auto", "w_full", "w", "size_full"]) assert.ok(!part.calls.some(([c]) => c === k), `${tag}: ${kit.idOf(part)} ${k}`);
      assert.ok((arg(part, "min_w") ?? 0) <= textPx(words, LINE_FONT_PX), `${tag}: ${kit.idOf(part)} no wider than its text`);
      assert.equal(arg(part, "ml"), undefined, `${tag}: ${kit.idOf(part)} no margin`);
      if (kit.idOf(part) === "next-agent" && [...name].length <= 5) assert.ok(part.calls.some(([k]) => k === "flex_none") && arg(part, "min_w") === undefined, `${tag}: a short name is its text`);
    }
  }
});

test("a space's colour is the one Herdr's spaces list keeps: read from the shared value, given by its rule when missing, written outside render only when it changed", async () => {
  fixture();
  host.shared["space.colors"] = { s1: "ansi5", gone: "ansi1" };
  const copy = await mount({ view: "timeline" });
  let writes = 0;
  const real = host.shared;
  host.shared = new Proxy(real, { set(t, k, v) { writes++; t[k] = v; return true; } });
  copy.render();
  assert.equal(writes, 0, "never from render");
  await copy.cx.tick();
  assert.deepEqual(host.shared["space.colors"], { s1: "ansi5", s2: "ansi6", s3: "ansi3" }, "kept, given by the rule, a closed one dropped");
  const fill = (id) => kit.byId(copy.render(), `mark:${id}`).calls.find(([k]) => k === "bg")[1][0];
  assert.equal(fill("s1"), "#8b7cf6", "the stored colour, filled as Herdr fills it");
  const after = writes;
  await copy.cx.tick();
  assert.equal(writes, after, "nothing new: nothing written");
  host.shared = real;
});

test("a colour write that throws stops no sample, and nothing is written while Herdr lists no space", async () => {
  fixture();
  const copy = await mount({ view: "timeline" });
  const real = host.shared;
  host.shared = new Proxy({}, { set() { throw new Error("no shared values"); } });
  try {
    await copy.cx.tick();
    await copy.cx.tick();
    assert.equal(copy.view.busy, false, "the samples went on");
  } finally {
    host.shared = real;
  }
  fixture();
  host.spaces = [];
  host.shared["space.colors"] = { s1: "ansi5", s2: "#123456" };
  const empty = await mount({ view: "timeline" });
  await empty.cx.tick();
  assert.deepEqual(host.shared["space.colors"], { s1: "ansi5", s2: "#123456" }, "kept as they were");
});

// The press target's ancestors and the strip's: which node holds which.
const contains = (outer, inner) => kit.all(outer).includes(inner);
const PRESS = /^on_(mouse_down|mouse_up|click|key_down)|^track_focus$|^occlude$|^tab_index$/;

test("a 30 px grip strip, as tall as the tab bar, spans the top of the block, outside the press target, with no handler, no border and no fill of its own, and holds the tab button at its right", async () => {
  const { STRIP_H } = await import("../mods/herdradar/draw-status.js");
  assert.equal(STRIP_H, 30);
  for (const [props, h] of [[{ view: "status", centerOpens: "my-list" }, 178], [{ view: "status" }, 106], [{ view: "status" }, 162], [{ view: "status" }, 148], [{ view: "status" }, 90], [{ view: "status" }, 76]]) {
    fixture();
    const tree = sized(await mount(props), 320, h);
    const tag = `${h}`;
    const block = kit.byId(tree, "status-block");
    const strip = kit.byId(tree, "status-grip");
    const grip = kit.byId(tree, "status-grip-mark");
    const body = kit.byId(tree, "status");
    assert.ok(block && strip && grip && body, tag);
    assert.deepEqual(kit.nodeOf(block).kids.map((k) => kit.idOf(kit.nodeOf(k))), ["status-grip", "status"], `${tag}: the strip above the header`);
    assert.equal(arg(strip, "h"), 30);
    assert.ok(strip.calls.some(([k]) => k === "w_full"), `${tag}: the full width`);
    assert.ok(["items_center", "justify_center"].every((c) => strip.calls.some(([k]) => k === c)), `${tag}: the grip mark centred`);
    assert.deepEqual([arg(grip, "w"), arg(grip, "h")], [24, 2]);
    assert.equal(arg(grip, "bg"), T.border);
    // One surface with the header: the block's chrome shows through, and no line at its foot.
    for (const n of [block, strip]) {
      for (const [k] of n.calls) assert.doesNotMatch(k, /^bg$|^border/, `${tag}: ${kit.idOf(n)} ${k}`);
    }
    assert.equal(arg(kit.byId(tree, "herdradar"), "bg"), T.chrome);
    for (const n of [block, strip, grip]) {
      for (const [k] of n.calls) assert.doesNotMatch(k, PRESS, `${tag}: ${kit.idOf(n)} ${k}`);
    }
    for (const n of kit.all(strip).filter((x) => !contains(kit.byId(tree, "status:tab"), x))) {
      for (const [k] of n.calls) assert.doesNotMatch(k, PRESS, `${tag}: nothing in the strip but the tab takes a press (${kit.idOf(n)} ${k})`);
    }
    assert.deepEqual(kit.nodeOf(strip).kids.map((k) => kit.idOf(kit.nodeOf(k))), ["status-grip-mark", "status:tab"], `${tag}: nothing else in the strip`);
    assert.ok(!contains(body, strip) && !contains(body, kit.byId(tree, "status:tab")), `${tag}: the press target holds neither`);
    // The block's root has no handler that takes a press either.
    for (const [k] of kit.nodeOf(kit.byId(tree, "herdradar")).calls) assert.doesNotMatch(k, /^on_mouse_down$|^on_click$|^occlude$/);
  }
});

test("the block grows by the strip: 178 px for the tall header (from 176), 106 for the short (from 92); 162 and 148 draw the short one, 90 and 76 the small one, nothing clipped", async () => {
  assert.equal(statusSize(178, 320).name, "tall");
  assert.equal(statusSize(176, 320).name, "tall");
  assert.equal(statusSize(175, 320).name, "short");
  assert.equal(statusSize(178, 299).name, "short");
  for (const h of [162, 148, 106, 92]) assert.equal(statusSize(h, 320).name, "short", `${h}`);
  for (const h of [91, 90, 76]) assert.equal(statusSize(h, 320).name, "small", `${h}`);
  // Under the strip and inside the ring's 2 px border: 92 - 30 - 4 = 58 for a 52 px dish and three
  // lines (18 + 14 + 14 + 2 * 5 = 56) with 2 px to spare; 76 - 30 - 4 = 42 for a 40 px dish and two (18 + 14 + 5).
  assert.ok(92 - 30 - 4 >= 2 + Math.max(STATUS_SIZES.short.dish, 18 + 14 + 14 + 2 * 5));
  assert.ok(76 - 30 - 4 >= Math.max(STATUS_SIZES.small.dish, 18 + 14 + 5));
  for (const [h, dish, lines] of [[162, 52, 3], [148, 52, 3], [92, 52, 3], [90, 40, 2], [76, 40, 2]]) {
    fixture();
    const tree = sized(await mount({ view: "status" }), 320, h);
    assert.equal(arg(kit.byId(tree, "status-dish"), "w"), dish, `${h}`);
    const words = kit.nodeOf(kit.byId(tree, "status-words")).kids.map((k) => kit.idOf(kit.nodeOf(k)));
    assert.deepEqual(words, ["status-headline", "status-split", "status-next"].slice(0, lines), `${h}`);
  }
  // The small one keeps the counts: who is next is in the header's label and the list.
  fixture();
  const small = sized(await mount({ view: "status" }), 320, 76);
  assert.equal(text(small, "status-headline"), "2 waiting on you");
  assert.equal(text(small, "status-split"), "1 blocked · 1 done");
  assert.ok(kit.all(kit.byId(small, "status-blocked")).some((n) => n.calls.some(([k]) => k === "rounded_full")), "a round box");
});

test("the strip's tab button: 16 px high, centred in the strip and wholly inside it, 8 px from its right, 10 px text on a 12 px line, its ring inside its own box", async () => {
  const { STRIP_H } = await import("../mods/herdradar/draw-status.js");
  for (const h of [178, 106, 76]) {
    fixture();
    const tab = kit.byId(sized(await mount({ view: "status" }), 320, h), "status:tab");
    const top = arg(tab, "top"), height = arg(tab, "h");
    assert.equal(height, 16);
    assert.equal(arg(tab, "right"), 8);
    assert.ok(top >= 0 && top + height <= STRIP_H, `${h}: ${top}..${top + height} in 0..${STRIP_H}`);
    assert.equal(top, (STRIP_H - height) / 2, `${h}: centred`);
    // The ring is a border inside that height (border-box), clear until focused.
    const ring = arg(tab, "border");
    const inner = height - 2 * ring;
    const line = arg(tab, "line_height");
    assert.equal(arg(tab, "text_size"), 10);
    assert.match(String(line), /^\d+(\.\d+)?px$/);
    assert.ok(parseFloat(line) >= 1.2 * 10 && parseFloat(line) <= inner, `${h}: a ${line} line in a ${inner} px content box`);
    assert.ok(!tab.calls.some(([k]) => k === "overflow_hidden"), "nothing clips the text");
  }
});
