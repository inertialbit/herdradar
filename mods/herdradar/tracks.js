// Activity and comms (contract 1.1): where agents work, their clashes and handoffs, and who
// messaged whom, from the providers' parsed events (inbox.js `parseEvents`).
// Every function takes providers [{name, priority, events}] and a window, and returns all
// it was given inside the window; the View keeps what concerns live agents (`liveTracks`).
// Each is also a generator, named `...Steps`, that pauses every chunk of events (slices.js); the
// plain function beside it runs it at once.
// Pure module: imports only inbox.js and slices.js. Nothing here changes its input.
import { walkInTimeSteps, strongestFirst } from "./inbox.js";
import { finish, pauseAt, rest, sortSteps, worked } from "./slices.js";

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const laneKey = (agent, sub) => (sub === null ? agent : `${agent} ${sub}`); // neither holds a space

// One provider's lanes: Map<laneKey, {agent, sub, first, spans, speaks}>, `first` the time of
// the lane's first work line. A span runs from a work
// line to the next one for the same (agent, sub), a null area, or the provider's silence;
// a line restating the open area continues the span. Spans are clipped to the window.
// `speaks`: the provider has a work line for the lane in the window, or a span reaching into it.
function* lanesOf(provider, fromMs, toMs, nowMs) {
  const lanes = new Map();
  const open = new Map(); // laneKey -> {from, area}
  const close = (key, at) => {
    const o = open.get(key);
    open.delete(key);
    const from = Math.max(o.from, fromMs), to = Math.min(at, toMs);
    if (to <= from) return;
    const lane = lanes.get(key);
    lane.spans.push({ from, to, area: o.area });
    lane.speaks = true;
  };
  const closeAll = (at) => { for (const key of [...open.keys()]) close(key, at); };
  const end = yield* walkInTimeSteps(provider.events, nowMs, (e) => {
    if (e.kind !== "work") return;
    const sub = e.sub ?? null;
    const key = laneKey(e.agent, sub);
    if (!lanes.has(key)) lanes.set(key, { agent: e.agent, sub, first: e.ts, spans: [], speaks: false });
    if (e.ts >= fromMs && e.ts <= toMs) lanes.get(key).speaks = true;
    const o = open.get(key);
    if (o && o.area === e.area) return; // restated
    if (o) close(key, e.ts);
    if (e.area !== null) open.set(key, { from: e.ts, area: e.area });
  }, closeAll);
  closeAll(end.at);
  return lanes;
}

// Map<agent, [{sub, spans: [{from, to, area}]}]>: the agent's own lane (sub null) first,
// then its subs in order of their first work line among the events given (then by sub id),
// so the order holds as the window moves. Each lane comes from the strongest provider
// that speaks for it in the window (higher priority, then the name that sorts first).
// A lane without spans in the window is left out, and so is an agent without lanes.
export const workSpans = (...args) => finish(workSpansSteps(...args));
export function* workSpansSteps(providers, fromMs, toMs, nowMs) {
  const won = new Map();
  for (const provider of strongestFirst(providers)) {
    for (const [key, lane] of yield* lanesOf(provider, fromMs, toMs, nowMs)) {
      if (lane.speaks && !won.has(key)) won.set(key, lane);
    }
  }
  worked(won.size);
  const byAgent = new Map();
  for (const lane of won.values()) {
    if (!lane.spans.length) continue;
    if (!byAgent.has(lane.agent)) byAgent.set(lane.agent, []);
    byAgent.get(lane.agent).push(lane);
  }
  for (const [agent, lanes] of byAgent) {
    lanes.sort((a, b) => (a.sub === null ? -1 : b.sub === null ? 1 : a.first - b.first || cmp(a.sub, b.sub)));
    byAgent.set(agent, lanes.map(({ sub, spans }) => ({ sub, spans })));
  }
  return byAgent;
}

// Every provider's events of one kind that `keep`, in the providers' order.
function* eventsOf(providers, kind, keep = () => true) {
  const out = [];
  for (const p of providers) {
    for (let i = 0; i < p.events.length; i++) {
      const e = p.events[i];
      if (pauseAt(i)) yield;
      if (e.kind === kind && keep(e)) out.push(e);
    }
    rest(p.events.length);
    yield;
  }
  return out;
}

