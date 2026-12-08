// Settings validation: turns whatever the host hands us into a complete,
// well-typed props object. Invalid or missing values fall back to defaults.

export const DEFAULTS = Object.freeze({
  view: "both",
  driftMinutes: 30,
  showIdle: false,
  showWorking: true,
  labels: "auto",
  groupBy: "space",
  window: "today",
  historyDays: 30,
  subagents: "blocked",
  click: "card",
  centerOpens: null, // unset: the centre is not a control
  centerOpensSize: [300, 420], // [width, height] of the mod centerOpens opens, to place it
  motion: true,
  folded: false, // true: every space starts folded but the one the person is in (groupBy "space")
  terminals: false, // true: an open space also lists its terminals that are not agents (groupBy "space")
  newSpace: false, // true: the timeline's header has a new-space button, and a right press on a space's row opens Herdr's menu for it
  tab: true, // false: a column copy draws no tab button; its row shows only while it has an away line
  block: null, // a status copy's own layout block id: it keeps that block within its column's room
});

const ENUMS = {
  view: ["both", "radar", "timeline", "status", "card"],
  labels: ["auto", "always", "off"],
  groupBy: ["space", "none"],
  window: ["1h", "today", "24h", "72h", "7d"],
  subagents: ["blocked", "always", "off"],
  click: ["card", "go"],
};
// A mod's name (Herdr's folder name) for `openOverlay`; never this mod itself.
const MOD_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
// A layout node's id, as `layout.resize` takes it.
const NODE_ID = /^[A-Za-z0-9_.:-]{1,64}$/;

const BOOLEANS = ["showIdle", "showWorking", "motion", "folded", "terminals", "newSpace", "tab"];
// The four statuses, most urgent first; every module takes them from here.
export const STATUSES = ["blocked", "done", "working", "idle"];

const isNumberIn = (v, min, max) =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;

export function normalizeProps(raw) {
  const src = raw !== null && typeof raw === "object" ? raw : {};
  const out = { ...DEFAULTS };

  for (const [key, allowed] of Object.entries(ENUMS)) {
    if (allowed.includes(src[key])) out[key] = src[key];
  }
  for (const key of BOOLEANS) {
    if (typeof src[key] === "boolean") out[key] = src[key];
  }
  if (isNumberIn(src.driftMinutes, 1, 240)) out.driftMinutes = src.driftMinutes;
  if (src.historyDays === "forever" || (Number.isInteger(src.historyDays) && isNumberIn(src.historyDays, 0, 365))) {
    out.historyDays = src.historyDays;
  }
  if (typeof src.centerOpens === "string" && MOD_NAME.test(src.centerOpens) && src.centerOpens !== "herdradar") {
    out.centerOpens = src.centerOpens;
  }
  const size = src.centerOpensSize;
  if (Array.isArray(size) && size.length === 2 && size.every((v) => Number.isInteger(v) && v >= 40 && v <= 4000)) {
    out.centerOpensSize = [size[0], size[1]];
  }

  if (typeof src.block === "string" && NODE_ID.test(src.block)) out.block = src.block;

  if (typeof src.large === "boolean") out.large = src.large;
  if (typeof src.agent === "string" && src.agent !== "") out.agent = src.agent;
  // Internal extras used by the card: the column's wait for the agent (`since`) and the
  // status it saw (`was`).
  if (Number.isFinite(src.since)) out.since = src.since;
  if (STATUSES.includes(src.was)) out.was = src.was;
  // A card is always for one agent.
  if (out.view === "card" && !out.agent) out.view = DEFAULTS.view;

  return out;
}

// The public props of a copy (`p` normalized), for a copy opened large: `terminals` and `newSpace`
// only when on, so a copy without them opens its tab with the props it always did; `tab` never
// (a large copy draws no tab button), nor `block` (the layout's, for the column copy).
const ONLY_WHEN_ON = ["terminals", "newSpace"];
const NEVER_PASSED = ["tab", "block"];
export const publicProps = (p) => Object.fromEntries(Object.keys(DEFAULTS)
  .filter((k) => !NEVER_PASSED.includes(k) && (!ONLY_WHEN_ON.includes(k) || p[k] === true)).map((k) => [k, p[k]]));
