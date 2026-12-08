// Provider inbox v1.1: other programs tell herdradar what they know about an agent's state
// (role attention), where agents work (role activity) and who messaged whom (role comms).
// The contract for provider authors is docs/contract.md; this file is its reader and the
// attention model. The activity and comms model is tracks.js.
//
//   provider.json   {version:1, name, roles, priority}
//   event lines     {v:1, id, ts, kind:"state", agent, to, importance?, ref?, interrupt?}
//                   {v:1, id, ts, kind:"beat"}
//                   {v:1, id, ts, kind:"work", agent, sub?, area|null}
//                   {v:1, id, ts, kind:"handoff", from, to, area, fromSub?, toSub?}
//                   {v:1, id, ts, kind:"clash", agents:[a, b], area, firstTs, lastTs}
//                   {v:1, id, ts, kind:"msg", from, to, type, re?, fromSub?, toSub?}
//
// A provider's spans lie over the built-in recorder's segments (history.js `segments`).
// Wherever a provider says nothing about an agent, the built-in segments show through.
// Pure module: imports only slices.js, no I/O. Nothing here throws on bad input.
import { PARSE_UNITS, ADMIT_UNITS, finish, pauseAt, rest, sortSteps, worked } from "./slices.js";

export const STALE_MS = 900000; // an open span is trusted this long after the provider's last line
export const MAX_PROVIDERS = 16;
export const MAX_AGENTS = 512; // per provider: the first agents it names
const MAX_AREAS = 64; // per provider: a line naming one more area is bad
const MAX_SUBS = 16; // per provider and agent: a line naming one more sub is bad

const ROLES = ["attention", "activity", "comms"];
const PRIORITY_MAX = 100;
const NAME = /^[a-z0-9-]{1,32}$/;
const ID = /^[A-Za-z0-9_:.-]{1,160}$/;
const AGENT = /^[A-Za-z0-9_:.\/-]{1,64}$/; // a Herdr terminal address; used as a key, never as a path
const SUB = /^[A-Za-z0-9_:.-]{1,64}$/; // an in-process sub-agent's id, from the provider
const AREA = /^[a-z0-9][a-z0-9-]{0,31}$/; // shown on screen as written
const MSG_TYPES = ["request", "reply", "relay"];
const MANIFEST_KEYS = ["version", "name", "roles", "priority"];
// Each kind belongs to one role (a beat to every role) and has a closed set of keys.
const KINDS = {
  state: { role: "attention", required: ["v", "id", "ts", "kind", "agent", "to"], optional: ["importance", "ref", "interrupt"] },
  beat: { role: null, required: ["v", "id", "ts", "kind"], optional: [] },
  work: { role: "activity", required: ["v", "id", "ts", "kind", "agent", "area"], optional: ["sub"] },
  handoff: { role: "activity", required: ["v", "id", "ts", "kind", "from", "to", "area"], optional: ["fromSub", "toSub"] },
  clash: { role: "activity", required: ["v", "id", "ts", "kind", "agents", "area", "firstTs", "lastTs"], optional: [] },
  msg: { role: "comms", required: ["v", "id", "ts", "kind", "from", "to", "type"], optional: ["re", "fromSub", "toSub"] },
};
// What a provider may say, and the status the views draw for it.
const DRAWN = { working: "working", blocked: "blocked", review: "done", done: "done", idle: "idle" };

const isRecord = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const matches = (pattern, x) => typeof x === "string" && pattern.test(x);

export const validProviderName = (name) => matches(NAME, name);

// ---- reading what a provider wrote ----

function manifestFault(m) {
  if (!isRecord(m)) return "not an object";
  const own = Object.keys(m);
  if (own.length !== MANIFEST_KEYS.length || !MANIFEST_KEYS.every((k) => Object.hasOwn(m, k))) {
    return `keys must be exactly ${MANIFEST_KEYS.join(", ")}`;
  }
  if (m.version !== 1) return "unknown version";
  if (!validProviderName(m.name)) return "bad name";
  if (!Array.isArray(m.roles) || m.roles.length === 0) return "roles must be a non-empty list";
  if (!m.roles.every((r) => ROLES.includes(r))) return "unknown role";
  if (new Set(m.roles).size !== m.roles.length) return "repeated role";
  if (!Number.isInteger(m.priority) || Math.abs(m.priority) > PRIORITY_MAX) {
    return `priority must be an integer from -${PRIORITY_MAX} to ${PRIORITY_MAX}`;
  }
  return null;
}

