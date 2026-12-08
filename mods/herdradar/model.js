// Turns Herdr's agent list into the mod's own items, decides which are visible and orders
// them by urgency.
// Pure: no host calls. A pane-less sub-agent is not in agents(); it comes from
// terminals() (see RECIPE.md).
import { STATUSES } from "./props.js";

const programName = (a) => a.app || a.program?.name || "";

// What an agent is called, the one place that decides: its pane's name when it has one
// (not blank after trimming), else its tab's name (not empty, not only digits), else its
// program's name. It is `tab` on an item, and the `tab` key of a history line.
const labelOf = (a) => {
  const p = typeof a.pane_name === "string" ? a.pane_name.trim() : "";
  if (p !== "") return p;
  const t = a.tab_name ?? "";
  return t === "" || /^\d+$/.test(t) ? programName(a) : t;
};

// A sub-agent has no pane to report "done": its parent's done is the news.
const subStatus = (s) => (s === "error" ? "blocked" : s === "done" ? "idle" : s);
// terminals() gives status as a plain word: only the four statuses (props.js) are kept.
// Herdr's time the status began: epoch ms, or null when it gives none.
const timeOf = (ms) => (typeof ms === "number" && Number.isFinite(ms) && ms > 0 ? ms : null);

export function toItems(agents, terminals = []) {
  const live = new Map(terminals.filter((t) => t.state === "live").map((t) => [t.address, t]));
  const items = agents.map((a) => ({
    key: a.address,
    space: a.space,
    spaceName: a.space_name,
    tab: labelOf(a),
    app: programName(a) || null,
    status: a.status,
    sub: false,
    parent: live.get(a.address)?.parent ?? null,
    since: timeOf(a.since),
  }));
  const byKey = new Map(items.map((i) => [i.key, i]));

  // Pane-less sub-agents, parents before children so each can inherit its place.
  const pending = [...live.values()].filter((t) => !byKey.has(t.address) && STATUSES.includes(subStatus(t.status)));
  for (let progress = true; progress && pending.length; ) {
    progress = false;
    for (let i = pending.length - 1; i >= 0; i--) {
      const home = byKey.get(pending[i].parent);
      if (!home) continue;
      const [t] = pending.splice(i, 1);
      const it = {
        key: t.address, space: home.space, spaceName: home.spaceName, tab: home.tab,
        app: programName(t) || null, status: subStatus(t.status), sub: true, parent: t.parent,
        since: timeOf(t.status_ms),
      };
      byKey.set(it.key, it);
      items.push(it);
      progress = true;
    }
  }
  return items;
}

// Every terminal pane Herdr has (panes()), in Herdr's order: by its space's place, its tab's place
// in the space (spaces()), then its place in the pane list. Each {key: its terminal, pane, tab,
// space, name, agent: whether the pane reports an agent's status}. Mod panes, and panes in a tab
// no space lists, are left out. The name is the pane's own (not blank after trimming); else, when
// someone named its tab, the tab's name, followed by the program's when the tab holds more than
// one terminal pane, agents' panes included, and from the tab's second terminal pane on by that
// pane's place among all of them in pane order, whatever they run ("split zsh", "split sleep 2",
// "split zsh 3"); else the program's; else "terminal". Never its title, and never the `app` an
// agent reported (Herdr keeps it on the pane after the agent quits): the program is what the pane
// runs now (`program.name`), unless that is an agent's own report (`program.agent`). The number
// compares no names: it is the pane's place alone, so a pane starting or ending an agent, or
// changing its program, moves no number; only a pane opening or closing before it does. An
// unnamed tab, or a tab with one terminal pane, numbers nothing.
// Whether it is drawn as an agent's row is not decided here (timeline.js `withTerminals`).
const runsNow = (p) => (p.program && p.program.agent !== true && typeof p.program.name === "string" ? p.program.name.trim() : "");
export function toTerminals(panes, spaces) {
  const tabs = new Map();
  (spaces ?? []).forEach((s, si) => (s.tabs ?? []).forEach((t, ti) => {
    tabs.set(t.id, { space: s.id, si, ti: Number.isFinite(t.index) ? t.index : ti, name: t.named === true && t.name ? t.name : "", count: 0, place: 0 });
  }));
  const shown = new Set((panes ?? []).filter((p) => tabs.has(p?.tab) && !p.mod && typeof p.terminal === "string" && p.terminal !== ""));
  for (const p of shown) tabs.get(p.tab).count++;
  const list = [];
  (panes ?? []).forEach((p, pi) => {
    if (!shown.has(p)) return;
    const where = tabs.get(p.tab);
    const own = typeof p.name === "string" ? p.name.trim() : "";
    const program = runsNow(p);
    const several = where.name && where.count > 1;
    const byTab = several ? `${where.name} ${program || "terminal"}` : where.name;
    const name = own || byTab || program || "terminal";
    list.push({ at: [where.si, where.ti, pi], numbered: !own && several, it: { key: p.terminal, pane: p.pane, tab: p.tab, space: where.space, name, agent: p.status != null } });
  });
  list.sort((a, b) => a.at[0] - b.at[0] || a.at[1] - b.at[1] || a.at[2] - b.at[2]);
  // A pane's place among all of its tab's terminal panes, in pane order, whatever they run; a
  // row named by the tab carries it from the second pane on. No names are compared.
  for (const x of list) {
    const n = ++tabs.get(x.it.tab).place;
    if (x.numbered && n > 1) x.it.name = `${x.it.name} ${n}`;
  }
  return list.map((x) => x.it);
}

