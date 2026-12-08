import { test } from "node:test";
import assert from "node:assert/strict";
import {
  STALE_MS, MAX_PROVIDERS, MAX_AGENTS,
  validProviderName, parseManifest, parseEvents, mergeSegments, mergeSegmentsSteps, currentState, applyProviders, applyCovers, coversSteps,
} from "../mods/herdradar/inbox.js";
import { CHUNK, ADMIT_UNITS, finish, meter } from "../mods/herdradar/slices.js";
import { admitEventsSteps } from "../mods/herdradar/inbox.js";

const MIN = 60000;
const manifest = (over = {}) => JSON.stringify({ version: 1, name: "tracker", roles: ["attention"], priority: 50, ...over });
const state = (ts, agent, to, over = {}) => ({ v: 1, id: `s${ts}-${agent}`, ts, kind: "state", agent, to, ...over });
const beat = (ts) => ({ v: 1, id: `b${ts}`, ts, kind: "beat" });
// A running provider: one beat every 5 minutes from `from` up to `to`.
const beats = (from, to) => {
  const out = [];
  for (let ts = from; ts <= to; ts += 5 * MIN) out.push(beat(ts));
  return out;
};
const text = (...events) => events.map((e) => JSON.stringify(e)).join("\n") + "\n";
const provider = (events, over = {}) => ({ name: "tracker", priority: 50, events, ...over });
const builtin = (entries) => new Map(Object.entries(entries));
const seg = (from, to, status) => ({ from, to, status });
const item = (key, status, over = {}) => ({ key, space: "s1", spaceName: "web", tab: key, app: null, status, sub: false, parent: null, ...over });
const pseg = (from, to, status, over = {}) => ({ from, to, status, importance: null, interrupt: false, provider: "tracker", ...over });

// ---- limits ----

test("limits are the documented ones", () => {
  assert.equal(STALE_MS, 15 * MIN);
  assert.equal(MAX_PROVIDERS, 16);
  assert.equal(MAX_AGENTS, 512);
});

// ---- provider names ----

test("a provider name is 1 to 32 of a-z, 0-9 and hyphen", () => {
  for (const ok of ["tracker", "a", "my-tracker-2", "a".repeat(32)]) assert.equal(validProviderName(ok), true, ok);
  for (const bad of ["", "a".repeat(33), "Tracker", "a_b", "a.b", "../x", "a/b", " a", null, undefined, 7]) {
    assert.equal(validProviderName(bad), false, String(bad));
  }
});

// ---- manifest ----

test("a valid manifest is returned without its version", () => {
  assert.deepEqual(parseManifest(manifest()), {
    ok: true, manifest: { name: "tracker", roles: ["attention"], priority: 50 },
  });
});

test("reserved roles are accepted beside attention", () => {
  const r = parseManifest(manifest({ roles: ["attention", "activity", "comms"] }));
  assert.equal(r.ok, true);
});

test("a bad manifest is refused with a reason and never throws", () => {
  const bad = [
    ["not json", "{"],
    ["not an object", "[]"],
    ["null", "null"],
    ["unknown version", manifest({ version: 2 })],
    ["extra key", manifest({ path: "/tmp/x" })],
    ["missing key", JSON.stringify({ version: 1, name: "tracker", roles: ["attention"] })],
    ["bad name", manifest({ name: "../tracker" })],
    ["empty roles", manifest({ roles: [] })],
    ["roles not a list", manifest({ roles: "attention" })],
    ["unknown role", manifest({ roles: ["attention", "drawing"] })],
    ["repeated role", manifest({ roles: ["attention", "attention"] })],
    ["priority not an integer", manifest({ priority: 1.5 })],
    ["priority too high", manifest({ priority: 101 })],
    ["priority too low", manifest({ priority: -101 })],
    ["priority a string", manifest({ priority: "50" })],
  ];
  for (const [label, input] of bad) {
    const r = parseManifest(input);
    assert.equal(r.ok, false, label);
    assert.equal(typeof r.reason, "string", label);
    assert.equal("manifest" in r, false, label);
  }
  assert.equal(parseManifest(undefined).ok, false);
  assert.equal(parseManifest(null).ok, false);
});

// ---- events ----

test("state and beat lines parse; blank lines are skipped", () => {
  const a = state(1000, "t1", "blocked", { importance: 0.8, ref: "ask-7" });
  const b = beat(2000);
  const r = parseEvents(`${JSON.stringify(a)}\n\n  \n${JSON.stringify(b)}\n`);
  assert.deepEqual(r, { events: [a, b], bad: 0, repeated: 0 });
});

test("every status word, review and null are accepted as `to`", () => {
  const tos = ["working", "blocked", "review", "done", "idle", null];
  const r = parseEvents(text(...tos.map((to, i) => state(i, "t1", to))));
  assert.equal(r.bad, 0);
  assert.deepEqual(r.events.map((e) => e.to), tos);
});