// {ok: true, manifest: {name, roles, priority}} or {ok: false, reason}.
export function parseManifest(text) {
  let m;
  try { m = JSON.parse(text); } catch { return { ok: false, reason: "not JSON" }; }
  const reason = manifestFault(m);
  if (reason) return { ok: false, reason };
  return { ok: true, manifest: { name: m.name, roles: [...m.roles], priority: m.priority } };
}

const isTime = (x) => Number.isFinite(x) && x >= 0;
const optionalOk = (o, key, valid) => !Object.hasOwn(o, key) || valid(o[key]);
const isSub = (x) => matches(SUB, x);
const isArea = (x) => matches(AREA, x);
const isPair = (from, to) => matches(AGENT, from) && matches(AGENT, to) && from !== to;

// The rules of the 1.1 kinds past their keys, id and ts.
function validTrack(o) {
  switch (o.kind) {
    case "work": return matches(AGENT, o.agent) && (o.area === null || isArea(o.area)) && optionalOk(o, "sub", isSub);
    case "handoff": return isPair(o.from, o.to) && isArea(o.area) && optionalOk(o, "fromSub", isSub) && optionalOk(o, "toSub", isSub);
    case "msg": return isPair(o.from, o.to) && MSG_TYPES.includes(o.type) && optionalOk(o, "re", (x) => matches(ID, x))
      && optionalOk(o, "fromSub", isSub) && optionalOk(o, "toSub", isSub);
    default: // clash
      return Array.isArray(o.agents) && o.agents.length === 2 && isPair(o.agents[0], o.agents[1]) && isArea(o.area)
        && isTime(o.firstTs) && isTime(o.lastTs) && o.firstTs <= o.lastTs && o.lastTs <= o.ts;
  }
}

function validEvent(o, roles) {
  if (!isRecord(o) || o.v !== 1 || !Object.hasOwn(KINDS, o.kind)) return false;
  const { role, required, optional } = KINDS[o.kind];
  if (role !== null && !roles.includes(role)) return false;
  if (!required.every((k) => Object.hasOwn(o, k))) return false;
  if (!Object.keys(o).every((k) => required.includes(k) || optional.includes(k))) return false;
  if (!matches(ID, o.id) || !isTime(o.ts)) return false;
  if (o.kind === "beat") return true;
  if (o.kind !== "state") return validTrack(o);
  if (!matches(AGENT, o.agent)) return false;
  if (o.to !== null && !Object.hasOwn(DRAWN, o.to)) return false;
  if (Object.hasOwn(o, "importance") && !(Number.isFinite(o.importance) && o.importance >= 0 && o.importance <= 1)) return false;
  if (Object.hasOwn(o, "ref") && !matches(ID, o.ref)) return false;
  if (Object.hasOwn(o, "interrupt") && o.interrupt !== true) return false;
  return true;
}

// The area a line names (null for none) and the [agent, sub] pairs it names.
const areaOf = (o) => (o.kind === "work" || o.kind === "handoff" || o.kind === "clash" ? o.area : null);
const subsOf = (o) => [[o.agent, o.sub], [o.from, o.fromSub], [o.to, o.toSub]].filter(([, sub]) => sub !== undefined);

// The valid events of one provider's text (one file, or its files joined), with two counts:
// `bad` lines broke a rule and were skipped; `repeated` lines carried an id already seen
// (the first line with an id is kept, so writing a line twice is harmless).
// `roles` are the provider's: a line of a kind whose role is not among them is bad.
// A line naming a 65th area of the provider, or a 17th sub of one agent, is bad too, counted
// in the order lines are read. A line dated after `nowMs` is kept for its time but takes no
// slot until then.
// `parseEventsSteps` is the same as a generator that pauses as it goes (slices.js). It is two
// passes, so that a file read before need not be read again: `readEventsSteps` (each line by
// itself) and `admitEventsSteps` (the lines of all the files together).
export const parseEvents = (text, roles, nowMs) => finish(parseEventsSteps(text, roles, nowMs));
export function* parseEventsSteps(text, roles = ["attention"], nowMs = Infinity) {
  const read = yield* readEventsSteps(text, roles);
  const { events, bad, repeated } = yield* admitEventsSteps([read.valid], nowMs);
  return { events, bad: read.bad + bad, repeated };
}

