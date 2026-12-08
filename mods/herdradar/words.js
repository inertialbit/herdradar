// The sentences herdradar builds from what it knows: waits and spans, names, the hovers on a
// blip and the centre, the card's wait and changes, the collapsed summaries, the storage note
// and the line after you were away (RECIPE.md "Words on screen"). The draw files still write
// their own short fixed hovers (a bar, a strip, a mark), and the tick and pointer time formats
// stay with the timeline (timeline.js).
// Pure module: imports only model.js.
import { needsYou } from "./model.js";

const MIN = 60000;

// "<1m", "12m", "2h 5m", "3d 4h": every wait and span the mod writes.
export function duration(ms) {
  const m = Math.floor(ms / MIN);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d ${h % 24}h`;
}

const pad = (n) => String(n).padStart(2, "0");

// "HH:MM" on the local 24-hour clock.
export const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

// Short weekday names, from Date's getDay(): a fixed table, so they read the same on every machine.
export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// How a hover names an agent that has no row name to show.
export const SOMEONE = "another agent";

// A row's name: the tab, or "space / tab" with groupBy "none".
export const rowName = (it, groupBy) => (groupBy === "none" ? `${it.spaceName} / ${it.tab}` : it.tab);

// The names rows under a space's row show (`names`, in order): a name that begins with the space's
// name (letter case aside) and then one or more separators (- _ / : . · or a space) shows only
// the rest ("atlas-api" under atlas: "api"). Kept whole when nothing would be left, when the
// letters run on with no separator ("atlasapi"), and when two names that differ would then read
// the same (both kept whole). Only what a row draws; the names themselves are not changed.
const SPACE_SEP = /^[-_/:.·\s]+/;
export function underSpace(space, names) {
  const cut = (name) => {
    if (!space || typeof name !== "string" || name.length <= space.length) return name;
    if (name.slice(0, space.length).toLowerCase() !== space.toLowerCase()) return name;
    const sep = SPACE_SEP.exec(name.slice(space.length));
    const rest = sep ? name.slice(space.length + sep[0].length).trim() : "";
    return rest ? rest : name;
  };
  const shown = names.map(cut);
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i < shown.length; i++) {
      for (let j = 0; j < shown.length; j++) {
        if (i === j || shown[i] !== shown[j] || names[i] === names[j]) continue;
        for (const k of [i, j]) {
          if (shown[k] !== names[k]) {
            shown[k] = names[k];
            changed = true;
          }
        }
      }
    }
  }
  return shown;
}

// The labels on the dish: each agent's own name (its tab), without the space prefix rowName adds with
// groupBy none. A name that two spaces share keeps the prefix, on every agent bearing it (a
// sub-agent takes its parent's name and space, and never makes a name shared). Agents of one
// space with the same name keep the short name. An empty name falls back to rowName.
// -> Map<key, text>.
export function dishNames(items, groupBy) {
  const spaces = new Map();
  for (const it of items) {
    if (it.sub) continue;
    if (!spaces.has(it.tab)) spaces.set(it.tab, new Set());
    spaces.get(it.tab).add(it.space);
  }
  return new Map(items.map((it) => [it.key, !it.tab || spaces.get(it.tab)?.size > 1 ? rowName(it, groupBy) : it.tab]));
}

// "waiting 12m" for blocked and done, "for 12m" for working and idle, in every hover and on
// the card; when nothing gives its start (null since), the unknown words for a wait or a status.
export function waitWords(status, since, now) {
  if (since != null) return `${needsYou(status) ? "waiting" : "for"} ${duration(now - since)}`;
  return needsYou(status) ? "wait unknown (began before herdradar was watching)" : "since unknown";
}

// A blip's hover: "tab · space · status · waiting 12m", then " · from <provider>".
export function tipFor(it, since, now) {
  const from = it.provider ? ` · from ${it.provider}` : "";
  return `${it.tab} · ${it.spaceName} · ${it.status} · ${waitWords(it.status, since, now)}${from}`;
}

// The centre's hover: "open <name>" with centerOpens; else, for the most urgent agent while
// someone needs you, "go to <row name> · <status> · <wait>"; else null.
export function centreTip(centerOpens, urgent, since, now, groupBy) {
  if (centerOpens) return `open ${centerOpens}`;
  return urgent ? `go to ${rowName(urgent, groupBy)} · ${urgent.status} · ${waitWords(urgent.status, since, now)}` : null;
}

// A closed agent's name on the timeline, hovered: "web · closed 12m ago".
export const closedTip = (name, ms) => `${name} · closed ${duration(ms)} ago`;

// "HH:MM from → to" in local 24-hour time; a null from is "start", a null to "gone".
export const changeText = ({ ts, from, to }) => `${hhmm(new Date(ts))} ${from ?? "start"} → ${to ?? "gone"}`;

// How many of `items` are in each status: {blocked, done, working, idle}. The one count every
// view takes who needs you from (the radar's centre, the summaries, the status header).
export function statusCounts(items) {
  const n = { blocked: 0, done: 0, working: 0, idle: 0 };
  for (const it of items) if (it.status in n) n[it.status]++;
  return n;
}

// Who needs you among `items`: "2 blocked · 1 done", "1 done", or "" when nobody.
export function needText(items) {
  const n = statusCounts(items);
  return [[n.blocked, "blocked"], [n.done, "done"]].filter(([c]) => c > 0).map(([c, w]) => `${c} ${w}`).join(" · ");
}

// Who is next: the agent, its space and its wait (each null when unknown), and the place as one
// text (`space · wait`).
const nextOf = (agent, space, wait) => ({ agent, place: [space, wait].filter(Boolean).join(SEPARATOR), space, wait });

// The status header's three lines, from the listed items and the most urgent agent (`urgent`,
// null while nobody is waiting; `since` when its wait began, or null):
// headline: "3 waiting on you" (blocked and done, `statusCounts`), or ALL_CLEAR;
// split: parts {text, kind}: "2 blocked", "1 done" (kind the status) while someone waits, else
//   "3 working", "2 idle" (kind "muted"); zero parts dropped;
// next: {agent, place, space, wait} for the line "Next  <agent>  <space> · <wait> ›" (the wait left out when
//   unknown), or null at rest.
export function statusLines(items, urgent, since, now) {
  const n = statusCounts(items);
  const waiting = n.blocked + n.done;
  const parts = (pairs, kind) => pairs.filter(([c]) => c > 0).map(([c, w]) => ({ text: `${c} ${w}`, kind: kind ?? w }));
  const split = waiting ? parts([[n.blocked, "blocked"], [n.done, "done"]]) : parts([[n.working, "working"], [n.idle, "idle"]], "muted");
  const next = urgent
    ? nextOf(urgent.tab || SOMEONE, urgent.spaceName || null, since != null ? duration(Math.max(0, now - since)) : null)
    : null;
  return { headline: waiting ? `${waiting} ${WAITING}` : ALL_CLEAR, split, next };
}

// The headline's words after the count.
export const WAITING = "waiting on you";
// The word that starts the status header's third line.
export const NEXT = "Next";

// The centre's (and the status header's) hover: who needs you, "interrupt" while one is live,
// then what a press does (`centreTip`), each part only when there is one.
export const centreHover = (items, interrupt, tip) => [needText(items), interrupt && "interrupt", tip].filter(Boolean).join(SEPARATOR);

// What the radar's centre, and a collapsed timeline, say when nobody is blocked or done.
export const ALL_CLEAR = "All clear";

// What a collapsed timeline says about its rows' agents: "2 blocked · 1 done", or "All clear".
export const collapsedSummary = (items) => needText(items) || ALL_CLEAR;

// The quiet line about storage trouble under the timeline, or null when all is well.
// health: {saving, loading, bad, inboxLoading, skipped: {providers, files, lines}}.
export function storageNote(h) {
  const parts = [];
  if (!h.saving) parts.push("history not saving");
  if (!h.loading) parts.push("history not loading");
  if (h.coarse) parts.push(h.coarse === "off" ? "history too large to draw" : "history very large: timeline drawn coarsely");
  if (h.bad > 0) parts.push(`${h.bad} history line${h.bad === 1 ? "" : "s"} skipped`);
  if (!h.inboxLoading) parts.push("providers not loading");
  for (const [n, what] of [[h.skipped.providers, "provider"], [h.skipped.files, "provider file"], [h.skipped.lines, "provider line"]]) {
    if (n > 0) parts.push(`${n} ${what}${n === 1 ? "" : "s"} skipped`);
  }
  return parts.length ? parts.join(" · ") : null;
}

// What an away line counts, in this order (history.js `awayChanges`): what matters on return.
// Working and idle are left out: they ask nothing of you. Each with the kind its part is drawn
// in: blocked and done in their status colours, the rest plain (the draw picks the colours).
const AWAY_KINDS = [["blocked", "blocked"], ["done", "done"], ["gone", "gone"], ["appeared", "new"], ["restarted", "restarted"]];
const partKind = (kind) => (kind === "blocked" || kind === "done" ? kind : "plain");
const handoffWords = (n) => `${n} handoff${n === 1 ? "" : "s"}`;

// A stretch's prefix: "away 1h 5m" for an away (its length); for a quiet one (`quiet`),
// "since 23:53", the local clock time of the last sign, with the short weekday too when that was
// on an earlier local day than `now` ("since Tue 23:53"). strip: {left, back, quiet?}.
export function stretchHead(strip, now) {
  if (!strip.quiet) return `away ${duration(strip.back - strip.left)}`;
  const d = new Date(strip.left), today = new Date(now);
  const sameDay = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
  return `since ${sameDay ? "" : `${WEEKDAYS[d.getDay()]} `}${hhmm(d)}`;
}

// The prefix while the timeline shows the stretch: "showing 13:25–14:30", its start and end on
// the local clock, the start with its short weekday when that was on an earlier local day than
// `now` ("showing Tue 23:53–00:40"). strip: {left, back}.
export const SHOWING = "showing";
export function showingHead(strip, now) {
  const d = new Date(strip.left), today = new Date(now);
  const sameDay = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
  return `${SHOWING} ${sameDay ? "" : `${WEEKDAYS[d.getDay()]} `}${hhmm(d)}–${hhmm(new Date(strip.back))}`;
}

// How each window is named on its button and in the way back to it.
export const WINDOW_NAMES = { "1h": "1 h", today: "today", "24h": "24 h", "72h": "72 h", "7d": "7 d" };

// The timeline header's new-space button, hovered and as its accessibility label.
export const NEW_SPACE = "new space";

// The mark at the list's bottom edge while rows go on below it.
export const MORE_ROWS = "▾ more";

// The way back from a zoom: "back to today", the window it returns to.
export const backTo = (window) => `back to ${WINDOW_NAMES[window] ?? window}`;

const NOTHING_NEW = "nothing new";
// Between two parts of a line.
export const SEPARATOR = " · ";
// The last part of a line cut short.
const MORE = { text: "…", kind: "more" };

// A line's parts as one string: what is measured, and what the tests read.
export const joinParts = (parts) => parts.map((p) => p.text).join(SEPARATOR);

// The line after a stretch, as parts {text, kind}, kind "prefix", "blocked", "done", "plain" or
// "more": "away 1h 5m · 1 blocked · 2 done" or "since 23:53 · 2 done" (head: `stretchHead`),
// zero parts dropped. When `fits(text)` says the whole does not fit, the head goes first (with a
// `short` head, as while the timeline shows the stretch, it is first replaced by that:
// "showing · 1 blocked"), then whole parts are kept in order while they fit with a closing "…";
// when not even the first does, the first (which the draw may still cut) and "…" when more were
// hidden. When nothing it counts changed: "away 1h 5m · nothing new", the head always kept
// (alone, "nothing new" would not say since when), or the head alone when `checked` is false (the
// lines to compare were not there); either is cut only where it is drawn, after the head gave way
// to its `short` form if it has one. handoffs: how many a provider recorded in the stretch.
export function awayParts(changes, handoffs, head, fits = () => true, checked = true, short = null) {
  const counts = AWAY_KINDS.filter(([kind]) => changes[kind].length)
    .map(([kind, word]) => ({ text: `${changes[kind].length} ${word}`, kind: partKind(kind) }));
  if (handoffs > 0) counts.push({ text: handoffWords(handoffs), kind: "plain" });
  const prefix = { text: head, kind: "prefix" };
  const shortPart = short ? { text: short, kind: "prefix" } : null;
  if (!counts.length) {
    const rest = checked ? [{ text: NOTHING_NEW, kind: "plain" }] : [];
    return shortPart && !fits(joinParts([prefix, ...rest])) ? [shortPart, ...rest] : [prefix, ...rest];
  }
  if (fits(joinParts([prefix, ...counts]))) return [prefix, ...counts];
  if (shortPart && fits(joinParts([shortPart, ...counts]))) return [shortPart, ...counts];
  if (fits(joinParts(counts))) return counts;
  for (let n = counts.length - 1; n >= 1; n--) {
    const cut = [...counts.slice(0, n), MORE];
    if (fits(joinParts(cut))) return cut;
  }
  return counts.length > 1 ? [counts[0], MORE] : counts;
}

// The line as one string (`awayParts` joined).
export const awayText = (...args) => joinParts(awayParts(...args));

// Its hover and accessibility label: "away 1h 5m · api blocked · web done · show on the
// timeline", each agent by nameOf(key), in the line's order, at most 6, then "and N more";
// "since 10:55 · nothing new · show on the timeline" when nothing it counts changed, without
// "nothing new" when `checked` is false (as `awayText`). `action` ends it: what a click does
// ("back to today" while the timeline shows the stretch, `backTo`).
export function awayTip(changes, handoffs, head, nameOf, checked = true, action = "show on the timeline") {
  const named = AWAY_KINDS.flatMap(([kind, word]) => changes[kind].map((key) => `${nameOf(key)} ${word}`));
  const parts = [head, ...named.slice(0, 6)];
  if (named.length > 6) parts.push(`and ${named.length - 6} more`);
  if (handoffs > 0) parts.push(handoffWords(handoffs));
  if (checked && !named.length && !(handoffs > 0)) parts.push(NOTHING_NEW);
  return [...parts, action].join(" · ");
}