// [{agents: [a, b] (sorted), area, from, to}]: clashes of the same pair (in either order)
// and area merged while their spans overlap or touch (a later line with the same firstTs
// extends), clipped to the window, by start. A clash line dated after toMs (now) is ignored.
// Clipping leaves no zero-length entry; a clash that was a moment inside the window stays.
export const clashes = (...args) => finish(clashesSteps(...args));
export function* clashesSteps(providers, fromMs, toMs) {
  const byKey = new Map();
  const found = yield* eventsOf(providers, "clash", (e) => e.ts <= toMs);
  for (let i = 0; i < found.length; i++) {
    const e = found[i];
    if (pauseAt(i, 2)) yield;
    const agents = [...e.agents].sort(cmp);
    const key = `${agents.join(" ")} ${e.area}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push({ key, agents, area: e.area, from: e.firstTs, to: e.lastTs });
  }
  rest(found.length, 2);
  yield;
  // Each pair and area's clashes in time order, those that overlap or touch joined.
  const merged = [];
  let done = 0;
  for (const list of byKey.values()) {
    let cur = null;
    for (const c of yield* sortSteps(list, (a, b) => a.from - b.from)) {
      if (cur && c.from <= cur.to) cur.to = Math.max(cur.to, c.to);
      else merged.push(cur = { ...c });
      if (++done % 1000 === 0) {
        worked(1000);
        yield;
      }
    }
  }
  worked(done % 1000);
  yield;
  const clipped = [];
  for (let i = 0; i < merged.length; i++) {
    const c = merged[i];
    if (pauseAt(i)) yield;
    const from = Math.max(c.from, fromMs), to = Math.min(c.to, toMs);
    if (to > from || (c.from === c.to && from === to)) clipped.push({ ...c, from, to });
  }
  rest(merged.length);
  yield;
  const sorted = yield* sortSteps(clipped, (a, b) => a.from - b.from || a.to - b.to || cmp(a.key, b.key));
  const out = [];
  for (let i = 0; i < sorted.length; i++) {
    const c = sorted[i];
    if (pauseAt(i)) yield;
    out.push({ agents: c.agents, area: c.area, from: c.from, to: c.to });
  }
  rest(sorted.length);
  return out;
}

// The point events of one kind inside [fromMs, toMs], by time.
function* pointsOf(providers, kind, fromMs, toMs, shape) {
  const found = yield* eventsOf(providers, kind, (e) => e.ts >= fromMs && e.ts <= toMs);
  const sorted = yield* sortSteps(found, (a, b) => a.ts - b.ts);
  const out = [];
  for (let i = 0; i < sorted.length; i++) {
    if (pauseAt(i)) yield;
    out.push(shape(sorted[i]));
  }
  rest(sorted.length);
  yield;
  return out;
}

// [{ts, from, to, area, fromSub, toSub}], subs null when not given.
export const handoffs = (...args) => finish(handoffsSteps(...args));
export const handoffsSteps = (providers, fromMs, toMs) => pointsOf(providers, "handoff", fromMs, toMs,
  (e) => ({ ts: e.ts, from: e.from, to: e.to, area: e.area, fromSub: e.fromSub ?? null, toSub: e.toSub ?? null }));

// [{ts, from, to, type, fromSub, toSub}], subs null when not given.
export const messages = (...args) => finish(messagesSteps(...args));
export const messagesSteps = (providers, fromMs, toMs) => pointsOf(providers, "msg", fromMs, toMs,
  (e) => ({ ts: e.ts, from: e.from, to: e.to, type: e.type, fromSub: e.fromSub ?? null, toSub: e.toSub ?? null }));

// The distinct areas present, sorted: for a legend and colours that stay put.
export const areasOf = (...args) => finish(areasOfSteps(...args));
export function* areasOfSteps(lanes, clashList, handoffList) {
  const areas = new Set();
  const lists = [clashList, handoffList];
  for (const agentLanes of lanes.values()) for (const lane of agentLanes) lists.push(lane.spans);
  let read = 0;
  for (const list of lists) {
    for (const item of list) {
      areas.add(item.area);
      if (++read % 1000 === 0) {
        worked(1000);
        yield;
      }
    }
  }
  worked(read % 1000);
  yield;
  return [...areas].sort(cmp);
}

// What the View holds after a reload, for the live agents only (a Set of keys): lanes of
// live agents; clashes, handoffs and messages whose every agent is live; their areas.
// `liveTracksSteps` is the same as a generator that pauses every chunk of events (slices.js).
export const liveTracks = (providers, live, fromMs, nowMs) => finish(liveTracksSteps(providers, live, fromMs, nowMs));
export function* liveTracksSteps(providers, live, fromMs, nowMs) {
  const kept = function* (list, keep) {
    const out = [];
    for (let i = 0; i < list.length; i++) {
      if (pauseAt(i)) yield;
      if (keep(list[i])) out.push(list[i]);
    }
    rest(list.length);
    yield;
    return out;
  };
  const lanes = new Map([...(yield* workSpansSteps(providers, fromMs, nowMs, nowMs))].filter(([agent]) => live.has(agent)));
  const clashList = yield* kept(yield* clashesSteps(providers, fromMs, nowMs), (c) => c.agents.every((a) => live.has(a)));
  const handoffList = yield* kept(yield* handoffsSteps(providers, fromMs, nowMs), (h) => live.has(h.from) && live.has(h.to));
  const msgList = yield* kept(yield* messagesSteps(providers, fromMs, nowMs), (m) => live.has(m.from) && live.has(m.to));
  return { lanes, clashList, handoffList, msgList, areas: yield* areasOfSteps(lanes, clashList, handoffList) };
}