test("a bad line is skipped and counted, never thrown", () => {
  const good = state(1000, "t1", "blocked");
  const bad = [
    "{",
    "[]",
    "null",
    JSON.stringify({ ...good, v: 2 }),
    JSON.stringify({ ...good, kind: "tool" }),
    JSON.stringify({ ...good, kind: "constructor" }),
    JSON.stringify({ ...good, kind: "toString" }),
    JSON.stringify({ ...good, note: "some text" }),
    JSON.stringify({ ...good, to: "waiting" }),
    JSON.stringify({ ...good, ts: "1000" }),
    JSON.stringify({ ...good, ts: -1 }),
    JSON.stringify({ ...good, id: "" }),
    JSON.stringify({ ...good, id: "has space" }),
    JSON.stringify({ ...good, id: "x".repeat(161) }),
    JSON.stringify({ ...good, agent: "" }),
    JSON.stringify({ ...good, agent: 7 }),
    JSON.stringify({ ...good, agent: "x".repeat(65) }),
    JSON.stringify({ ...good, importance: 1.1 }),
    JSON.stringify({ ...good, importance: -0.1 }),
    JSON.stringify({ ...good, importance: "high" }),
    JSON.stringify({ ...good, ref: "free text here" }),
    JSON.stringify({ v: 1, id: "x", ts: 1, kind: "state", agent: "t1" }), // `to` missing
    JSON.stringify({ ...beat(1), agent: "t1" }), // a beat carries nothing else
  ];
  const r = parseEvents([JSON.stringify(good), ...bad].join("\n"));
  assert.deepEqual(r.events, [good]);
  assert.equal(r.bad, bad.length);
});

test("a repeated id keeps the first line; the rest are counted apart from bad lines", () => {
  const first = state(1000, "t1", "blocked");
  const again = { ...state(2000, "t1", "done"), id: first.id };
  assert.deepEqual(parseEvents(text(first, again)), { events: [first], bad: 0, repeated: 1 });
});

test("parseEvents takes undefined, null and empty text", () => {
  for (const input of [undefined, null, ""]) assert.deepEqual(parseEvents(input), { events: [], bad: 0, repeated: 0 });
});

test("a byte order mark at the start of a file does not cost its first line", () => {
  const a = state(1000, "t1", "blocked");
  assert.deepEqual(parseEvents("\uFEFF" + text(a)), { events: [a], bad: 0, repeated: 0 });
});

// ---- mergeSegments ----

test("with no providers the built-in segments come back unchanged, in a new map", () => {
  const base = builtin({ t1: [seg(0, 10 * MIN, "working")] });
  const out = mergeSegments(base, [], 0, 10 * MIN, 10 * MIN);
  assert.deepEqual(out, base);
  assert.notEqual(out, base);
  assert.notEqual(out.get("t1"), base.get("t1"));
});

test("a provider's span lies over the built-in one and the built-in shows on both sides", () => {
  const base = builtin({ t1: [seg(0, 60 * MIN, "working")] });
  const events = [state(10 * MIN, "t1", "blocked", { importance: 0.9 }), state(20 * MIN, "t1", null)];
  const out = mergeSegments(base, [provider(events)], 0, 60 * MIN, 25 * MIN);
  assert.deepEqual(out.get("t1"), [
    seg(0, 10 * MIN, "working"),
    pseg(10 * MIN, 20 * MIN, "blocked", { importance: 0.9 }),
    seg(20 * MIN, 60 * MIN, "working"),
  ]);
});

test("review draws as done: no fifth status leaves the module", () => {
  const out = mergeSegments(builtin({}), [provider([state(0, "t1", "review")])], 0, 10 * MIN, 5 * MIN);
  assert.deepEqual(out.get("t1"), [pseg(0, 5 * MIN, "done")]);
});

test("per-agent fallback: an agent the provider never mentions keeps its built-in segments", () => {
  const base = builtin({ t1: [seg(0, 10 * MIN, "working")], t2: [seg(0, 10 * MIN, "idle")] });
  const out = mergeSegments(base, [provider([state(MIN, "t1", "blocked")])], 0, 10 * MIN, 10 * MIN);
  assert.deepEqual(out.get("t2"), [seg(0, 10 * MIN, "idle")]);
  assert.deepEqual(out.get("t1"), [seg(0, MIN, "working"), pseg(MIN, 10 * MIN, "blocked")]);
});

test("removing the provider restores the built-in result", () => {
  const base = builtin({ t1: [seg(0, 10 * MIN, "working")] });
  const withProvider = mergeSegments(base, [provider([state(MIN, "t1", "blocked")])], 0, 10 * MIN, 10 * MIN);
  assert.notDeepEqual(withProvider, base);
  assert.deepEqual(mergeSegments(base, [], 0, 10 * MIN, 10 * MIN), base);
});

test("an open span runs to now while the provider is fresh", () => {
  const out = mergeSegments(builtin({}), [provider([state(0, "t1", "blocked"), beat(14 * MIN)])], 0, 60 * MIN, 20 * MIN);
  assert.deepEqual(out.get("t1"), [pseg(0, 20 * MIN, "blocked")]);
});

