// What the View's tests share: the fake modules mapped in, a theme of sentinel colours, a fake
// Herdr agent, and a copy mounted the way Herdr mounts one. Importing this file maps `herdr`,
// `gpui-kit`, `gpui-base` and `fs/promises` to the fakes (registerHooks, Node 22.15 or later).
import { after } from "node:test";
import { registerHooks } from "node:module";
import { host } from "./herdr.js";
import { fakeCx } from "./gpui-kit.js";

const FAKES = {
  herdr: new URL("./herdr.js", import.meta.url).href,
  "gpui-kit": new URL("./gpui-kit.js", import.meta.url).href,
  "gpui-base": new URL("./gpui-base.js", import.meta.url).href,
  "fs/promises": new URL("./fs.js", import.meta.url).href,
};
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(FAKES, specifier)) return { url: FAKES[specifier], shortCircuit: true };
    return next(specifier, context);
  },
});

// The last fixture's temp folder (each fixture removes the one before).
after(() => host.io?.cleanup());

export const THEME_NAMES = [
  "background", "canvas", "chrome", "surface", "popover", "raised", "hover", "selected", "border",
  "input", "foreground", "muted", "dim", "accent", "accent_foreground", "solid", "solid_foreground",
  "selection", "working", "blocked", "done", "idle", "unknown", ...Array.from({ length: 16 }, (_, i) => `ansi${i}`),
];
// Distinctive values no real theme would hold, so any colour not taken from theme() stands out.
export const SENTINELS = Object.fromEntries(THEME_NAMES.map((n, i) => [n, `#5e${String(i).padStart(2, "0")}a1`]));
const SENTINEL_SET = new Set(Object.values(SENTINELS));
// The colours a space's mark is filled with, as Herdr's own spaces list fills them (timeline.js
// `markFill`), and its white letter: the only colours not taken from theme().
const MARK_COLOURS = new Set(["#22a99a", "#e3814f", "#5b8def", "#8b7cf6", "#3fae6a", "#d9649a", "#ffffff"]);
// A theme colour, or one with an opacity: the same six digits and two more; or a space mark's.
export const fromTheme = (c) => typeof c === "string"
  && (SENTINEL_SET.has(c) || MARK_COLOURS.has(c) || (/^#[0-9a-f]{8}$/.test(c) && SENTINEL_SET.has(c.slice(0, 7))));

// One of Herdr's agents (agents()), with a title the mod must never show.
export const agent = (address, space, tab, status, extra = {}) => ({
  address, pane: `p-${address}`, space, space_name: space === "s1" ? "web" : "api", tab: `tab-${address}`,
  tab_index: 1, tab_name: tab, status, app: "claude", program: { name: "Claude Code" },
  title: "SECRET TITLE", pane_name: null, seq: 1, pinned: false, focused: false, ...extra,
});

// Like Herdr: init gets no props argument; the copy reads its props from props().
export async function mount(rawProps = {}) {
  const { default: Radar } = await import("../../mods/herdradar/main.js");
  host.props = rawProps;
  const view = new Radar();
  const cx = fakeCx();
  view.init(undefined, cx);
  await cx.settle();
  return { view, cx, render: () => view.render(cx) };
}

// Waits until the copy has no sample and no build running: their slices run on later turns.
export async function built(copy) {
  for (let turns = 0; copy.view.job || copy.view.busy; turns++) {
    if (turns > 100000) throw new Error("the build never ended");
    await new Promise((resolve) => setImmediate(resolve));
  }
}