// When an item's status began (epoch ms) or null: a provider's since where a provider gives
// the state, else Herdr's since when it is not later than now (not for idle: Herdr keeps a
// done agent's time when it is looked at and turns idle), else the first of `sources` whose
// entry for the item has its status (its since, which may be null), else null.
// sources: Map<key, {status, since}>, in order; the View passes the history (history.js
// `statusSince`), then its own sightings (`sightings`).
export function waitStart(it, nowMs, ...sources) {
  if (it.provider) return it.since;
  if (it.status !== "idle" && it.since != null && it.since <= nowMs) return it.since;
  for (const source of sources) {
    const s = source.get(it.key);
    if (s?.status === it.status) return s.since;
  }
  return null;
}

// What was seen live, from the last sightings `prev` and the items now: Map<key, {status,
// since}>. `since` is when the status was first seen, or null when the agent itself was first
// seen in it (start unknown). An agent no longer among the items is dropped.
export function sightings(prev, items, nowMs) {
  const next = new Map();
  for (const it of items) {
    const was = prev.get(it.key);
    next.set(it.key, !was ? { status: it.status, since: null } : was.status === it.status ? was : { status: it.status, since: nowMs });
  }
  return next;
}

// Each status's place, most urgent first.
export const RANK = Object.freeze(Object.fromEntries(STATUSES.map((s, i) => [s, i])));
// Blocked and done wait for the person; working and idle do not.
export const needsYou = (status) => status === "blocked" || status === "done";
// A provider's importance (inbox.js keeps only a number from 0 to 1); none is 0.
const weight = (it) => it.importance ?? 0;

// Keys from most to least urgent: blocked, done, working, idle. Inside blocked and done an
// interrupt comes first, then higher importance, then the longest known wait (unknown waits
// last); ties, and working and idle, go by key. items: the effective items (providers applied).
// waits: Map<key, epoch ms the status began | null>.
export function urgencyOrder(items, waits, nowMs) {
  const waited = (it) => {
    const since = waits.get(it.key);
    return since == null ? -Infinity : nowMs - since;
  };
  const cmp = (a, b) => {
    const ra = RANK[a.status] ?? 4, rb = RANK[b.status] ?? 4;
    if (ra !== rb) return ra - rb;
    if (ra <= 1) {
      const ia = a.interrupt === true, ib = b.interrupt === true;
      if (ia !== ib) return ia ? -1 : 1;
      if (weight(a) !== weight(b)) return weight(b) - weight(a);
      const wa = waited(a), wb = waited(b);
      if (wa !== wb) return wb > wa ? 1 : -1;
    }
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  };
  return [...items].sort(cmp).map((it) => it.key);
}

export function visible(items, props, where) {
  return items.filter((it) => {
    if (it.sub) {
      if (props.subagents === "off") return false;
      if (props.subagents === "blocked" && it.status !== "blocked") return false;
    }
    if (where === "radar") {
      if (it.status === "idle" && !props.showIdle) return false;
      if (it.status === "working" && !props.showWorking) return false;
    }
    return true;
  });
}