test("a provider that went quiet is trusted for STALE_MS after its last line, then the built-in returns", () => {
  const base = builtin({ t1: [seg(0, 60 * MIN, "working")] });
  const out = mergeSegments(base, [provider([state(0, "t1", "blocked")])], 0, 60 * MIN, 60 * MIN);
  assert.deepEqual(out.get("t1"), [pseg(0, STALE_MS, "blocked"), seg(STALE_MS, 60 * MIN, "working")]);
});

test("a silence longer than STALE_MS ends open spans for good: a later line cannot bring them back", () => {
  const HOUR = 60 * MIN;
  const base = builtin({ t1: [seg(0, 24 * HOUR, "working")] });
  const events = [state(0, "t1", "blocked"), beat(24 * HOUR - MIN)];
  const out = mergeSegments(base, [provider(events)], 0, 24 * HOUR, 24 * HOUR);
  assert.deepEqual(out.get("t1"), [pseg(0, STALE_MS, "blocked"), seg(STALE_MS, 24 * HOUR, "working")]);
  assert.equal(currentState([provider(events)], "t1", 24 * HOUR), null);
});

test("after a silence the provider must say the state again, and the wait starts there", () => {
  const events = [state(0, "t1", "blocked"), state(60 * MIN, "t1", "blocked")];
  const out = mergeSegments(builtin({}), [provider(events)], 0, 120 * MIN, 65 * MIN);
  assert.deepEqual(out.get("t1"), [pseg(0, STALE_MS, "blocked"), pseg(60 * MIN, 65 * MIN, "blocked")]);
  assert.equal(currentState([provider(events)], "t1", 65 * MIN).since, 60 * MIN);
});

test("a line exactly STALE_MS after the last one is already too late", () => {
  const events = [state(0, "t1", "blocked"), beat(STALE_MS)];
  const out = mergeSegments(builtin({}), [provider(events)], 0, 60 * MIN, STALE_MS + MIN);
  assert.deepEqual(out.get("t1"), [pseg(0, STALE_MS, "blocked")]);
  const kept = [state(0, "t1", "blocked"), beat(STALE_MS - 1)];
  assert.deepEqual(mergeSegments(builtin({}), [provider(kept)], 0, 60 * MIN, STALE_MS + MIN).get("t1"), [pseg(0, STALE_MS + MIN, "blocked")]);
});

test("a beat keeps every open span of that provider alive", () => {
  const events = [state(0, "t1", "blocked"), state(0, "t2", "working"), beat(10 * MIN), beat(20 * MIN)];
  const out = mergeSegments(builtin({}), [provider(events)], 0, 60 * MIN, 30 * MIN);
  assert.deepEqual(out.get("t1"), [pseg(0, 30 * MIN, "blocked")]);
  assert.deepEqual(out.get("t2"), [pseg(0, 30 * MIN, "working")]);
});

test("events are folded in time order whatever order the lines came in", () => {
  const events = [state(20 * MIN, "t1", "done"), state(10 * MIN, "t1", "blocked")];
  const out = mergeSegments(builtin({}), [provider(events)], 0, 60 * MIN, 25 * MIN);
  assert.deepEqual(out.get("t1"), [pseg(10 * MIN, 20 * MIN, "blocked"), pseg(20 * MIN, 25 * MIN, "done")]);
});

test("an event dated after now is ignored, so it cannot keep a dead provider fresh", () => {
  const base = builtin({ t1: [seg(0, 60 * MIN, "working")] });
  const events = [state(0, "t1", "blocked"), beat(1000 * MIN)];
  const out = mergeSegments(base, [provider(events)], 0, 60 * MIN, 60 * MIN);
  assert.deepEqual(out.get("t1"), [pseg(0, STALE_MS, "blocked"), seg(STALE_MS, 60 * MIN, "working")]);
});

test("spans are clipped to the window and spans outside it are dropped", () => {
  const events = [state(0, "t1", "blocked"), state(30 * MIN, "t1", "working"), state(50 * MIN, "t1", null), ...beats(0, 50 * MIN)];
  const out = mergeSegments(builtin({}), [provider(events)], 20 * MIN, 40 * MIN, 55 * MIN);
  assert.deepEqual(out.get("t1"), [pseg(20 * MIN, 30 * MIN, "blocked"), pseg(30 * MIN, 40 * MIN, "working")]);
  const none = mergeSegments(builtin({}), [provider(events)], 51 * MIN, 55 * MIN, 55 * MIN);
  assert.equal(none.has("t1"), false);
});

test("a provider span covers a built-in gap", () => {
  const base = builtin({ t1: [seg(0, 10 * MIN, "working"), seg(10 * MIN, 20 * MIN, "gap"), seg(20 * MIN, 30 * MIN, "idle")] });
  const events = [state(5 * MIN, "t1", "blocked"), state(25 * MIN, "t1", null), ...beats(5 * MIN, 25 * MIN)];
  const out = mergeSegments(base, [provider(events)], 0, 30 * MIN, 30 * MIN);
  assert.deepEqual(out.get("t1"), [
    seg(0, 5 * MIN, "working"), pseg(5 * MIN, 25 * MIN, "blocked"), seg(25 * MIN, 30 * MIN, "idle"),
  ]);
});

