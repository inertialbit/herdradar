import { test } from "node:test";
import assert from "node:assert/strict";
import { RINGS, WAIT_PAD, layoutRadar, messageArcs, MSG_ARC_MS } from "../mods/herdradar/radar.js";
import { normalizeProps } from "../mods/herdradar/props.js";
import { visible } from "../mods/herdradar/model.js";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const MIN = 60_000;
const props = (over = {}) => normalizeProps(over);

const item = (key, space, status = "working", over = {}) => ({
  key, space, spaceName: `name-${space}`, tab: `tab-${key}`, app: "claude-code",
  status, sub: false, parent: null, ...over,
});

const radius = (b) => Math.hypot(b.x, b.y);
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg ?? ""} ${a} != ${b}`);

test("RINGS holds the ring bounds in units of the radius", () => {
  assert.equal(RINGS.core, 0.18);
  assert.deepEqual(RINGS.blocked, { inner: 0.18, outer: 0.46 });
  assert.deepEqual(RINGS.done, { inner: 0.46, outer: 0.72 });
  assert.deepEqual(RINGS.working, { inner: 0.72, outer: 0.95 });
  assert.equal(RINGS.idle, 0.9);
  assert.equal(WAIT_PAD, 0.04);
});

test("three spaces with 3, 2 and 1 agents get slices of π, 2π/3 and π/3, from the top, clockwise", () => {
  const items = [
    item("a1", "s1"), item("a2", "s1"), item("a3", "s1"),
    item("b1", "s2"), item("b2", "s2"),
    item("c1", "s3"),
  ];
  const { slices } = layoutRadar(items, props(), new Map(), NOW);
  assert.deepEqual(slices.map((s) => s.space), ["s1", "s2", "s3"]);
  assert.deepEqual(slices.map((s) => s.name), ["name-s1", "name-s2", "name-s3"]);
  const widths = slices.map((s) => s.a1 - s.a0);
  close(widths[0], Math.PI);
  close(widths[1], (2 * Math.PI) / 3);
  close(widths[2], Math.PI / 3);
  close(slices[0].a0, 0);
  close(slices[1].a0, slices[0].a1);
  close(slices[2].a1, 2 * Math.PI);
});

test("a listed space with no visible agent still has a slice of weight 1, in Herdr's order", () => {
  const items = [item("a1", "s2"), item("a2", "s2")];
  const spaces = [{ space: "s1", name: "alpha" }, { space: "s2", name: "beta" }, { space: "s3", name: "gamma" }];
  const { slices } = layoutRadar(items, props(), new Map(), NOW, spaces);
  assert.deepEqual(slices.map((s) => [s.space, s.name]), [["s1", "alpha"], ["s2", "beta"], ["s3", "gamma"]]);
  const widths = slices.map((s) => s.a1 - s.a0);
  close(widths[0], Math.PI / 2);
  close(widths[1], Math.PI);
  close(widths[2], Math.PI / 2);
});

test("an agent in a space missing from the list still gets a slice, after the listed ones", () => {
  const items = [item("a1", "s9")];
  const { slices, blips } = layoutRadar(items, props(), new Map(), NOW, [{ space: "s1", name: "alpha" }]);
  assert.deepEqual(slices.map((s) => s.space), ["s1", "s9"]);
  assert.equal(blips.length, 1);
});

test("each blip sits inside its own slice, away from the boundaries", () => {
  const items = [item("a2", "s1"), item("a1", "s1"), item("b1", "s2", "blocked")];
  const { slices, blips } = layoutRadar(items, props(), new Map(), NOW);
  for (const b of blips) {
    const s = slices.find((x) => x.space === items.find((i) => i.key === b.key).space);
    let a = Math.atan2(b.x, -b.y);
    if (a < 0) a += 2 * Math.PI;
    assert.ok(a > s.a0 && a < s.a1, `${b.key} at ${a} outside ${s.a0}..${s.a1}`);
  }
  // ordered by key inside the slice: a1 comes before a2 going clockwise
  const angle = (k) => { const b = blips.find((x) => x.key === k); return Math.atan2(b.x, -b.y); };
  assert.ok(angle("a1") < angle("a2"));
});

test("a waiting blip drifts from the outer padded edge to the inner one over driftMinutes", () => {
  const { inner, outer } = RINGS.blocked;
  const items = [item("half", "s1", "blocked"), item("long", "s1", "blocked"), item("unknown", "s1", "blocked"), item("fresh", "s1", "done")];
  const waits = new Map([["half", NOW - 15 * MIN], ["long", NOW - 90 * MIN], ["unknown", null], ["fresh", NOW]]);
  const { blips } = layoutRadar(items, props({ driftMinutes: 30 }), waits, NOW);
  const r = (k) => radius(blips.find((b) => b.key === k));
  close(r("half"), ((outer - WAIT_PAD) + (inner + WAIT_PAD)) / 2, "half");
  close(r("long"), inner + WAIT_PAD, "long");
  close(r("unknown"), outer - WAIT_PAD, "unknown");
  close(r("fresh"), RINGS.done.outer - WAIT_PAD, "fresh");
});

test("importance is a floor on the drift: an important wait starts further in and never moves back out", () => {
  const { inner, outer } = RINGS.blocked;
  const span = outer - inner - 2 * WAIT_PAD;
  const at = (fraction) => outer - WAIT_PAD - span * fraction;
  const importance = { unknown: 0.8, fresh: 0.8, half: 0.2, long: 0.2, none: null };
  const items = Object.entries(importance).map(([k, n]) => item(k, "s1", "blocked", { importance: n }));
  const waits = new Map([["unknown", null], ["fresh", NOW], ["half", NOW - 15 * MIN], ["long", NOW - 90 * MIN], ["none", NOW]]);
  const { blips } = layoutRadar(items, props({ driftMinutes: 30 }), waits, NOW);
  const r = (k) => radius(blips.find((b) => b.key === k));
  close(r("unknown"), at(0.8), "unknown wait, important");
  close(r("fresh"), at(0.8), "just began, important");
  close(r("half"), at(0.5), "the wait has passed the floor");
  close(r("long"), at(1), "fully drifted");
  close(r("none"), at(0), "no importance given");
});

test("importance works in the done ring too, and does not move working or idle blips", () => {
  const items = ["d", "w", "i"].map((k, n) => item(k, "s1", ["done", "working", "idle"][n], { importance: 1 }));
  const { blips } = layoutRadar(items, props(), new Map(), NOW);
  const r = (k) => radius(blips.find((b) => b.key === k));
  close(r("d"), RINGS.done.inner + WAIT_PAD);
  close(r("w"), (RINGS.working.inner + RINGS.working.outer) / 2);
  close(r("i"), RINGS.idle);
});

test("a blip with no entry in waits counts as an unknown wait", () => {
  const { blips } = layoutRadar([item("x", "s1", "done")], props(), new Map(), NOW);
  close(radius(blips[0]), RINGS.done.outer - WAIT_PAD);
});

test("working blips sit at the middle of their ring; idle blips at 0.90", () => {
  const items = [item("w", "s1", "working"), item("i", "s1", "idle")];
  const { blips } = layoutRadar(items, props(), new Map([["w", NOW - 99 * MIN]]), NOW);
  close(radius(blips.find((b) => b.key === "w")), (RINGS.working.inner + RINGS.working.outer) / 2);
  close(radius(blips.find((b) => b.key === "i")), RINGS.idle);
});

test("blips carry key, x, y, status and sub, with x and y in -1..1", () => {
  const items = [item("a", "s1", "blocked", { sub: true }), item("b", "s2", "working")];
  const { blips } = layoutRadar(items, props(), new Map(), NOW);
  assert.deepEqual(Object.keys(blips[0]).sort(), ["key", "status", "sub", "x", "y"]);
  assert.equal(blips.find((b) => b.key === "a").sub, true);
  for (const b of blips) assert.ok(Math.abs(b.x) <= 1 && Math.abs(b.y) <= 1);
});

test("the same input twice gives identical positions, whatever the input order", () => {
  const items = [item("a1", "s1", "blocked"), item("a2", "s1"), item("b1", "s2", "done"), item("b2", "s2")];
  const waits = new Map([["a1", NOW - 5 * MIN]]);
  const one = layoutRadar(items, props(), waits, NOW);
  const two = layoutRadar(items, props(), waits, NOW);
  assert.deepEqual(one, two);
  // angles do not depend on the clock or on the order items arrive in (within a space)
  const later = layoutRadar([items[1], items[0], items[3], items[2]], props(), waits, NOW + 7 * MIN);
  const angle = (r, k) => { const b = r.blips.find((x) => x.key === k); return Math.atan2(b.x, -b.y); };
  for (const k of ["a1", "a2", "b1", "b2"]) close(angle(one, k), angle(later, k), k);
});

test("groupBy none: no slices, agents spread evenly around the full circle by key", () => {
  const items = [item("c", "s2"), item("a", "s1"), item("b", "s1"), item("d", "s3")];
  const { slices, blips } = layoutRadar(items, props({ groupBy: "none" }), new Map(), NOW);
  assert.deepEqual(slices, []);
  const angles = ["a", "b", "c", "d"].map((k) => {
    const b = blips.find((x) => x.key === k);
    const a = Math.atan2(b.x, -b.y);
    return a < 0 ? a + 2 * Math.PI : a;
  });
  for (let i = 1; i < angles.length; i++) close(angles[i] - angles[i - 1], Math.PI / 2);
});

test("angle 0 is the top and y grows downward", () => {
  // one space, one agent: it sits in the middle of the full-circle slice, at the bottom
  const { blips } = layoutRadar([item("a", "s1")], props(), new Map(), NOW);
  close(blips[0].x, 0);
  assert.ok(blips[0].y > 0);
});

test("the layout carries slices and blips only", () => {
  assert.deepEqual(Object.keys(layoutRadar([], props(), new Map(), NOW)).sort(), ["blips", "slices"]);
});

// Slots come from every agent of a space; blips only from the shown ones.
const angleOf = (r, k) => {
  const b = r.blips.find((x) => x.key === k);
  const a = Math.atan2(b.x, -b.y);
  return a < 0 ? a + 2 * Math.PI : a;
};
const shownLayout = (all, over = {}) => {
  const p = props(over);
  return layoutRadar(visible(all, p, "radar"), p, new Map(), NOW, undefined, all);
};
const herd = (status) => [
  item("a1", "s1", "blocked"), item("a2", "s1", status), item("a3", "s1", "working"),
  item("b1", "s2", "done"), item("b2", "s2", "working"),
];

test("hiding an idle agent leaves every other blip and every slice boundary where it was", () => {
  const all = herd("idle");
  const shown = shownLayout(all, { showIdle: true });
  const hidden = shownLayout(all);
  assert.equal(hidden.blips.find((b) => b.key === "a2"), undefined);
  assert.deepEqual(hidden.slices, shown.slices);
  for (const k of ["a1", "a3", "b1", "b2"]) close(angleOf(hidden, k), angleOf(shown, k), k);
});

test("an agent going done to idle does not move its neighbours", () => {
  const before = shownLayout(herd("done"));
  const after = shownLayout(herd("idle"));
  assert.deepEqual(after.slices, before.slices);
  for (const k of ["a1", "a3", "b1", "b2"]) close(angleOf(after, k), angleOf(before, k), k);
  // The hidden agent's slot stays empty: a gap between a1 and a3.
  close(angleOf(after, "a3") - angleOf(after, "a1"), 2 * (angleOf(before, "a2") - angleOf(before, "a1")));
});

test("groupBy none: hiding an agent leaves the others where they were around the circle", () => {
  const before = shownLayout(herd("done"), { groupBy: "none" });
  const after = shownLayout(herd("idle"), { groupBy: "none" });
  assert.deepEqual(after.slices, []);
  for (const k of ["a1", "a3", "b1", "b2"]) close(angleOf(after, k), angleOf(before, k), k);
});

test("a sub-agent takes a slot unless sub-agents are off", () => {
  const all = [item("a1", "s1"), item("a2", "s1", "working", { sub: true }), item("b1", "s2")];
  const blocked = shownLayout(all);
  close(blocked.slices[0].a1 - blocked.slices[0].a0, (4 * Math.PI) / 3);
  const off = shownLayout(all, { subagents: "off" });
  close(off.slices[0].a1 - off.slices[0].a0, Math.PI);
});

test("messageArcs joins two shown blips for a message at most 30 s old, the 8 newest", () => {
  const blips = [{ key: "a1", x: 0.1, y: 0.2 }, { key: "a2", x: -0.3, y: 0.4 }, { key: "a3", x: 0.5, y: -0.5 }];
  const msg = (ago, from, to, type = "request") => ({ ts: NOW - ago, from, to, type, fromSub: null, toSub: null });
  assert.equal(MSG_ARC_MS, 30000);
  assert.deepEqual(messageArcs([msg(30000, "a1", "a2"), msg(1000, "a3", "a1", "reply")], blips, NOW), [
    { x1: 0.5, y1: -0.5, x2: 0.1, y2: 0.2, type: "reply" },
    { x1: 0.1, y1: 0.2, x2: -0.3, y2: 0.4, type: "request" },
  ]);
  assert.deepEqual(messageArcs([msg(30001, "a1", "a2"), msg(1000, "a1", "a9"), msg(1000, "a9", "a1")], blips, NOW), []);
  assert.deepEqual(messageArcs([], blips, NOW), []);
  const ten = Array.from({ length: 10 }, (_, i) => msg(i * 1000, "a1", "a2", i < 8 ? "request" : "relay"));
  const got = messageArcs([...ten].reverse(), blips, NOW);
  assert.equal(got.length, 8);
  assert.ok(got.every((a) => a.type === "request"));
});