// One text's lines that are valid by themselves, in order: {valid, bad}. What a line is
// depends on nothing but the line and the provider's roles.
export function* readEventsSteps(text, roles = ["attention"]) {
  const valid = [];
  let bad = 0;
  const raws = String(text ?? "").replace(/^\uFEFF/, "").split("\n");
  for (let i = 0; i < raws.length; i++) {
    const raw = raws[i];
    if (pauseAt(i, PARSE_UNITS)) yield;
    if (raw.trim() === "") continue;
    let o;
    try { o = JSON.parse(raw); } catch { bad++; continue; }
    if (validEvent(o, roles)) valid.push(o);
    else bad++;
  }
  rest(raws.length, PARSE_UNITS);
  yield;
  return { valid, bad };
}

// The events of a provider from its texts' valid lines (`lists`, in the order the texts are
// read): repeated ids and lines past the limits left out and counted. `next` is when the
// first of the lines dated after `nowMs` falls (null when there is none): from then on the
// same lists give something else.
export function* admitEventsSteps(lists, nowMs = Infinity) {
  const events = [];
  const seen = new Set();
  const areas = new Set();
  const subs = new Map(); // agent -> Set of its subs
  let bad = 0;
  let repeated = 0;
  let next = null;
  for (const list of lists) {
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (pauseAt(i, ADMIT_UNITS)) yield;
      if (seen.has(o.id)) { repeated++; continue; }
      const counted = o.ts <= nowMs;
      if (!counted && (next === null || o.ts < next)) next = o.ts;
      const area = counted ? areaOf(o) : null;
      const named = counted ? subsOf(o) : [];
      if ((area !== null && !areas.has(area) && areas.size >= MAX_AREAS)
        || named.some(([agent, sub]) => !subs.get(agent)?.has(sub) && (subs.get(agent)?.size ?? 0) >= MAX_SUBS)) { bad++; continue; }
      if (area !== null) areas.add(area);
      for (const [agent, sub] of named) {
        if (!subs.has(agent)) subs.set(agent, new Set());
        subs.get(agent).add(sub);
      }
      seen.add(o.id);
      events.push(o);
    }
    rest(list.length, ADMIT_UNITS);
    yield;
  }
  return { events, bad, repeated, next };
}

// ---- what a provider covers ----

const importanceOf = (e) => (Object.hasOwn(e, "importance") ? e.importance : null);
// An interrupt means something only on a wait for the person; elsewhere it is ignored.
const interruptOf = (e) => e.interrupt === true && (e.to === "blocked" || e.to === "review");

// The events up to now, in time order. An event dated after now is ignored until its time
// comes: it must not keep a dead provider fresh.
function* upTo(events, nowMs, keep) {
  const past = [];
  let ordered = true;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (pauseAt(i)) yield;
    if (e.ts > nowMs || !keep(e)) continue;
    if (past.length && past.at(-1).ts > e.ts) ordered = false;
    past.push(e);
  }
  rest(events.length);
  yield;
  return ordered ? past : yield* sortSteps(past, (a, b) => a.ts - b.ts);
}

// The silence rule, shared by attention and activity: walks the events up to now in time
// order, handing each to `step`. A silence of STALE_MS between two lines, or after the
// last one, ends every open span STALE_MS after the line before the silence: `closeAll(at)`
// is called there. Returns {fresh, at}: whether the provider is still heard at now, and
// when the spans still open end (now, or STALE_MS after the last line). `keep` says which
// events are walked (all of them when left out).
// A generator that pauses every chunk of events (slices.js).
export function* walkInTimeSteps(events, nowMs, step, closeAll, keep = () => true) {
  let lastTs = -Infinity;
  const past = yield* upTo(events, nowMs, keep);
  for (let i = 0; i < past.length; i++) {
    const e = past[i];
    if (pauseAt(i)) yield;
    if (e.ts - lastTs >= STALE_MS) closeAll(lastTs + STALE_MS);
    lastTs = e.ts;
    step(e);
  }
  rest(past.length);
  yield;
  return nowMs - lastTs >= STALE_MS ? { fresh: false, at: lastTs + STALE_MS, lastTs } : { fresh: true, at: nowMs, lastTs };
}