test("the higher priority wins where two providers overlap; the lower shows elsewhere", () => {
  const low = provider([state(0, "t1", "working"), state(30 * MIN, "t1", null), ...beats(0, 30 * MIN)], { name: "low", priority: 10 });
  const high = provider([state(10 * MIN, "t1", "blocked"), state(20 * MIN, "t1", null)], { name: "high", priority: 90 });
  const expected = [
    pseg(0, 10 * MIN, "working", { provider: "low" }),
    pseg(10 * MIN, 20 * MIN, "blocked", { provider: "high" }),
    pseg(20 * MIN, 30 * MIN, "working", { provider: "low" }),
  ];
  for (const order of [[low, high], [high, low]]) {
    assert.deepEqual(mergeSegments(builtin({}), order, 0, 60 * MIN, 30 * MIN).get("t1"), expected);
  }
});

test("equal priorities: the name that sorts first wins, whatever the input order", () => {
  const a = provider([state(0, "t1", "blocked")], { name: "alpha" });
  const b = provider([state(0, "t1", "done")], { name: "beta" });
  for (const order of [[a, b], [b, a]]) {
    const out = mergeSegments(builtin({}), order, 0, 10 * MIN, 5 * MIN);
    assert.deepEqual(out.get("t1"), [pseg(0, 5 * MIN, "blocked", { provider: "alpha" })]);
  }
});

test("an agent only a provider knows gets segments of its own", () => {
  const out = mergeSegments(builtin({ t1: [seg(0, MIN, "idle")] }), [provider([state(0, "t9", "blocked")])], 0, 10 * MIN, MIN);
  assert.deepEqual(out.get("t9"), [pseg(0, MIN, "blocked")]);
});

test("a provider is heard on at most MAX_AGENTS agents, the first it names", () => {
  const events = [];
  for (let i = 0; i < MAX_AGENTS + 5; i++) events.push(state(i, `t${i}`, "blocked"));
  const out = mergeSegments(builtin({}), [provider(events)], 0, 10 * MIN, 5 * MIN);
  assert.equal(out.size, MAX_AGENTS);
  assert.equal(out.has("t0"), true);
  assert.equal(out.has(`t${MAX_AGENTS}`), false);
  assert.equal(currentState([provider(events)], `t${MAX_AGENTS}`, 5 * MIN), null);
});

test("sixteen full providers stay cheap: the work grows with the input, not with its square", () => {
  const N = 14000; // about what a 1 MiB file holds
  const now = N * 1000;
  const providers = [];
  for (let p = 0; p < MAX_PROVIDERS; p++) {
    const events = [];
    for (let i = 0; i < N; i++) events.push({ v: 1, id: `e${i}`, ts: i * 1000 + p, kind: "state", agent: "t1", to: i % 2 ? "blocked" : "working" });
    providers.push({ name: `p${p}`, priority: p, events });
  }
  const base = builtin({ t1: [seg(0, now, "working")] });
  const items = Array.from({ length: 20 }, (_, a) => ({ key: `t${a}`, status: "idle" }));
  const started = performance.now();
  const out = mergeSegments(base, providers, 0, now, now);
  const drawn = applyProviders(items, providers, now);
  const took = performance.now() - started;
  assert.equal(out.get("t1").at(-1).provider, "p15");
  assert.equal(drawn[1].provider, "p15");
  assert.ok(took < 1500, `took ${Math.round(took)} ms`); // linear in the lines read, not quadratic
});

test("mergeSegments does not change its inputs", () => {
  const base = builtin({ t1: [seg(0, 60 * MIN, "working")] });
  const events = [state(20 * MIN, "t1", "done"), state(10 * MIN, "t1", "blocked")];
  const providers = [provider(events)];
  const before = JSON.stringify([[...base], providers]);
  mergeSegments(base, providers, 0, 60 * MIN, 30 * MIN);
  assert.equal(JSON.stringify([[...base], providers]), before);
});

test("segments of one agent never overlap and stay in time order", () => {
  const base = builtin({ t1: [seg(0, 20 * MIN, "working"), seg(20 * MIN, 40 * MIN, "gap"), seg(40 * MIN, 60 * MIN, "idle")] });
  const low = provider([state(5 * MIN, "t1", "done"), state(45 * MIN, "t1", null), ...beats(5 * MIN, 45 * MIN)], { name: "low", priority: 1 });
  const high = provider([state(15 * MIN, "t1", "blocked"), state(25 * MIN, "t1", null), state(35 * MIN, "t1", "review"), state(50 * MIN, "t1", null)], { name: "high", priority: 2 });
  const segs = mergeSegments(base, [low, high], 0, 60 * MIN, 60 * MIN).get("t1");
  for (let i = 0; i < segs.length; i++) {
    assert.ok(segs[i].to > segs[i].from);
    if (i > 0) assert.equal(segs[i].from, segs[i - 1].to); // this input leaves no hole
  }
  assert.equal(segs[0].from, 0);
  assert.equal(segs.at(-1).to, 60 * MIN);
});

