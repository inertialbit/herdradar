// The mod's thin-line icon set: name -> path from Herdr's home, for svg().
// The files are one-colour masks; the drawing tints them with text_color.

export const ICON_NAMES = Object.freeze([
  "agent-blocked", "agent-done", "agent-working", "agent-idle", "agent-sub", "history", "focus", "spark", "close",
]);

const ICONS = Object.freeze(Object.fromEntries(ICON_NAMES.map((n) => [n, `mods/herdradar/icons/${n}.svg`])));

// Which icon a blip draws for its status, each with its own silhouette: a dot with a halo,
// a ticked circle, a blip with a trail, a beacon.
export const STATUS_ICON = Object.freeze({ blocked: "agent-blocked", done: "agent-done", working: "agent-working", idle: "agent-idle" });
// A sub-agent without a pane of its own: a blip in corner brackets, in its status colour.
export const SUB_ICON = "agent-sub";

// The icon for an agent: the sub-agent's for one without a pane, else its status's
// (idle's for a status the set has no icon for).
export const statusIcon = (item) => (item.sub ? SUB_ICON : STATUS_ICON[item.status] ?? STATUS_ICON.idle);

export const icon = (name) => ICONS[name] ?? null;