// Attention sees only these kinds; work and message lines neither keep it fresh nor change it.
const attentionLine = (e) => e.kind === "state" || e.kind === "beat";

// What one provider says, per agent:
//   spans   Map<agent, [{from, to, status, importance, interrupt, provider}]>, time order, no overlaps
//   open    Map<agent, span>: the span still running at now (it may have no length yet)
// A span runs from its event to the agent's next event. `to: null` ends a span without
// starting one. A silence of STALE_MS between two lines of the provider, or after its last
// one, ends every open span STALE_MS after the line before the silence.
// `lastTs` is the time of the provider's last attention line up to now (-Infinity without one).
// A generator that pauses every chunk of events.
function* coverageOf(provider, nowMs) {
  const spans = new Map();
  const open = new Map();
  const heard = new Set();
  const close = (agent, at) => {
    const span = open.get(agent);
    open.delete(agent);
    span.to = at;
    if (span.to <= span.from) return;
    if (!spans.has(agent)) spans.set(agent, []);
    spans.get(agent).push(span);
  };
  const closeAll = (at) => { for (const agent of [...open.keys()]) close(agent, at); };

  const end = yield* walkInTimeSteps(provider.events, nowMs, (e) => {
    if (e.kind !== "state") return;
    if (!heard.has(e.agent)) {
      if (heard.size >= MAX_AGENTS) return;
      heard.add(e.agent);
    }
    const status = e.to === null ? null : DRAWN[e.to];
    const importance = importanceOf(e);
    const interrupt = interruptOf(e);
    const span = open.get(e.agent);
    if (span && span.status === status && span.importance === importance && span.interrupt === interrupt) return; // says nothing new
    if (span) close(e.agent, e.ts);
    if (status !== null) open.set(e.agent, { from: e.ts, to: e.ts, status, importance, interrupt, provider: provider.name });
  }, closeAll, attentionLine);

  if (!end.fresh) {
    closeAll(end.at);
    return { spans, open, lastTs: end.lastTs };
  }
  const running = new Map(open);
  closeAll(nowMs);
  return { spans, open: running, lastTs: end.lastTs };
}

function* clip(spans, fromMs, toMs) {
  const out = [];
  for (let i = 0; i < spans.length; i++) {
    const s = spans[i];
    if (pauseAt(i)) yield;
    const from = Math.max(s.from, fromMs);
    const to = Math.min(s.to, toMs);
    if (to > from) out.push({ ...s, from, to });
  }
  rest(spans.length);
  yield;
  return out;
}

// `top` laid over `base`: base segments are cut where a top span covers them.
// Both are in time order and free of overlaps, and so is the result. One pass over each, with
// a pause every chunk of segments and spans.
function* overlay(base, top) {
  let done = 0;
  const counted = () => {
    if (++done % 1000 !== 0) return false;
    worked(1000);
    return true;
  };
  const left = []; // what shows of the base
  let first = 0; // the first top span that can still touch a base segment
  for (const seg of base) {
    while (first < top.length && top[first].to <= seg.from) {
      first++;
      if (counted()) yield;
    }
    let from = seg.from;
    for (let i = first; i < top.length && top[i].from < seg.to; i++) {
      if (top[i].from > from) left.push({ ...seg, from, to: top[i].from });
      from = Math.max(from, top[i].to);
      if (counted()) yield;
    }
    if (from < seg.to) left.push({ ...seg, from, to: seg.to });
    if (counted()) yield;
  }
  const out = [];
  let l = 0;
  let t = 0;
  while (l < left.length || t < top.length) {
    const takeTop = l >= left.length || (t < top.length && top[t].from < left[l].from);
    out.push(takeTop ? { ...top[t++] } : left[l++]);
    if (counted()) yield;
  }
  worked(done % 1000);
  yield;
  return out;
}