test("a state line may carry interrupt: true, and only true", () => {
  const good = state(1000, "t1", "blocked", { interrupt: true });
  const bad = [{ ...good, interrupt: false }, { ...good, interrupt: "yes" }, { ...good, interrupt: 1 }, { ...good, interrupt: null }, { ...beat(1), interrupt: true }];
  const r = parseEvents(text(good, ...bad));
  assert.deepEqual(r.events, [good]);
  assert.equal(r.bad, bad.length);
});

test("interrupt on a `to` other than blocked or review is accepted and ignored", () => {
  for (const to of ["working", "done", "idle"]) {
    const events = [state(0, "t1", to, { interrupt: true })];
    assert.equal(parseEvents(text(...events)).bad, 0, to);
    assert.equal(currentState([provider(events)], "t1", MIN).interrupt, false, to);
  }
});

// ---- currentState ----

test("currentState reports an interrupt on blocked or review, without moving `since`", () => {
  assert.equal(currentState([provider([state(0, "t1", "blocked", { interrupt: true })])], "t1", MIN).interrupt, true);
  assert.equal(currentState([provider([state(0, "t1", "review", { interrupt: true })])], "t1", MIN).interrupt, true);
  const raised = [state(0, "t1", "blocked"), state(2 * MIN, "t1", "blocked", { interrupt: true })];
  assert.deepEqual(currentState([provider(raised)], "t1", 3 * MIN), {
    status: "blocked", since: 0, importance: null, interrupt: true, provider: "tracker",
  });
});

test("an interrupt ends with its span: the next state line, `to: null`, or silence", () => {
  const raised = state(0, "t1", "blocked", { interrupt: true });
  assert.equal(currentState([provider([raised, state(MIN, "t1", "blocked")])], "t1", 2 * MIN).interrupt, false);
  assert.equal(currentState([provider([raised, state(MIN, "t1", "working")])], "t1", 2 * MIN).interrupt, false);
  assert.equal(currentState([provider([raised, state(MIN, "t1", null)])], "t1", 2 * MIN), null);
  assert.equal(currentState([provider([raised])], "t1", STALE_MS), null);
  assert.equal(applyProviders([item("t1", "working")], [provider([raised])], STALE_MS)[0].interrupt, undefined);
});

test("no provider data for the agent: null, so the caller uses the built-in state", () => {
  assert.equal(currentState([], "t1", MIN), null);
  assert.equal(currentState([provider([state(0, "t2", "blocked")])], "t1", MIN), null);
});

test("the open span gives status, since, importance and provider", () => {
  const events = [state(0, "t1", "working"), state(2 * MIN, "t1", "blocked", { importance: 0.7 })];
  assert.deepEqual(currentState([provider(events)], "t1", 5 * MIN), {
    status: "blocked", since: 2 * MIN, importance: 0.7, interrupt: false, provider: "tracker",
  });
});

test("review reads as done, and a missing importance is null", () => {
  assert.deepEqual(currentState([provider([state(0, "t1", "review")])], "t1", MIN), {
    status: "done", since: 0, importance: null, interrupt: false, provider: "tracker",
  });
});

test("`since` is when the status began, not the latest event that repeats it", () => {
  const events = [state(0, "t1", "blocked", { importance: 0.2 }), state(3 * MIN, "t1", "blocked", { importance: 0.9 })];
  assert.deepEqual(currentState([provider(events)], "t1", 5 * MIN), {
    status: "blocked", since: 0, importance: 0.9, interrupt: false, provider: "tracker",
  });
});

test("after `to: null`, or once the provider is stale, the answer is null", () => {
  assert.equal(currentState([provider([state(0, "t1", "blocked"), state(MIN, "t1", null)])], "t1", 2 * MIN), null);
  assert.equal(currentState([provider([state(0, "t1", "blocked")])], "t1", STALE_MS), null);
  assert.notEqual(currentState([provider([state(0, "t1", "blocked")])], "t1", STALE_MS - 1), null);
});

test("the highest-priority provider with a state now wins; a silent one is skipped", () => {
  const low = provider([state(0, "t1", "working")], { name: "low", priority: 10 });
  const high = provider([state(0, "t1", "blocked"), state(MIN, "t1", null)], { name: "high", priority: 90 });
  assert.equal(currentState([low, high], "t1", 30000).provider, "high");
  assert.equal(currentState([high, low], "t1", 2 * MIN).provider, "low");
});

test("equal priorities: the name that sorts first answers", () => {
  const a = provider([state(0, "t1", "blocked")], { name: "alpha" });
  const b = provider([state(0, "t1", "done")], { name: "beta" });
  assert.equal(currentState([b, a], "t1", MIN).provider, "alpha");
});

test("currentState agrees with the last merged segment", () => {
  const events = [state(0, "t1", "working"), state(4 * MIN, "t1", "blocked", { importance: 0.5 })];
  const now = 9 * MIN;
  const last = mergeSegments(builtin({}), [provider(events)], 0, now, now).get("t1").at(-1);
  const cur = currentState([provider(events)], "t1", now);
  assert.deepEqual([last.status, last.from, last.importance, last.provider], [cur.status, cur.since, cur.importance, cur.provider]);
});

// ---- the items the views draw ----

test("applyProviders: a provider's state replaces Herdr's status and says where it came from", () => {
  const items = [item("t1", "working"), item("t2", "idle")];
  const events = [state(MIN, "t1", "blocked", { importance: 0.8 }), state(2 * MIN, "t1", "blocked", { importance: 0.9 })];
  const out = applyProviders(items, [provider(events)], 3 * MIN);
  assert.deepEqual(out[0], { ...items[0], status: "blocked", provider: "tracker", since: MIN, importance: 0.9, interrupt: false });
  assert.equal(out[1], items[1], "an item no provider speaks for is the same object");
});

test("applyProviders: the item carries the provider's interrupt", () => {
  const out = applyProviders([item("t1", "working")], [provider([state(0, "t1", "blocked", { interrupt: true })])], MIN);
  assert.equal(out[0].interrupt, true);
});

test("applyProviders: review is drawn as done, and no importance is null", () => {
  const out = applyProviders([item("t1", "working")], [provider([state(0, "t1", "review")])], MIN);
  assert.equal(out[0].status, "done");
  assert.equal(out[0].importance, null);
});

test("applyProviders: keys only a provider knows add no item; no providers changes nothing", () => {
  const items = [item("t1", "working")];
  assert.deepEqual(applyProviders(items, [provider([state(0, "t9", "blocked")])], MIN), items);
  assert.deepEqual(applyProviders(items, [], MIN), items);
});

test("applyProviders: a silent provider no longer changes the item", () => {
  const items = [item("t1", "working")];
  const out = applyProviders(items, [provider([state(0, "t1", "blocked")])], STALE_MS + 1);
  assert.equal(out[0], items[0]);
});

// ---- contract 1.1: the activity and comms roles ----

const ALL = ["attention", "activity", "comms"];
const work = (ts, agent, area, over = {}) => ({ v: 1, id: `w${ts}-${agent}`, ts, kind: "work", agent, area, ...over });
const handoff = (ts, from, to, area, over = {}) => ({ v: 1, id: `h${ts}`, ts, kind: "handoff", from, to, area, ...over });
const clash = (ts, agents, area, firstTs, lastTs, over = {}) => ({ v: 1, id: `c${ts}`, ts, kind: "clash", agents, area, firstTs, lastTs, ...over });
const msg = (ts, from, to, type, over = {}) => ({ v: 1, id: `m${ts}`, ts, kind: "msg", from, to, type, ...over });

test("roles: each alone and any combination are accepted; repeats and unknown are refused", () => {
  for (const roles of [["attention"], ["activity"], ["comms"], ["activity", "comms"], ["comms", "attention"], ALL]) {
    assert.deepEqual(parseManifest(manifest({ roles })), { ok: true, manifest: { name: "tracker", roles, priority: 50 } }, roles.join());
  }
  for (const roles of [[], ["activity", "activity"], ["comms", "attention", "comms"], ["activity", "chat"], ["Activity"]]) {
    assert.equal(parseManifest(manifest({ roles })).ok, false, roles.join());
  }
});

test("parseEvents reads attention only by default: a line of another role is bad", () => {
  const lines = [work(1, "t1", "api"), handoff(2, "t1", "t2", "api"), clash(3, ["t1", "t2"], "api", 1, 2), msg(4, "t1", "t2", "request")];
  assert.deepEqual(parseEvents(text(...lines, state(5, "t1", "working"))), { events: [state(5, "t1", "working")], bad: 4, repeated: 0 });
});

test("parseEvents keeps each kind only when its role is declared; beat belongs to every role", () => {
  const w = work(1, "t1", "api"), m = msg(2, "t1", "t2", "reply"), s = state(3, "t1", "idle"), b = beat(4);
  const all = text(w, m, s, b);
  assert.deepEqual(parseEvents(all, ["activity"]), { events: [w, b], bad: 2, repeated: 0 });
  assert.deepEqual(parseEvents(all, ["comms"]), { events: [m, b], bad: 2, repeated: 0 });
  assert.deepEqual(parseEvents(all, ALL), { events: [w, m, s, b], bad: 0, repeated: 0 });
});

test("every valid shape of the four new kinds is kept as written", () => {
  const good = [
    work(1, "t1", "api"),
    work(2, "t1", null),
    work(3, "space:2/t1", "web-app", { id: "w3", sub: "s1" }),
    handoff(4, "t1", "t2", "billing"),
    handoff(5, "t1", "t2", "docs-site", { fromSub: "s1", toSub: "s2" }),
    clash(6, ["t1", "t2"], "api", 1, 6),
    clash(7, ["t2", "t1"], "api", 7, 7),
    msg(8, "t1", "t2", "request", { re: "m-1", fromSub: "s1", toSub: "s2" }),
    msg(9, "t2", "t1", "reply"),
    msg(10, "t1", "t3", "relay"),
    work(11, "t1", "a".repeat(32), { id: "x".repeat(160), sub: "a.b:c_d-1".padEnd(64, "z") }),
  ];
  assert.deepEqual(parseEvents(text(...good), ALL), { events: good, bad: 0, repeated: 0 });
});