// Strongest first: the higher priority, then the name that sorts first.
export const strongestFirst = (providers) => [...providers].sort(
  (a, b) => b.priority - a.priority || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
);

// ---- what the views ask ----

// builtin: Map<key, [{from, to, status}]> from history.js `segments`.
// providers: [{name, priority, events}], events from parseEvents.
// Returns a new map of the same shape. A segment that came from a provider also carries
// `importance` (0 to 1, or null), `interrupt` and `provider` (its name). An agent that only a provider
// knows gets an entry too; the caller decides whether that agent is shown.
// `mergeSegmentsSteps` is the same as a generator: it pauses every chunk of events, segments
// and spans.
export const mergeSegments = (...args) => finish(mergeSegmentsSteps(...args));
export function* mergeSegmentsSteps(builtin, providers, fromMs, toMs, nowMs) {
  const out = new Map();
  let copied = 0;
  for (const [key, segs] of builtin) {
    const copy = [];
    for (const seg of segs) {
      copy.push({ ...seg });
      if (++copied % 1000 === 0) {
        worked(1000);
        yield;
      }
    }
    out.set(key, copy);
  }
  worked(copied % 1000);
  yield;
  for (const provider of strongestFirst(providers).reverse()) {
    for (const [key, spans] of (yield* coverageOf(provider, nowMs)).spans) {
      const top = yield* clip(spans, fromMs, toMs);
      if (top.length) out.set(key, yield* overlay(out.get(key) ?? [], top));
    }
  }
  return out;
}

// Each provider's coverage at now, strongest first: [{name, spans, open}]. Built once per call
// of what the views ask.
// `coversSteps` is the same as a generator that pauses every chunk of events.
export function* coversSteps(providers, nowMs) {
  const covers = [];
  for (const p of strongestFirst(providers)) covers.push({ name: p.name, ...(yield* coverageOf(p, nowMs)) });
  return covers;
}
const coversOf = (providers, nowMs) => finish(coversSteps(providers, nowMs));

// What the strongest cover with something to say holds for this agent: see currentState.
function stateIn(covers, key) {
  for (const { name, spans, open } of covers) {
    const span = open.get(key);
    if (!span) continue;
    let since = span.from;
    const earlier = spans.get(key) ?? [];
    for (let i = earlier.length - 1; i >= 0; i--) {
      const s = earlier[i];
      if (s === span) continue;
      if (s.to !== since || s.status !== span.status) break;
      since = s.from;
    }
    return { status: span.status, since, importance: span.importance, interrupt: span.interrupt, provider: name };
  }
  return null;
}

// What the strongest provider with something to say holds for this agent right now:
// {status, since, importance, interrupt, provider}, or null when the built-in state applies.
// `since` is when the status began; a later event that only changes the importance or the
// interrupt keeps it.
export const currentState = (providers, key, nowMs) => stateIn(coversOf(providers, nowMs), key);

// The live items as every view draws them (the one rule for status, wait and source):
// where a provider holds a state for an item now, its status replaces Herdr's and the item
// gains `provider` (the name), `since` (when that status began), `importance` (or null) and
// `interrupt` (true while the provider marks the wait as one).
// Every other item is returned as it is. Keys only a provider knows add no item.
export const applyProviders = (items, providers, nowMs) => applyCovers(items, coversOf(providers, nowMs), nowMs);

// The same from covers worked out a moment ago (`coversSteps`), read at `nowMs`: a provider
// gone silent since (STALE_MS after its last attention line) holds nothing any more. A line
// dated after the covers were worked out is not in them.
export function applyCovers(items, built, nowMs) {
  const covers = built.filter((c) => nowMs - c.lastTs < STALE_MS);
  if (!covers.length) return items;
  return items.map((it) => {
    const s = stateIn(covers, it.key);
    return s ? { ...it, status: s.status, provider: s.provider, since: s.since, importance: s.importance, interrupt: s.interrupt } : it;
  });
}

// The providers the attention model reads, as {name, priority, events}: those with the
// attention role, with their `attention` events (store.js `loadInbox`).
export const attentionProviders = (providers) => providers
  .filter((p) => p.roles.includes("attention"))
  .map((p) => ({ name: p.name, priority: p.priority, events: p.attention }));