test("every key rule of the four new kinds makes a line bad", () => {
  const drop = (o, k) => { const c = { ...o }; delete c[k]; return c; };
  const w = work(1, "t1", "api"), h = handoff(2, "t1", "t2", "api"), c = clash(3, ["t1", "t2"], "api", 1, 2), m = msg(4, "t1", "t2", "request");
  const bad = [
    ...["v", "id", "ts", "kind", "agent", "area"].map((k) => drop(w, k)),
    ...["from", "to", "area"].map((k) => drop(h, k)),
    ...["agents", "area", "firstTs", "lastTs"].map((k) => drop(c, k)),
    ...["from", "to", "type"].map((k) => drop(m, k)),
    { ...w, text: "x" }, { ...h, sub: "s1" }, { ...c, sub: "s1" }, { ...m, area: "api" }, { ...w, fromSub: "s1" },
    ...["Api", "a/b", "a".repeat(33), "-api", "", "a_b", 7].map((area) => ({ ...w, area })),
    { ...h, area: null }, { ...c, area: null },
    { ...w, id: "a/b" }, { ...w, id: "x".repeat(161) },
    { ...w, sub: "a/b" }, { ...w, sub: "x".repeat(65) }, { ...w, sub: null }, { ...w, sub: "" },
    { ...m, re: "a/b" }, { ...m, fromSub: "s 1" }, { ...h, toSub: 3 },
    { ...w, agent: "t 1" }, { ...w, agent: "x".repeat(65) }, { ...h, from: "../" + "x".repeat(64) },
    { ...h, to: "t1" }, { ...m, to: "t1" },
    { ...m, type: "note" }, { ...m, type: null },
    { ...c, agents: ["t1"] }, { ...c, agents: ["t1", "t2", "t3"] }, { ...c, agents: ["t1", "t1"] }, { ...c, agents: "t1,t2" },
    { ...c, agents: ["t1", 2] },
    { ...c, firstTs: 3, lastTs: 2, ts: 4 }, { ...c, lastTs: 4 }, { ...c, firstTs: -1 }, { ...c, lastTs: "2" },
    { ...w, ts: -1 }, { ...w, v: 2 },
  ];
  const r = parseEvents(text(...bad), ALL);
  assert.deepEqual(r.events, []);
  assert.equal(r.bad, bad.length);
});

test("a line introducing a 65th area of a provider is bad; known areas still pass", () => {
  const areas = Array.from({ length: 65 }, (_, i) => `area-${i}`);
  const lines = areas.map((a, i) => work(i, "t1", a));
  const r = parseEvents(text(...lines, handoff(100, "t1", "t2", "area-64"), clash(101, ["t1", "t2"], "area-3", 1, 2), work(102, "t2", "area-0")), ["activity"]);
  assert.equal(r.bad, 2, "the 65th area, in a work line and again in a handoff");
  assert.deepEqual(r.events.map((e) => e.area), [...areas.slice(0, 64), "area-3", "area-0"]);
});

test("a line introducing a 17th sub of one agent is bad; other agents have their own 16", () => {
  const subs = Array.from({ length: 17 }, (_, i) => `s${i}`);
  const lines = [
    ...subs.map((s, i) => work(i, "t1", "api", { sub: s })),
    handoff(50, "t2", "t1", "api", { fromSub: "s16", toSub: "s99" }), // s99 would be t1's 17th
    msg(51, "t1", "t2", "request", { fromSub: "s3", toSub: "s16" }), // s16 is t2's first
    work(52, "t1", "api", { sub: "s0" }),
  ];
  const r = parseEvents(text(...lines), ["activity", "comms"]);
  assert.equal(r.bad, 2);
  assert.deepEqual(r.events.map((e) => e.id), [...lines.slice(0, 16), lines[18], lines[19]].map((e) => e.id));
});

test("attention ignores the new kinds: work lines neither keep a provider fresh nor change a state", () => {
  const events = [state(0, "t1", "blocked"), work(10 * MIN, "t1", "api"), work(20 * MIN, "t1", "web-app")];
  assert.equal(currentState([provider(events)], "t1", 20 * MIN), null, "silent since its last state line");
  assert.equal(currentState([provider(events)], "t1", 14 * MIN).status, "blocked");
});

test("a line dated after now counts toward no limit, and is kept for its time", () => {
  const NOW = 100 * MIN;
  const future = Array.from({ length: 64 }, (_, i) => work(NOW + 1 + i, "t1", `later-${i}`, { id: `f${i}` }));
  const subs = Array.from({ length: 16 }, (_, i) => work(NOW + 1, "t2", "api", { id: `g${i}`, sub: `x${i}` }));
  const real = [work(NOW, "t1", "api", { id: "now-1" }), work(NOW, "t2", "api", { id: "now-2", sub: "s1" })];
  const r = parseEvents(text(...future, ...subs, ...real), ["activity"], NOW);
  assert.equal(r.bad, 0);
  assert.equal(r.events.length, 64 + 16 + 2);
});

test("limits count in the order lines are read: the line read last is the one dropped", () => {
  const lines = Array.from({ length: 65 }, (_, i) => work((65 - i) * MIN, "t1", `area-${i}`));
  const r = parseEvents(text(...lines), ["activity"], 100 * MIN);
  assert.equal(r.bad, 1);
  assert.ok(!r.events.some((e) => e.area === "area-64"), "the earliest-dated line, read last, is dropped");
});

test("parseEvents with roles [\"attention\"] reads v1 text exactly as parseEvents without roles", () => {
  const v1 = [
    text(state(0, "t1", "working"), beat(1), state(2, "t2", "review", { importance: 0.5, ref: "r-1", interrupt: true })),
    text(state(0, "t1", null), state(0, "t1", "idle")) + "torn\n{}\n" + JSON.stringify({ v: 1, id: "x", ts: 1, kind: "tool" }),
    text(work(1, "t1", "api"), msg(2, "t1", "t2", "reply")),
    "\uFEFF" + text(beat(5)),
  ];
  for (const t of v1) assert.deepEqual(parseEvents(t, ["attention"]), parseEvents(t));
});

// ---- in slices ----

// Thirty thousand state lines for twelve agents, one every few seconds, with beats.
function manyStates(now) {
  const events = [];
  for (let i = 0; i < 30000; i++) {
    const ts = now - (30000 - i) * 2500;
    events.push(i % 50 === 49 ? beat(ts) : state(ts, `t${i % 12}`, ["working", "blocked", "review", "idle"][(i * 7) % 4], i % 9 ? {} : { importance: 0.5 }));
  }
  return events;
}

test("what the providers hold is worked out a chunk of events at a time, and gives what the whole pass gives", () => {
  const now = 1800000000000;
  const providers = [provider(manyStates(now)), provider(manyStates(now - 40 * MIN).map((e) => ({ ...e, id: `x${e.id}` })), { name: "other", priority: 60 })];
  const items = Array.from({ length: 14 }, (_, i) => ({ key: `t${i}`, status: "idle" }));
  const builtin = new Map(items.map((it) => [it.key, [{ from: now - 86400000, to: now, status: "idle" }]]));
  const run = (steps) => {
    let most = 0, r;
    do {
      meter.spent = 0;
      r = steps.next();
      most = Math.max(most, meter.spent);
    } while (!r.done);
    return { most, value: r.value };
  };
  const covers = run(coversSteps(providers, now));
  assert.ok(covers.most <= 2 * CHUNK, `${covers.most} units in one step`);
  assert.deepEqual(applyCovers(items, covers.value, now), applyProviders(items, providers, now));
  assert.ok(applyCovers(items, covers.value, now).filter((it) => it.provider).length === 12);
  const merged = run(mergeSegmentsSteps(builtin, providers, now - 86400000, now, now));
  assert.ok(merged.most <= 2 * CHUNK, `${merged.most} units in one step`);
  assert.deepEqual(merged.value, mergeSegments(builtin, providers, now - 86400000, now, now));
  assert.equal(finish(mergeSegmentsSteps(builtin, [], 0, now, now)).size, 14);
});

test("covers worked out a moment ago are read at now: a provider gone silent since holds nothing", () => {
  const now = 1800000000000;
  const providers = [provider([state(now - 5 * MIN, "t1", "blocked")])];
  const items = [{ key: "t1", status: "working" }];
  const covers = finish(coversSteps(providers, now));
  assert.equal(applyCovers(items, covers, now)[0].status, "blocked");
  assert.equal(applyCovers(items, covers, now + 9 * MIN)[0].status, "blocked");
  const later = now - 5 * MIN + STALE_MS;
  assert.deepEqual(applyCovers(items, covers, later), applyProviders(items, providers, later));
  assert.equal(applyCovers(items, covers, later)[0].status, "working", "silent for STALE_MS: Herdr's status again");
  assert.equal(applyCovers(items, [], now), items);
});

test("admitting a provider's lines counts each for what it costs and pauses every chunk of that", () => {
  const NOW = 100 * 60000;
  const lines = Array.from({ length: 5000 }, (_, i) => work(NOW - 5000 + i, `t${i % 7}`, `area-${i % 9}`, { id: `e${i}`, sub: `s${i % 3}` }));
  meter.spent = 0;
  let most = 0, at = 0, r;
  const pass = admitEventsSteps([lines.slice(0, 3000), lines.slice(3000)], NOW);
  while (!(r = pass.next()).done) {
    most = Math.max(most, meter.spent - at);
    at = meter.spent;
  }
  assert.equal(r.value.events.length, 5000);
  assert.equal(meter.spent, 5000 * ADMIT_UNITS, "more than a unit each: an id, an area and subs looked up and kept");
  assert.ok(ADMIT_UNITS > 1 && most <= CHUNK, `${most} units between two pauses`);
});
