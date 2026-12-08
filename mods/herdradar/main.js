// herdradar's View: the attention radar, the status timeline and the details card, wired to Herdr.
// RECIPE.md "How it behaves" tells what the person sees; this file wires it:
// - a sampler every 5 s (never while Herdr checks the mod) reads the live agents; the one copy
//   holding the writer claim (store.js `claim`) records their changes and prunes old day files
//   once per UTC day; every copy reloads the history and the provider inbox at most every 15 s,
//   and at once when a window reaching further back is chosen; with historyDays 0 a copy keeps
//   its session in memory and touches no file;
// - render only builds elements, from a picture worked out outside render (`prepare`: after a
//   sample that changed something, and after a change of window, zoom, size or fold), so a failing
//   store never breaks it, a pointer move only builds elements, and a busy history cannot make
//   it run past the host's time limit (Herdr abandons a render that runs too long);
// - Herdr also abandons any other stretch of script that runs too long, and the code after it
//   never runs. So everything sized by the history or by a provider's events is worked out in
//   short slices (slices.js) with a return to the host between them (`cx.sleep(0)`): files are
//   parsed in slices, and what the picture takes from the history and the inbox (`facts`) is
//   built by one build at a time (`plan`, `drive`), swapped in whole when it ends. A stretch
//   Herdr cut is noticed by the sampler (`overdue`): the work goes on in smaller slices, then
//   drawn coarsely with a note, and is tried the fuller way again later (`recover`);
// - a column copy answers the mod's command `herdradar.tab`; a large copy (in a tab) lays the
//   radar and the timeline side by side; a card copy (view "card", in a popup) only reads; every
//   copy drawing gives Herdr its agent order (`setAgentOrder`);
// - a column copy drawing the `tab` row watches, each sample, whether Herdr is the window in
//   front and for signs of the person (Herdr's focus moving, the pointer on herdradar), and after
//   an away or a quiet stretch (history.js `awayStep`) says in that row what changed meanwhile;
//   a pointer move only stamps a time, which the next sample reads.
import { View, div, svg } from "gpui-kit";
import { ScrollHandle } from "gpui-base";
import {
  agents, terminals, spaces, theme, checking, appHome, readTextFile, writeTextFile,
  openOverlay, closeOverlay, run, props as hostProps, nextCommand, shared, setShared, setAgentOrder, settings,
  window as appWindow, focused, panes, layout as hostLayout,
} from "herdr";
import * as fs from "fs/promises";
import { normalizeProps, publicProps } from "./props.js";
import { roomFor } from "./fit.js";
import { toItems, toTerminals, visible, urgencyOrder, waitStart, sightings, needsYou } from "./model.js";
import {
  observe, stateOfSteps, statusSinceSteps, recentSteps, utcDate, predecessorsSteps, awayChanges, awayChangesSteps, awayStep, readAway, BEAT_MS,
} from "./history.js";
import { claim, append, load, prune, loadInbox, CLAIM_REFRESH_MS } from "./store.js";
import { applyCovers, coversSteps, mergeSegmentsSteps, attentionProviders } from "./inbox.js";
import { liveTracksSteps, handoffsSteps } from "./tracks.js";
import { SLICE, SMALL_SLICE, CHUNK, advance, away, begin, end, meter, newWatch, paced } from "./slices.js";
import { RINGS, layoutRadar, messageArcs } from "./radar.js";
import { placeBeside, placeLabels, placeRimNames, placeRimNumbers, textPx } from "./labels.js";
import {
  layoutTimeline, layoutTimelineSteps, windowStart, loadReach, readCollapsedGroups, toggleCollapsedGroup, setCollapsedGroup, dragStep,
  respaced, defaultFolds, chooseFold, withTerminals, spaceMarks, assignColors, markFill, SPACE_COLORS_KEY,
} from "./timeline.js";
import {
  rowName, dishNames, collapsedSummary, tipFor, centreTip, storageNote, awayParts, joinParts, SEPARATOR, awayTip, stretchHead, SOMEONE,
  showingHead, backTo, SHOWING, duration, statusLines, centreHover,
} from "./words.js";
import { drawRadar, PULSE_MS, RING_PX } from "./draw-radar.js";
import { drawTimeline, columnsFor, MORE_H } from "./draw-timeline.js";
import { drawStatus, statusSize, dishRadius, RIM_SQUARE_PX, rimSquareFits, STRIP_H } from "./draw-status.js";
import { drawCard, button } from "./card.js";
import { icon } from "./icons.js";

const SAMPLE_MS = 5000;
const HOUR_MS = 3600000;
const RELOAD_MS = 15000;
// Two activations of one element this close together are one (a key can also click).
const REPEAT_MS = 300;
// A click uses the press kept for its agent when that press is at most this old.
const PRESS_MS = 1000;
// The radar's share of the height when stacked above the timeline.
const RADAR_SHARE = 0.6;
// The radar's largest share of the width when beside the timeline (large copies).
const RADAR_SIDE_SHARE = 0.5;
const CARD_SIZE = { width: 280, height: 230 };
const CARD_CHANGES = 3;
const EXPAND_ROW_H = 22;
// Rows the more mark answers for: more than this far below what the list shows.
const MORE_SLACK_PX = 4;
// With `block`: how long the copy's size must stay put before its block is checked against its
// column, how far over its room it may be (a zoom's rounding), and how many resizes that leave it
// as it was it asks before it stops until it has fitted again.
export const FIT_SETTLE_MS = 300;
const FIT_SLACK_PX = 1;
const FIT_TRIES = 3;
// Every shown column copy hears a command; the first to take it marks it here (in
// Herdr's shared values), so a second copy hearing it at the same moment opens no
// second tab. A mark this recent means the tab is already being opened.
const TAB_MARK = "herdradar.tab-opened";
const TAB_MARK_MS = 2000;
// "1" while the timeline is collapsed. Herdr keeps localStorage per mod and props.
const COLLAPSED_KEY = "herdradar.timeline.collapsed";
// The spaces whose rows are folded, as a JSON array of space ids. With the `folded` prop, the
// spaces the person folded by hand (a list kept before the prop was set reads the same way), and
// under OPENED_KEY, in the same shape, those the person opened by hand.
const GROUPS_KEY = "herdradar.timeline.groups";
const OPENED_KEY = "herdradar.timeline.opened";
// After an away: the time of the last sample with Herdr in front and the time of the last sign
// of the person (each as digits, written at most once a minute), and the stretch still shown, as
// JSON {left, back} with `quiet: true` for a quiet one (history.js `readAway`).
const SEEN_KEY = "herdradar.away.seen";
const SIGN_KEY = "herdradar.away.sign";
const AWAY_KEY = "herdradar.away.strip";
const SEEN_WRITE_MS = 60000;
// A copy that does not track (the radar block, a large tab) shares the time of the pointer's last
// move over it in Herdr's shared values, at most once a minute (SEEN_WRITE_MS), so the copy that
// tracks counts it as a sign: localStorage is per mod and props, so the copies share nothing else.
const SIGN_MARK = "herdradar.sign";
// The status at the return is read this long after it: another copy may record that moment
// a sample later than this one saw it.
const RETURN_SLACK_MS = 2 * SAMPLE_MS;
// The away line, a small pill in the tab row: its height, side padding and text size, its dismiss
// control (a 16 px square, the size of the mod's other small controls, with the 10 px close icon),
// and its room: the row less the row's padding, the tab button, the gap, the body's padding, the
// pill's 1 px border and the dismiss control. It has no clock icon: the row sits right above
// the timeline's header, whose own clock would stand directly under it.
const AWAY_H = 18;
const AWAY_PAD_PX = 6;
const AWAY_FONT_PX = 11;
const AWAY_X_PX = 16;
const AWAY_X_ICON_PX = 10;
const AWAY_GAP_PX = 4;
export const AWAY_SPARE_PX = 16 + 30 + 6 + AWAY_PAD_PX + AWAY_GAP_PX + 2 + AWAY_X_PX;
// `textPx` is generous for every caller; at 11 px this line drew about 0.66 of its estimate in
// Herdr (on three different lines), so here alone the estimate is scaled when deciding what
// fits. The small margin above 0.66 is on purpose: if the text is still wider, the last node's
// ellipsis and the pill's clip cut into the last part, which keeps some width.
export const AWAY_FIT_SCALE = 0.7;
// The theme colour each kind of part is drawn in (words.js `awayParts`); separators are muted.
const PART_COLOUR = { prefix: "muted", blocked: "blocked", done: "done", plain: "foreground", more: "muted" };

// The away line's parts as text nodes, separators between them. The last part shrinks and is
// cut; when the line ends with "…" (parts were hidden), the part before it is the one cut, and
// the "…" keeps its width.
function awayNodes(parts, t) {
  const text = (s, colour) => div().text_size(AWAY_FONT_PX).text_color(colour).whitespace_nowrap().child(s);
  const cut = parts.length > 1 && parts.at(-1).kind === "more" ? parts.length - 2 : parts.length - 1;
  return parts.flatMap((p, i) => {
    const node = text(p.text, t[PART_COLOUR[p.kind]]);
    return [
      ...(i ? [text(SEPARATOR, t.muted).flex_none()] : []),
      i === cut ? node.flex_initial().min_w(0).overflow_hidden().text_ellipsis() : node.flex_none(),
    ];
  });
}

// A value kept in Herdr's localStorage, or null; any trouble (no storage, a throw) reads as none.
function stored(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

// Keeps `text` under `key` (null removes it); if storage fails it is not kept, and the next
// start reads none.
function keep(key, text) {
  try {
    if (text === null) localStorage.removeItem(key);
    else localStorage.setItem(key, text);
  } catch {
    // Not kept.
  }
}

// Herdr's spaces in its order, as the timeline lists them: [{id, name}].
// The spaces' colours as Herdr's spaces list keeps them (timeline.js `spaceMarks`), or {}.
function storedColors() {
  try {
    const v = shared(SPACE_COLORS_KEY);
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

function spaceList() {
  try {
    return spaces().map((s) => ({ id: s.id, name: s.name }));
  } catch {
    return [];
  }
}

// Where the person is, read when the timeline is drawn: the space Herdr shows and the agent its
// focus is on, each null when it cannot be told.
function whereNow() {
  let space = null, agent = null;
  try {
    space = spaces().find((s) => s.active === true)?.id ?? focused()?.space ?? null;
  } catch {
    // Not known.
  }
  try {
    agent = agents().find((a) => a.focused === true)?.address ?? null;
  } catch {
    // Not known.
  }
  return { space, agent };
}

// The terminal Herdr's focus is on (focused()), or null: with `terminals`, the row that has the
// accent edge, an agent's or a terminal's (an agent's key is its terminal). Read at render, from
// Herdr's focus, so render reads no panes.
function focusedTerminal() {
  try {
    return focused()?.terminal ?? null;
  } catch {
    return null;
  }
}

// Every space id there is: Herdr's spaces and those the items sit in.
const spaceIdsOf = (items) => [...spaces().map((s) => s.id), ...items.map((it) => it.space)];

// Herdr's file functions for store.js, for one task: waiting for an answer is not work
// (slices.js `away`, under the task's `watch`), and a task that was given up (`live()` false)
// asks for nothing more.
function makeIo(watch, live) {
  const ask = (call) => (live() ? away(watch, call) : Promise.reject(GIVEN_UP));
  return {
    dir: `${appHome()}/mods/herdradar/.history`,
    inboxDir: `${appHome()}/mods/herdradar/.inbox`,
    readTextFile: (p) => ask(() => readTextFile(p)),
    writeTextFile: (p, text, expected) => ask(() => writeTextFile(p, text, expected)),
    readdir: (p) => ask(() => fs.readdir(p)),
    unlink: (p) => ask(() => fs.unlink(p)),
    mkdir: (p, options) => ask(() => fs.mkdir(p, options)),
  };
}

// After a step down (`level`), the work is tried one level up again once this long has passed
// without another, and this many builds have ended at the level (the last level builds
// nothing: the time alone).
const RECOVER_MS = 600000;
const RECOVER_BUILDS = 3;

// What a sample or a card refresh that was given up (`overdue`) is ended with, should it ever
// go on: nothing it had under way is taken.
const GIVEN_UP = new Error("given up");

// Nothing from a provider.
const NO_TRACKS = { lanes: new Map(), clashList: [], handoffList: [], msgList: [], areas: [] };
const NO_SINCE = new Map();

// True when `key` was activated under `kind` less than REPEAT_MS ago; otherwise it is stamped.
function repeated(last, kind, key, now) {
  const was = last[kind];
  if (was && was.key === key && now - was.at < REPEAT_MS) return true;
  last[kind] = { key, at: now };
  return false;
}

// One focus handle per key in `keys`, kept while the key is; the others released.
function syncHandles(cx, handles, keys) {
  const live = new Set(keys);
  for (const key of live) if (!handles.has(key)) handles.set(key, cx.focus_handle());
  for (const [key, handle] of handles) {
    if (live.has(key)) continue;
    handle.release();
    handles.delete(key);
  }
}

// Herdr's zoom: event positions and sizes are window px, this many times the px the layout is
// written in.
function zoomFactor() {
  try {
    return Number(settings()?.zoom) || 1;
  } catch {
    return 1;
  }
}

// Whether Herdr is the window in front: true or false, or null when it cannot be told
// (no window, as while checking, or no boolean `active`).
function inFront() {
  try {
    const active = appWindow()?.active;
    return typeof active === "boolean" ? active : null;
  } catch {
    return null;
  }
}

// Where Herdr's focus is (space, tab, pane, terminal) as one string, or null when it cannot be
// told. Read in the sampler only.
function focusNow() {
  try {
    const f = focused();
    return f && typeof f === "object" ? JSON.stringify([f.space ?? null, f.tab ?? null, f.pane ?? null, f.terminal ?? null]) : null;
  } catch {
    return null;
  }
}

// The time another copy shared as its pointer's last move (SIGN_MARK), or null.
function sharedSign() {
  try {
    const v = shared(SIGN_MARK);
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

// A time kept as digits, or NaN.
const keptTime = (text) => (typeof text === "string" && /^[1-9]\d*$/.test(text) ? Number(text) : NaN);

// Closes this card's popup; a copy without an overlay id calls nothing.
function closeSelf() {
  const id = hostProps()?.overlay;
  if (typeof id === "string" && id) closeOverlay(id);
}

// Whether observe's state (history.js) holds any agent.
const knowsAgents = (state) => !!state && Object.keys(state.known).length > 0;
// How long after a copy starts an empty agent list may still be Herdr not having listed its
// agents yet; past it, an empty list is real.
const LIST_GRACE_MS = 30000;

// The live items now (model.js `toItems`).
const liveItems = () => toItems(agents(), terminals());

// Each agent's pane now: address to pane id, where Herdr gives one.
function agentPanes() {
  try {
    return new Map(agents().filter((a) => typeof a.pane === "string" && a.pane).map((a) => [a.address, a.pane]));
  } catch {
    return new Map();
  }
}

// Every terminal pane now, in Herdr's order (model.js `toTerminals`); none when it cannot be told.
// Read with the agents, by the sampler, never in render.
function liveTerminals() {
  try {
    return toTerminals(panes(), spaces());
  } catch {
    return [];
  }
}

// Herdr's own menu for a space (rename, its worktrees, close), at the pointer, as Herdr's spaces
// list opens it on a right press.
function spaceMenu(space) {
  openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: space } } });
}

export default class Herdradar extends View {
  // Herdr passes no props to init: a copy's props come from props() (an overlay copy's
  // include its `overlay` id).
  init(_props, cx) {
    this.props = normalizeProps(hostProps());
    this.window = this.props.window;
    this.size = null;
    // `fitBlock`: the latest size change's turn, the resizes that left the block as it was, the
    // block's height when the last was asked, and whether Herdr closed this copy.
    this.fitTurn = 0;
    this.fitTries = 0;
    this.fitAsked = null;
    // The window's height in layout px at the last sample beat (`fitWindow`).
    this.fitWindowWas = null;
    this.closed = false;
    this.origin = null;
    // With centerOpens: the radar's box in window px from the last press on the centre
    // ({x, y, width, height}, `centrePressed`).
    this.dish = null;
    // The last activation per kind of control (`repeated`).
    this.last = {};
    // The last press on a blip or a row: {key, position, button, at}.
    this.press = null;
    // History in memory: `lines` from the last load, `fresh` written since then,
    // `session` kept here alone when historyDays is 0.
    this.lines = [];
    this.fresh = [];
    this.session = [];
    // Counts that move when the history in memory, or what the inbox gave, really changed: what is
    // worked out from them is kept until they move (`facts`, `memo`).
    this.linesRev = 0;
    this.tracksRev = 0;
    this.inboxSig = null;
    // When the first of the providers' lines dated ahead falls, or null: the first reload at or
    // after it takes the line in (no reload comes sooner for it).
    this.inboxNext = null;
    // What the files gave at the last load, by file, so that a file read again unchanged is not
    // parsed again (store.js `load`, `loadInbox`).
    this.historyKept = {};
    this.inboxKept = {};
    this.memos = new Map();
    // What the last finished builds worked out from the history and the inbox, by name: each
    // {key, value}, the key its inputs. `built` counts the builds finished. `job` is the build
    // running, or null: only one runs at a time. `driver` names the task driving it.
    this.facts = {};
    this.built = 0;
    this.job = null;
    this.driver = 0;
    this.driving = false;
    // How the history is worked on: 0 in full slices; 1 in small ones, after a sample or a build
    // was abandoned; 2 in the smallest, and the timeline coarse, after that was abandoned too;
    // 3 nothing more is read or worked out from the history. `levelAt` is when it last changed
    // and `levelBuilds` the builds ended since: it goes back up one level at a time (`recover`).
    this.level = 0;
    this.levelAt = 0;
    this.levelBuilds = 0;
    // Whether a stretch of the sample, or of a build, is under way (slices.js `newWatch`).
    this.sampleWatch = newWatch();
    this.jobWatch = newWatch();
    // The centre's pulse: when it ends (a time; 0 for none) and the agents whose interrupts were
    // live at the last sample, so only a new one starts it.
    this.pulseUntil = 0;
    this.interrupts = new Set();
    // The sample running is this one: a sample found abandoned is given up by moving it on.
    this.runs = 0;
    this.state = null;
    this.holding = false;
    // True once this copy, as the writer, has rebuilt its state from the files.
    this.recording = false;
    this.claimedAt = 0;
    this.loadedAt = 0;
    // How far back the last reload reached (timeline.js `loadReach`), to tell whether a window fits.
    this.loadedFrom = Infinity;
    // True once a history load has worked: until then the away line claims no `nothing new`.
    this.historyRead = false;
    // Herdr may list no agents for a moment after a start. `listed`: Herdr has listed at least one
    // agent since this copy started. `listKnown`: a sample has seen a list it can trust (agents, or
    // none while nothing knew of any); until then the away line shows its prefix alone.
    this.listed = false;
    this.startedAt = Date.now();
    this.listKnown = false;
    this.prunedDay = null;
    this.busy = false;
    // One focus handle per agent, so Enter reaches its blip and row, and per space one for its
    // slice name and one for its timeline header. Handles are made here and in the sampler,
    // never in render.
    this.focus = new Map();
    this.spaceFocus = new Map();
    this.groupFocus = new Map();
    // What the View saw live (model.js `sightings`).
    this.seen = new Map();
    // Providers of attention from the last inbox load (inbox.js `attentionProviders`).
    this.providers = [];
    // What each of them holds for each agent, worked out at the last inbox load (inbox.js
    // `coversSteps`).
    this.covers = [];
    // Every provider from the last inbox load, with all its events, for activity and comms.
    this.trackProviders = [];
    // The time of the pointer's last move or wheel over this copy, stamped by the root's handlers
    // and taken by the next sample; null when there was none since. A move is stamped only when
    // its window position differs from the last one stamped (`signPos`): one reported at the same
    // place, as on a redraw under a resting pointer, is no sign.
    this.signAt = null;
    this.signPos = null;
    this.health = {
      saving: true, loading: true, bad: 0, coarse: null,
      inboxLoading: true, skipped: { providers: 0, files: 0, lines: 0 },
    };
    if (this.props.view === "card") {
      this.initCard(cx);
      return;
    }
    this.large = this.props.large === true;
    if (!this.large) this.expandFocus = cx.focus_handle();
    // The centre is a control with centerOpens, or while someone needs you.
    this.centreFocus = cx.focus_handle();
    // What this copy last gave setAgentOrder, so an unchanged order is not sent again.
    this.sentOrder = null;
    this.collapsed = stored(COLLAPSED_KEY) === "1";
    this.toggleFocus = cx.focus_handle();
    // The header's new-space button, with the `newSpace` prop.
    if (this.props.newSpace) this.newSpaceFocus = cx.focus_handle();
    // The pointer's column on the timeline's track, or null; a drag across it ({start, end,
    // moved, row} in columns), or null; the stretch it picked ({from, to}), or null for the
    // window. In memory only.
    this.pointer = null;
    this.drag = null;
    this.zoom = null;
    this.zoomFocus = cx.focus_handle();
    // The timeline rows' scroll position, so a row the keys move to is scrolled into view.
    this.rowsScroll = ScrollHandle.new();
    // Whether rows go on below the list's bottom edge (`checkMore`), as last read.
    this.more = false;
    // What render draws from (`picture`), and the count each sample bumps to have it worked out again.
    this.pic = null;
    this.version = 0;
    // With the `terminals` prop (groupBy "space", a copy with a timeline): every terminal pane as
    // the last sample read it (`liveTerminals`); the timeline lists those that are not agents.
    this.showTerminals = this.props.terminals === true && this.props.groupBy === "space" && !["radar", "status"].includes(this.props.view);
    this.terms = this.showTerminals ? liveTerminals() : [];
    // With it, each agent's pane as the same sample read it (address to pane id), so an agent and
    // its pane are matched by the pane too.
    this.agentPanes = this.showTerminals ? agentPanes() : new Map();
    const items = liveItems();
    // The folded spaces (timeline.js `readCollapsedGroups`: anything unreadable is none).
    this.groups = new Set(readCollapsedGroups(stored(GROUPS_KEY)));
    // With the `folded` prop (groupBy "space" only) every space starts folded but the one the
    // person is in (`here`, the one last followed), those passed through while the pointer was
    // over this copy (`passed`, in memory: they fold when it leaves) and those opened by hand
    // (`opens`, kept). `over`: whether the pointer is over this copy.
    this.foldsByDefault = this.props.folded === true && this.props.groupBy === "space";
    this.opens = new Set(this.foldsByDefault ? readCollapsedGroups(stored(OPENED_KEY)) : []);
    this.passed = new Set();
    this.here = whereNow().space;
    this.over = false;
    this.syncFocus(cx, items);
    // Only a column copy drawing the tab row watches for an away; what it keeps is read here. A
    // time in front kept alone (or with a sign that cannot be read) stands for the last sign too.
    this.awayOn = !this.large && !["radar", "status"].includes(this.props.view);
    if (this.awayOn) {
      this.awayFocus = cx.focus_handle();
      this.awayDismissFocus = cx.focus_handle();
      const now = Date.now();
      this.awayKept = stored(AWAY_KEY);
      this.awayStrip = readAway(this.awayKept, now);
      const seen = keptTime(stored(SEEN_KEY)), sign = keptTime(stored(SIGN_KEY));
      this.seenAt = Number.isFinite(seen) && seen <= now ? seen : null;
      this.lastSign = Number.isFinite(sign) && sign <= now ? sign : this.seenAt;
      this.seenSaved = this.seenAt ?? -Infinity;
      // What the sign key holds, so a sign that only stands in for it (`seen`) is written too.
      this.signSaved = Number.isFinite(sign) && sign <= now ? sign : null;
      // Herdr's focus and the shared time at the last sample (undefined before the first).
      this.focusWas = undefined;
      this.markWas = undefined;
    } else this.awayStrip = null;
    this.prepare(cx);
    if (checking()) return;
    if (!this.large) {
      cx.spawn(async (cx) => {
        for (;;) {
          const name = await nextCommand();
          // One command that fails must not stop the copy hearing the next.
          try {
            this.command(name);
          } catch {
            // Nothing opened; the next command is heard as usual.
          }
        }
      });
    }
    this.id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    this.sampling = true;
    cx.timer.every(SAMPLE_MS, (cx) => {
      this.overdue();
      this.fitWindow(cx);
      cx.spawn((cx) => this.sample(cx));
    });
    cx.spawn((cx) => this.sample(cx));
  }

  // The units of work one slice may count.
  slice() {
    return [SLICE, SMALL_SLICE, CHUNK][Math.min(2, this.level)];
  }

  // What one task (a sample, a card refresh) works with: `pace(steps)` runs a generator that
  // pauses as it goes (slices.js) to its end, returning to the host whenever a slice is spent
  // (`cx.sleep(0)` resolves on the host's executor, so the script stops and Herdr runs before
  // the next slice); `io` is Herdr's files for it; `live()` says whether the task still
  // stands. One given up (`overdue`) that goes on all the same ends at its next look (GIVEN_UP).
  pacer(cx, watch, live) {
    const rest = async () => {
      await away(watch, () => cx.sleep(0));
      if (!live()) throw GIVEN_UP;
    };
    const pace = (steps) => {
      if (!live()) throw GIVEN_UP;
      return paced(steps, this.slice(), rest);
    };
    return Object.assign(pace, { rest, live, io: makeIo(watch, live) });
  }

  // Once per sample interval, before the sample. A timer begins a stretch of its own, and script
  // runs one stretch at a time: a watch still open here was left by a stretch Herdr abandoned,
  // and nothing after the point it was cut at will ever run. Waiting for a file or for the
  // host, however long, leaves no watch open. The sample or the build is given up, and the work
  // goes on one level down (`level`): first in smaller slices, then in the smallest with a
  // coarse timeline and a note, then not at all. So the same work is never simply started again.
  overdue() {
    const sample = this.sampleWatch.open, build = this.jobWatch.open;
    meter.spent = 0;
    if (!sample && !build) return;
    this.setLevel(Math.min(3, this.level + 1), Date.now());
    if (sample) {
      this.runs++;
      this.busy = false;
      this.sampleWatch = newWatch();
    }
    // The build is asked for again by the next sample, at the new level, with a driver and a
    // watch of its own.
    this.job = null;
    this.driver++;
    this.driving = false;
    this.jobWatch = newWatch();
  }

  setLevel(level, now) {
    // Back from the last level, the history is read again at once. A timeline built before the
    // last level is not kept past it: what is drawn on the way back is built on the way back.
    if (this.level === 3 && level < 3) this.loadedAt = 0;
    if (this.level === 3 || level === 3) delete this.facts.timeline;
    this.level = level;
    this.levelAt = now;
    this.levelBuilds = 0;
    this.health.coarse = level >= 3 ? "off" : level === 2 ? "coarse" : null;
  }

  // A step down is not for good: once RECOVER_MS have passed at a level without another, and
  // RECOVER_BUILDS builds have ended there, the work is tried one level up. So a history too
  // large is tried again at most once per RECOVER_MS, and one that was cut for another reason
  // comes back to full slices.
  recover(now) {
    if (this.level === 0 || now - this.levelAt < RECOVER_MS) return;
    if (this.level < 3 && this.levelBuilds < RECOVER_BUILDS) return;
    this.setLevel(this.level - 1, now);
  }

  // The mod's own command, heard by column copies only.
  command(name) {
    if (name !== "tab") return;
    const now = Date.now();
    let mark;
    try {
      mark = shared(TAB_MARK);
    } catch {
      mark = undefined;
    }
    if (typeof mark === "number" && now - mark >= 0 && now - mark < TAB_MARK_MS) return;
    setShared(TAB_MARK, now);
    this.openTab();
  }

  initCard(cx) {
    this.cardFocus = { go: cx.focus_handle(), close: cx.focus_handle() };
    this.closing = false;
    this.seen = sightings(this.seen, liveItems(), Date.now());
    if (checking()) return;
    this.sampling = true;
    cx.timer.every(SAMPLE_MS, (cx) => {
      this.overdue();
      cx.spawn((cx) => this.refreshCard(cx));
    });
    cx.spawn((cx) => this.refreshCard(cx));
  }

  // Read-only: the live status now, the files every RELOAD_MS.
  async refreshCard(cx) {
    if (this.busy) return;
    this.busy = true;
    const run = this.runs, watch = this.sampleWatch;
    const live = () => this.runs === run;
    begin(watch);
    try {
      const now = Date.now();
      const pace = this.pacer(cx, watch, live);
      this.recover(now);
      this.seen = sightings(this.seen, liveItems(), now);
      if (now - this.loadedAt >= RELOAD_MS) await this.reload(now, pace);
      // Worked out here, in slices, not in render: the wait and the last changes, kept until the
      // lines move.
      const key = JSON.stringify([this.linesRev, this.props.agent]);
      if (this.level < 3 && this.cardKey !== key) {
        const lines = this.history();
        const facts = { since: await pace(statusSinceSteps(lines)), changes: await pace(recentSteps(lines, this.props.agent, CARD_CHANGES)) };
        this.cardKey = key;
        this.cardDone = facts;
      }
      this.busy = false;
      cx.notify();
    } catch (e) {
      if (!live()) return;
      this.busy = false;
      throw e;
    } finally {
      end(watch, true);
    }
  }

  // The card's agent's wait start (from the history) and its last changes, as last worked out.
  cardFacts() {
    return this.cardDone ?? { since: NO_SINCE, changes: [] };
  }

  // Closes this card's popup once (a key can also click).
  closeCard() {
    if (this.closing) return;
    this.closing = true;
    closeSelf();
  }

  card(t) {
    const key = this.props.agent;
    const now = Date.now();
    const item = this.drawn(liveItems(), now).find((it) => it.key === key) ?? null;
    const facts = this.cardFacts();
    // Without an answer of its own, the wait the column showed, while the status holds.
    const told = item && this.props.was === item.status ? this.props.since ?? null : null;
    return drawCard({
      item, t, now, focus: this.cardFocus,
      since: item ? waitStart(item, now, facts.since, this.seen) ?? told : null,
      changes: item ? facts.changes : [],
      onGo: () => {
        if (this.closing) return;
        run("agent.focus", { terminal: key });
        this.closeCard();
      },
      onClose: () => this.closeCard(),
    });
  }

  // A space Herdr lists with no colour yet gets one by the rule Herdr's spaces list uses
  // (timeline.js `assignColors`), kept in the shared value that list reads, so a space has one
  // colour wherever it is marked; written only when something changed, never while checking or
  // from render (every mod re-renders on a write).
  keepColors() {
    if (checking()) return;
    let list;
    try {
      list = spaces().map((s) => ({ id: s.id, name: s.name }));
    } catch {
      return;
    }
    const next = assignColors(list, storedColors());
    if (!next) return;
    // A failed write leaves the colours as they were and stops nothing: the sample goes on.
    try {
      setShared(SPACE_COLORS_KEY, next);
    } catch {
      // Tried again at the next sample.
    }
  }

  async sample(cx) {
    if (this.busy) return;
    this.keepColors();
    this.busy = true;
    const run = this.runs, watch = this.sampleWatch;
    // False once this sample was given up (`overdue`): it then takes and changes nothing more.
    const live = () => this.runs === run;
    begin(watch);
    try {
      await this.sampleOnce(cx, this.pacer(cx, watch, live));
    } catch (e) {
      if (!live()) return;
      this.busy = false;
      throw e;
    } finally {
      end(watch, true);
    }
  }

  async sampleOnce(cx, pace) {
    const live = pace.live;
    {
      const now = Date.now();
      this.recover(now);
      const items = liveItems();
      this.raw = items;
      if (this.showTerminals) {
        this.terms = liveTerminals();
        this.agentPanes = agentPanes();
      }
      if (items.length) this.listed = true;
      // An empty list shortly after the start, before Herdr has listed any agent, while agents
      // are known, is not yet known (not everyone gone): no change is recorded and the away line
      // counts nothing. Past the grace an empty list is real.
      if (now - this.startedAt >= LIST_GRACE_MS) this.listed = true;
      const empty = !this.listed && !items.length;
      // While waiting, the known agents stand in for the list, so only beats are written.
      const waiting = (state) => empty && knowsAgents(state);
      const held = (state) => (waiting(state) ? Object.values(state.known) : items);
      this.syncFocus(cx, items);
      this.seen = sightings(this.seen, items, now);
      const days = this.props.historyDays;
      if (days === 0) {
        this.remember(held(this.state), now);
      }
      else {
        const writer = await this.holdClaim(now, pace);
        // Once per UTC day, counted only when it worked.
        if (writer && days !== "forever" && this.prunedDay !== utcDate(now)
          && (await prune(pace.io, utcDate(now), days).then(() => true, () => false)) && live()) {
          this.prunedDay = utcDate(now);
        }
        if (!live()) throw GIVEN_UP;
        // On becoming the writer, go on from what the files recorded (history.js
        // `stateOf`), so it writes only the real differences against them; files that
        // cannot be read, or are no longer read (`level`), give a start (a gap) instead.
        if (writer && !this.recording) {
          const state = this.level < 3 && (await this.reloadHistory(now, pace)) ? await pace(stateOfSteps(this.lines)) : null;
          this.state = state;
          this.recording = true;
        }
        if (!writer) {
          this.recording = false;
          this.state = null;
        } else if (this.recording && !(waiting(this.state) && now - this.state.lastTs > 2 * BEAT_MS - LIST_GRACE_MS)) {
          // A state too old to go on from would write a start with the known agents as live:
          // the start waits for the list. So does a beat from a state that may be too old by the
          // time the list comes: it would hide the time nothing was recorded.
          await this.record(held(this.state), now, pace);
        }
      }
      if (now - this.loadedAt >= RELOAD_MS) await this.reload(now, pace);
      const unknown = empty && (this.state ? knowsAgents(this.state) : await this.knownInHistory(pace));
      if (!unknown) this.listKnown = true;
      // A zoom the window has slid past (now moved on) gives way to the window.
      if (this.zoom && this.zoom.to <= windowStart(this.window, now)) this.zoom = null;
      // The away watch goes on while the list is not yet known (its times keep moving); only the
      // line's counts wait for it (`listKnown`).
      if (this.awayOn) this.watchAway(now);
      else this.shareSign(now);
      // What follows starts its own slice.
      if (meter.spent) await pace.rest();
    }
    this.busy = false;
    // Another mod on screen may have set Herdr's agent order since: the render this asks for
    // sends ours again. The picture is worked out again only when something it shows changed
    // (`changed`), then before the render.
    this.sentOrder = null;
    this.changed(Date.now());
    this.watchInterrupts(cx, Date.now());
    if (this.foldsByDefault && this.follow()) this.refocus();
    this.prepare(cx);
    cx.notify();
  }

  // Starts the centre's pulse for `PULSE_MS` (not with `motion` off). The kit loops an animation
  // forever, so it is drawn only until `pulseUntil`, and one sleep, through `away` like the other
  // tasks' waits, brings the render that ends it.
  startPulse(cx, now) {
    if (!this.props.motion || this.props.view === "timeline" || this.props.view === "card") return;
    this.pulseUntil = now + PULSE_MS;
    cx.spawn(async (cx) => {
      const watch = newWatch();
      begin(watch);
      try {
        await away(watch, () => cx.sleep(PULSE_MS));
        cx.notify();
      } catch {
        // The script was reloaded or the view closed while it slept: nothing is left to redraw.
      } finally {
        end(watch, true);
      }
    });
  }

  // An interrupt on an agent the last sample did not have one on starts the pulse; one that goes on
  // does not start it again.
  watchInterrupts(cx, now) {
    const live = new Set(visible(this.drawn(this.raw ?? liveItems(), now), this.props, "radar")
      .filter((it) => it.interrupt === true).map((it) => it.key));
    if ([...live].some((k) => !this.interrupts.has(k))) this.startPulse(cx, now);
    this.interrupts = live;
  }

  // Moves `version` when something the picture shows changed since the last sample: the history
  // in memory, the inbox, the live agents and spaces, what the away line and the zoom hold, and
  // the clock: each new minute (hovers' waits and blips' drift move then), each wait this copy
  // writes as text in whole minutes (`writtenWaits`: it moves at its start plus k minutes, so every
  // copy writing it moves in the same sample), and each sample while a message line is on the
  // radar (it goes after 30 s). The timeline's now edge moves with its own step
  // (`timelineStep`, `timelinePart`).
  changed(now) {
    const sig = JSON.stringify([
      this.linesRev, this.tracksRev, this.listKnown, this.historyRead, this.raw, spaces(), this.awayStrip, this.zoom,
      Math.floor(now / 60000), this.writtenWaits(now), this.msgList.length ? Math.floor(now / SAMPLE_MS) : 0, this.timelineStepNow(now),
      ...(this.showTerminals ? [this.terms, [...this.agentPanes]] : []),
    ]);
    if (sig === this.sig) return;
    this.sig = sig;
    this.version++;
  }

  // The waits this copy writes as text, each at `now` in whole minutes: the status header's Next
  // agent, or a timeline's blocked and done rows; none for a radar alone (its centre writes a
  // count). Hovers are not among them: they move with the clock's minute.
  writtenWaits(now) {
    const g = this.geometry(this.size?.width ?? 360, this.size?.height ?? 720);
    if (!g.status && (g.timelineW === null || this.collapsed)) return [];
    const since = this.sinceOf();
    const listed = visible(this.drawn(this.raw ?? liveItems(), now), this.props, "timeline");
    const waits = new Map(listed.map((it) => [it.key, waitStart(it, now, since, this.seen)]));
    let shown = listed.filter((it) => needsYou(it.status));
    if (g.status) {
      const first = listed.find((it) => it.key === urgencyOrder(listed, waits, now)[0]);
      shown = first && needsYou(first.status) ? [first] : [];
    }
    return shown.map((it) => {
      const s = waits.get(it.key);
      return s == null ? null : Math.floor(Math.max(0, now - s) / 60000);
    });
  }

  // One sample's look at whether Herdr is in front and for signs of the person (history.js
  // `awayStep`): keeps the time last in front and the last sign (written at most once a minute,
  // and at once when a stretch ends or the clock went back) and the stretch shown, held while the
  // timeline shows it.
  watchAway(now) {
    // A line whose stretch the timeline shows is held past its 15 minutes.
    const step = awayStep({ seen: this.seenAt, sign: this.lastSign }, this.awayStrip, inFront(), this.signs(now), now, this.showingAway());
    this.seenAt = step.state.seen;
    this.lastSign = step.state.sign;
    this.awayStrip = step.strip;
    const text = step.strip ? JSON.stringify(step.strip) : null;
    if (text !== this.awayKept) {
      keep(AWAY_KEY, text);
      this.awayKept = text;
    }
    // A clock that went back is written at once, or the time kept would stay in the future.
    const seen = step.state.seen;
    if (seen !== null && (step.found || seen < this.seenSaved || seen - this.seenSaved >= SEEN_WRITE_MS)) {
      keep(SEEN_KEY, String(seen));
      this.seenSaved = seen;
      if (step.state.sign !== this.signSaved) {
        keep(SIGN_KEY, String(step.state.sign));
        this.signSaved = step.state.sign;
      }
    }
  }

  // The newest sign of the person since the last sample, or null: the pointer's last move or
  // wheel over this copy, Herdr's focus moving to another space, tab or pane (now), and a new time
  // shared by another copy. Each is taken once; the first sample only notes the focus and the
  // shared time. Focus that cannot be read is no move.
  signs(now) {
    let at = this.signAt;
    this.signAt = null;
    const newer = (t) => (at === null || t > at ? t : at);
    const focus = focusNow();
    if (focus !== null) {
      if (this.focusWas !== undefined && focus !== this.focusWas) at = newer(now);
      this.focusWas = focus;
    }
    const mark = sharedSign();
    if (this.markWas !== undefined && mark !== null && mark !== this.markWas) at = newer(mark);
    this.markWas = mark;
    return at;
  }

  // A copy that does not track shares the pointer's last move over it (SIGN_MARK), at most once a
  // minute: a move made sooner waits, and the first sample a minute after the last share shares
  // the newest move then (a clock that went back shares at once).
  shareSign(now) {
    const at = this.signAt;
    if (at === null || (this.sharedAt !== undefined && now - this.sharedAt < SEEN_WRITE_MS && now >= this.sharedAt)) return;
    this.signAt = null;
    this.sharedAt = now;
    try {
      setShared(SIGN_MARK, at);
    } catch {
      // Not shared: the copy that tracks goes on without this sign.
    }
  }

  // Whether the timeline shows the away line's stretch: its range is exactly that stretch and the
  // timeline is expanded (collapsed, nothing of the zoom is seen, so the line rests).
  showingAway() {
    const s = this.awayStrip, z = this.zoom;
    return !!s && !!z && !this.collapsed && z.from === s.left && z.to === s.back;
  }

  // The away line's body: a click or Enter shows the stretch on the timeline (the zoom a drag
  // would pick; a window that no longer reaches its end gives way to 24 h) and expands a collapsed
  // timeline; while it is shown, goes back to the window, as the header's way back does. The line
  // stays either way (a key can also click).
  showAway(cx) {
    const now = Date.now();
    const s = this.awayStrip;
    if (!s || repeated(this.last, "away", "away", now)) return;
    // Someone waiting on you (blocked or done): the centre pulses once more.
    if (this.pic?.urgent) this.startPulse(cx, now);
    if (this.showingAway()) {
      this.zoomOut(cx);
      return;
    }
    if (s.back <= windowStart(this.window, now)) this.setWindow("24h", cx);
    this.zoom = { from: s.left, to: s.back };
    if (this.collapsed) {
      this.collapsed = false;
      this.pointer = null;
      this.drag = null;
      keep(COLLAPSED_KEY, null);
    }
    this.prepare(cx);
    cx.notify();
  }

  // The away line's dismiss control: removes the line and what is kept of it, and leaves the
  // timeline as it is (a key can also click). The keyboard, if it was on the line, moves to the
  // tab button beside it, so it is not left on an element that is gone.
  dismissAway(cx) {
    if (!this.awayStrip || repeated(this.last, "away", "dismiss", Date.now())) return;
    const held = (h) => {
      try {
        return h?.is_focused() === true;
      } catch {
        return false;
      }
    };
    // To the tab button, or with `tab` off (no button) to the timeline's toggle, drawn whenever
    // the row is.
    if (held(this.awayDismissFocus) || held(this.awayFocus)) (this.props.tab ? this.expandFocus : this.toggleFocus).focus();
    this.awayStrip = null;
    this.awayKept = null;
    keep(AWAY_KEY, null);
    this.prepare(cx);
    cx.notify();
  }

  // A terminal's row has a handle under its key too: one that becomes an agent keeps it.
  syncFocus(cx, items) {
    syncHandles(cx, this.focus, [...items.map((it) => it.key), ...(this.terms ?? []).map((tm) => tm.key)]);
    const ids = spaceIdsOf(items);
    syncHandles(cx, this.spaceFocus, ids);
    syncHandles(cx, this.groupFocus, ids);
  }

  // The live items as drawn: a provider's state, where one holds, over Herdr's.
  drawn(items, now) {
    return applyCovers(items, this.covers, now);
  }

  // True while this copy is the writer; the claim is refreshed every CLAIM_REFRESH_MS.
  async holdClaim(now, pace) {
    if (this.holding && now - this.claimedAt < CLAIM_REFRESH_MS) return true;
    const holding = await claim(pace.io, this.id, now);
    if (!pace.live()) throw GIVEN_UP;
    this.holding = holding;
    if (this.holding) this.claimedAt = now;
    return this.holding;
  }

  // Writes this sample's changes; on failure the state stays, so the next sample retries them.
  async record(items, now, pace) {
    const { state, lines } = observe(this.state, items, now);
    if (lines.length === 0) {
      this.state = state;
      return;
    }
    const saved = await append(pace.io, lines).then(() => true, () => false);
    if (!pace.live()) throw GIVEN_UP;
    if (!saved) {
      this.health.saving = false;
      return;
    }
    this.health.saving = true;
    this.state = state;
    // While the history is not read (`level` 3) nothing is kept of it either: the lines are in
    // the files, and are read from there once it is read again.
    if (this.level < 3) this.fresh.push(...lines);
    this.linesRev++;
  }

  // historyDays 0: this session's lines, in memory only.
  remember(items, now) {
    const { state, lines } = observe(this.state, items, now);
    this.state = state;
    this.session.push(...lines);
    if (lines.length) this.linesRev++;
    // Kept for the widest window, so a switch to it shows what this session recorded.
    const from = loadReach("7d", now);
    if (this.session.length && this.session[0].ts < from) {
      this.session = this.session.filter((l) => l.ts >= from);
      this.linesRev++;
    }
  }

  // The history (not with historyDays 0: it lives in memory) and the provider inbox.
  // Only a load that worked moves `loadedFrom` to its reach: a failed one covers no new window.
  // `pace` runs the parsing in slices (`pacer`). Once nothing more is worked out from the
  // history (`level` 3), it is not read either.
  async reload(now, pace) {
    this.loadedAt = now;
    const reach = loadReach(this.window, now);
    const history = this.props.historyDays === 0 || this.level >= 3 || (await this.reloadHistory(now, pace));
    const inbox = await this.reloadInbox(now, pace);
    if (history && inbox) this.loadedFrom = reach;
  }

  async reloadHistory(now, pace) {
    const got = await load(pace.io, loadReach(this.window, now), now, pace, this.historyKept).catch(() => undefined);
    if (!pace.live()) throw GIVEN_UP;
    if (!got) {
      this.health.loading = false;
      return false;
    }
    this.health.loading = true;
    this.historyRead = true;
    this.health.bad = got.bad;
    // Every file as the last load found it (store.js `load`): the lines held are these.
    if (got.lines === this.lines && !this.fresh.length) return true;
    // The same lines as held (the files only grow at their end and lose whole days at their
    // start): nothing worked out from them is worked out again.
    const held = this.history(), lines = got.lines;
    const same = lines.length === held.length
      && (!lines.length || (JSON.stringify(lines[0]) === JSON.stringify(held[0]) && JSON.stringify(lines.at(-1)) === JSON.stringify(held.at(-1))));
    this.lines = lines;
    this.fresh = [];
    if (!same) this.linesRev++;
    return true;
  }

  // On failure the last providers stay; their spans end by themselves when they go silent.
  // What the timeline and the radar take from the providers (`tracks`) is worked out by the next
  // build, never here.
  // Whether the inbox changed is read from the load's signature (store.js `loadInbox`), never
  // by going through the events. What each provider of attention holds for each agent now
  // (`covers`) is worked out here, in slices, so that drawing the items only looks it up.
  async reloadInbox(now, pace) {
    const from = loadReach(this.window, now);
    const got = await loadInbox(pace.io, from, now, pace, this.inboxKept).catch(() => undefined);
    if (!pace.live()) throw GIVEN_UP;
    this.health.inboxLoading = !!got;
    if (!got) return false;
    this.health.skipped = got.skipped;
    // The same inbox as the last load found, and the time has not reached a line dated ahead
    // (the load then gives the same `next`; what the providers hold cannot have changed with
    // the time, and one gone silent is told when it is read, inbox.js `applyCovers`): nothing
    // is worked out again.
    if (got.sig === this.inboxSig && got.next === this.inboxNext) return true;
    const providers = attentionProviders(got.providers);
    const covers = await pace(coversSteps(providers, now));
    this.providers = providers;
    this.covers = covers;
    this.trackProviders = got.providers;
    // Changed files, or a line whose time has come: the tracks are built again.
    this.inboxSig = got.sig;
    this.inboxNext = got.next;
    this.tracksRev++;
    return true;
  }

  // Lanes, clashes, handoffs, messages and areas from the loaded providers, for the live agents
  // and the window shown (tracks.js `liveTracks`), as the last build left them.
  tracks() {
    return this.facts.tracks?.value ?? NO_TRACKS;
  }

  get lanes() {
    return this.tracks().lanes;
  }

  get clashList() {
    return this.tracks().clashList;
  }

  get handoffList() {
    return this.tracks().handoffList;
  }

  get msgList() {
    return this.tracks().msgList;
  }

  get areas() {
    return this.tracks().areas;
  }

  // The lines in memory, joined once per change.
  history() {
    if (this.props.historyDays === 0) return this.session;
    if (!this.fresh.length) return this.lines;
    if (this.joined?.rev !== this.linesRev) this.joined = { rev: this.linesRev, lines: [...this.lines, ...this.fresh] };
    return this.joined.lines;
  }

  // Every press on a blip or a row, kept on the View so it outlives a re-render between the
  // press and its click.
  pressed(key, position, button) {
    this.press = { key, position, button, at: Date.now() };
  }

  // place: null for a click, {local} (a point in this copy's box, or null) for Enter, {at} (a
  // window point, or null) for a right press; see draw-radar.js `pressable`. how: "go" goes to
  // the agent, anything else opens the card where `placeOf` says. A right press and a click on
  // one agent this close together are one.
  open(key, place, how = this.props.click) {
    const now = Date.now();
    const at = this.placeOf(key, place, now);
    if (at === undefined || repeated(this.last, "open", key, now)) return;
    if (how === "go") {
      run("agent.focus", { terminal: key });
      return;
    }
    // Herdr's `at` is window-relative; without one the popup opens at the pointer.
    openOverlay({ mod: "herdradar", kind: "popup", props: this.cardProps(key, now), ...(at ? { at } : {}), ...CARD_SIZE });
  }

  // Where the card for `key` opens, in window px: null for Herdr's default (the pointer), or
  // undefined for nothing to do. A click takes its place from the press kept for its agent, and
  // does nothing after a right press (which opened the card already) or a press that became a
  // drag (it picked a stretch); a key clears the press.
  placeOf(key, place, now) {
    if (place === null) {
      const p = this.press?.key === key ? this.press : null;
      this.press = null;
      if (p?.button === "right" || p?.dragged) return undefined;
      return p && now - p.at <= PRESS_MS ? p.position : null;
    }
    if ("local" in place) {
      this.press = null;
      return place.local && this.origin ? { x: this.origin.x + place.local.x, y: this.origin.y + place.local.y } : null;
    }
    return place.at ?? null;
  }

  // The card's props: it reads the history this copy reads and is told the wait this copy shows.
  cardProps(key, now) {
    const props = { view: "card", agent: key, historyDays: this.props.historyDays };
    const item = this.drawn(liveItems(), now).find((it) => it.key === key);
    const since = item ? waitStart(item, now, this.sinceOf(), this.seen) : null;
    return since != null ? { ...props, since, was: item.status } : props;
  }

  // The centre as a control, once per press (a key can also click). With centerOpens it opens
  // or closes that mod's window (`toggleCentreMod`); otherwise it goes to the most urgent agent.
  pressCentre(goTo) {
    const now = Date.now();
    if (repeated(this.last, "centre", "centre", now)) return;
    if (this.props.centerOpens) {
      this.toggleCentreMod();
      return;
    }
    run("agent.focus", { terminal: goTo });
  }

  // A left press on the centre (draw-radar.js `centreEl`) or the status header, heard before its
  // click: the copy's block in window px, the box a window opened beside it is placed by. The
  // press's window point less its point in the pressed element's box is that element's top left
  // (gpui-kit.d.ts `MouseButtonEvent`); less the element's place in the block (`box`), in layout
  // px times Herdr's zoom, the block's. `width` is the block's width (the kit tells a copy its own
  // root's size, `on_size_change`, and nothing of the layout around it), `height` the dish's (or
  // the header's), so a window opened beside it starts at the dish's top. A press whose event has
  // no local point (the element not painted yet) keeps the box seen before.
  centrePressed(position, local, box, width, height = width) {
    if (!position || !local) return;
    const z = zoomFactor();
    this.dish = { x: position.x - local.x - box.x * z, y: position.y - local.y - box.y * z, width: width * z, height: height * z };
  }

  // With centerOpens: the shared key `overlay.open.<name>` is the one truth of whether the
  // window is open, for every copy of the radar (a column and a large tab toggle the same one).
  // While it holds an id, a press closes that window and clears the key (an id whose window was
  // closed by hand by a mod that did not clear it, or left from an earlier session, costs one
  // press that closes nothing); else it opens the mod as a window beside the dish (labels.js `placeBeside`, for a window
  // `centerOpensSize` big in layout px) and puts its id in the key. With no dish seen yet (a key
  // before any press) or no viewport to read, Herdr places it (centred). Herdr's
  // `openOverlay`/`closeOverlay` (herdr.d.ts `OverlaySpec`) neither clamps a window nor says when
  // one closed.
  toggleCentreMod() {
    const name = this.props.centerOpens;
    const key = `overlay.open.${name}`;
    const open = shared(key);
    if (typeof open === "string" && open) {
      closeOverlay(open);
      setShared(key, null);
      return;
    }
    let viewport = null;
    try {
      viewport = globalThis.window?.viewport_size?.() ?? null;
    } catch {
      viewport = null;
    }
    const z = zoomFactor();
    const [w, h] = this.props.centerOpensSize;
    const place = this.dish && viewport ? placeBeside(this.dish, { width: w * z, height: h * z }, viewport) : null;
    const spec = place
      ? { mod: name, kind: "window", at: place.at, props: { anchor: { ...this.dish, side: place.side } } }
      : { mod: name, kind: "window", props: {} };
    setShared(key, openOverlay(spec));
  }

  // Herdr's next-agent and previous-agent keys walk this order: real agents only (a pane-less
  // sub-agent is not among Herdr's agents), sent when it changed and once after each sample.
  publishOrder(order, listed) {
    const real = new Set(listed.filter((it) => !it.sub).map((it) => it.key));
    const keys = order.filter((k) => real.has(k));
    const text = keys.join("\n");
    if (text === this.sentOrder) return;
    this.sentOrder = text;
    setAgentOrder(keys);
  }

  // What render draws from, worked out again only when one of its inputs changed: `version`
  // (moved by a sample that saw a change, `changed`), `built` (a build finished), the size, the
  // window, the zoom, folding and the away line's stretch. While only the pointer moves, render
  // reuses it and just builds elements. The live items are those the last sample read. Its parts
  // (the radar for a side, the timeline for a width, the away line) are put together by
  // `prepare`, outside render, from what the last finished builds worked out from the history
  // (`facts`): nothing here reads the lines.
  picture(width, height) {
    // Herdr's spaces are read at each render: a new, renamed or closed space shows at once.
    const spaceIds = spaceList();
    const colors = storedColors();
    const stamp = JSON.stringify([
      this.version, this.built, this.level, width, height, this.window, this.zoom, this.collapsed, this.foldKey(), this.awayStrip, spaceIds, colors,
    ]);
    if (this.pic?.stamp === stamp) return this.pic;
    const now = Date.now();
    const items = this.drawn(this.raw ?? liveItems(), now);
    const lines = this.history();
    // Every item a view lists (sub-agents as `subagents` says), most urgent first.
    const listed = visible(items, this.props, "timeline");
    // When each status began (model.js `waitStart`): a provider, Herdr, the history, then what
    // this copy saw itself.
    const since = this.sinceOf();
    const waits = new Map(listed.map((it) => [it.key, waitStart(it, now, since, this.seen)]));
    const order = urgencyOrder(listed, waits, now);
    // Blocked and done come first: the first item, when waiting, is whom the centre goes to.
    const first = listed.find((it) => it.key === order[0]);
    const urgent = first && needsYou(first.status) ? first : null;
    this.pic = {
      stamp, now, items, itemsKey: JSON.stringify(items), lines, listed, waits, order, urgent, parts: new Map(), spaces: spaceIds,
      // Each space's letter and colour, for the list and the rim alike.
      marks: spaceMarks(spaceIds, items, colors),
      terms: this.terms, agentPanes: this.agentPanes,
    };
    return this.pic;
  }

  // The timeline's clock step (`timelineStep`) for this copy's size, or 0 without a timeline.
  timelineStepNow(now) {
    const g = this.geometry(this.size?.width ?? 360, this.size?.height ?? 720);
    return g.timelineW === null || this.collapsed ? 0 : this.timelineStep(now, g.timelineW);
  }

  // Where things go in a copy `width` x `height`: the radar's side and offset (null without a
  // radar), the timeline's width (null without one), and whether the tab row is drawn.
  geometry(width, height) {
    const p = this.props;
    // The status header draws neither the radar nor the timeline, nor the tab row.
    if (p.view === "status") return { side: null, offset: { x: 0, y: 0 }, timelineW: null, rowShown: false, sideBySide: false, status: true };
    // One tab button per column: only a copy showing the timeline draws it (a radar-only copy,
    // beside a timeline copy in a block of its own, gives the radar that room). Its row sits right
    // above the timeline, under the radar, so the away line is beside what its click changes;
    // the radar is sized from the column less that row either way.
    // With `tab` off (a layout whose header carries it) a timeline-only copy has the row only for
    // an away line; beside a radar it keeps its room, so the radar never resizes.
    const rowShown = !this.large && p.view !== "radar" && (p.tab || p.view === "both" || !!this.awayStrip);
    if (rowShown) height = Math.max(0, height - EXPAND_ROW_H);
    if (this.large && p.view === "both") {
      const side = Math.max(120, Math.floor(Math.min(height, width * RADAR_SIDE_SHARE)));
      return { side, offset: { x: 0, y: 0 }, timelineW: Math.max(0, width - side), rowShown, sideBySide: true };
    }
    const side = p.view === "timeline" ? null
      : Math.max(120, Math.floor(p.view === "radar" ? Math.min(width, height) : Math.min(width, height * RADAR_SHARE)));
    const offset = { x: side === null ? 0 : Math.max(0, (width - side) / 2), y: 0 };
    return { side, offset, timelineW: p.view === "radar" ? null : width, rowShown, sideBySide: false };
  }

  // The copy's size, its picture and where things go in it.
  frame() {
    const width = this.size?.width ?? 360, height = this.size?.height ?? 720;
    return { width, pic: this.picture(width, height), g: this.geometry(width, height) };
  }

  // Sees to it, outside render, that the next render has everything it draws: asks for a build
  // of what the history gives when its inputs changed (`plan`), runs that build's first slice at
  // once (a small history is done by then) and leaves the rest to `drive`; then puts the picture
  // and its parts together from what is built. Run after a sample, and after a change of window,
  // zoom, size, fold or the away line; never in render.
  prepare(cx) {
    if (this.props.view === "card") return;
    this.plan();
    const job = this.job;
    if (job && !job.begun) {
      job.begun = true;
      this.step(job);
    }
    if (this.job && !this.driving) {
      this.driving = true;
      const me = ++this.driver;
      cx.spawn((cx) => this.drive(cx, me));
    }
    this.compose();
    this.checkMore(cx);
  }

  // The picture's parts for the copy's size, from what is built.
  compose() {
    const { width, pic, g } = this.frame();
    if (g.side !== null) this.radarPart(pic, g.side);
    if (g.timelineW !== null && !this.collapsed) this.timelinePart(pic, g.timelineW);
    if (g.rowShown) this.away(pic, width);
    if (g.status) this.statusPart(pic, width, this.size?.height ?? 720);
  }

  // What the picture takes from the history and the inbox, each [name, key, steps, extra]: its
  // inputs as a key, and a generator that works it out (given `got(name)`, what the same build
  // or an earlier one worked out). In the order they are built.
  wants() {
    const { width, pic, g } = this.frame();
    const rev = this.linesRev, lines = pic.lines;
    const live = (this.raw ?? pic.items).map((it) => it.key);
    const timeline = g.timelineW !== null && !this.collapsed, away = g.rowShown && this.awayStrip;
    // The providers' spans run up to now, in the window as it lies now; they are worked out
    // again when the inbox changed, and as the timeline's clock moves on by a column, never
    // for a reload that found the inbox as it was.
    const step = timeline ? this.timelineStep(pic.now, g.timelineW) : 0;
    const list = [
      ["since", [rev], () => this.historySince(lines)],
      ["tracks", this.trackProviders.length ? [this.tracksRev, step, this.window, live] : [],
        () => liveTracksSteps(this.trackProviders, new Set(live), windowStart(this.window, pic.now), pic.now)],
    ];
    // With the `terminals` prop, a terminal still open is not gone, so its key joins no chain: the
    // keys of the open terminals are among the inputs (a terminal opened or closed asks for a build;
    // a rename does not).
    // Sorted: moving a tab or swapping panes leaves them as they were.
    const open = this.showTerminals ? pic.terms.map((tm) => tm.key).sort() : [];
    const openKey = this.showTerminals ? [open] : [];
    if (timeline || away) list.push(["stitched", [rev, pic.itemsKey, ...openKey], () => this.stitched(lines, pic.items, open)]);
    if (timeline) {
      const view = { window: this.window, zoom: JSON.stringify(this.zoom) };
      // The fold as it is now, taken once: the layout and its key describe the same fold, however
      // the state moves while the build runs.
      const folds = this.foldSet(true);
      list.push(["timeline", [
        g.timelineW, rev, this.tracksRev, pic.itemsKey, this.window, this.zoom, this.foldKey(), this.large,
        step, this.level >= 2, pic.spaces, ...openKey,
      ], (got) => this.timelineModel(pic, g.timelineW, got, folds), view]);
    }
    if (away) {
      const s = this.awayStrip, known = this.listKnown;
      list.push(["away", [rev, this.tracksRev, pic.itemsKey, s, known, ...openKey], (got) => this.awayFacts(pic, s, known, got), { strip: JSON.stringify(s) }]);
    }
    // What a change of makes the build running worthless: it is replaced at once. Any other
    // change waits for it to end.
    // With the `folded` prop the space the person is in and those passed through are not among
    // them: walking spaces during a long build lets it end, and that fold is laid out after it. A
    // choice by hand is.
    const folding = this.foldsByDefault ? [[...this.groups], [...this.opens]] : this.foldKey();
    const hard = JSON.stringify([this.window, this.zoom, width, folding, this.collapsed, this.awayStrip]);
    return { list: list.map(([name, key, steps, extra]) => ({ name, key: JSON.stringify(key), steps, extra })), hard };
  }

  // Asks for a build of whatever is not built for its inputs as they are now. Only one build
  // runs: while one does, a sample's change (new lines, a new minute) waits for it to end and
  // is built then; a change of window, zoom, size, fold (with the `folded` prop, only a fold by hand) or the away line replaces it, and what
  // it had worked out is dropped.
  plan() {
    if (this.level >= 3) return;
    const { list, hard } = this.wants();
    const stale = list.filter((w) => this.facts[w.name]?.key !== w.key);
    if (!stale.length) {
      this.job = null;
      return;
    }
    if (this.job && this.job.hard === hard) return;
    this.job = { hard, steps: this.build(stale), begun: false };
  }

  // One build: each stale part in turn, pausing as it goes; its result is the new facts, by name.
  *build(stale) {
    const out = {};
    const got = (name) => (out[name] ?? this.facts[name])?.value;
    for (const w of stale) {
      out[w.name] = { key: w.key, ...w.extra, value: yield* w.steps(got) };
      yield;
    }
    return out;
  }

  // Runs one slice of `job`, a stretch under the build's watch. When that ends it, what it
  // worked out is swapped in whole, and whatever changed meanwhile is asked for (`plan`). True
  // when it ended.
  step(job) {
    const watch = this.jobWatch, mine = !watch.open;
    if (mine) begin(watch);
    try {
      const r = advance(job.steps, this.slice());
      if (!r.done) return false;
      Object.assign(this.facts, r.value);
      this.built++;
      this.levelBuilds++;
      this.job = null;
      this.plan();
      return true;
    } catch (e) {
      this.job = null;
      throw e;
    } finally {
      if (mine) end(watch);
    }
  }

  // The one task that runs builds on: a return to the host, then a slice of the build wanted by
  // then, until none is left. A build replaced while it rested is simply not run again.
  async drive(cx, me) {
    const watch = this.jobWatch;
    begin(watch);
    try {
      while (this.driver === me && this.job) {
        await away(watch, () => cx.sleep(0));
        if (this.driver !== me) return;
        const job = this.job;
        if (!job || !this.step(job)) continue;
        this.compose();
        cx.notify();
        this.checkMore(cx);
      }
    } finally {
      if (this.driver === me) this.driving = false;
      end(watch, true);
    }
  }

  // A value worked out by `build` and kept under `name` until `key` changes: one value per name,
  // so what is kept does not grow.
  memo(name, key, build) {
    const k = JSON.stringify(key);
    const m = this.memos.get(name);
    if (m && m.key === k) return m.value;
    const value = build();
    this.memos.set(name, { key: k, value });
    return value;
  }

  // Whether the history in memory ends with agents known (a copy that does not write has no state
  // of its own), worked out in slices and kept until the lines move.
  async knownInHistory(pace) {
    if (this.known?.rev !== this.linesRev) this.known = { rev: this.linesRev, value: await this.historyKnowsAgents(pace) };
    return this.known.value;
  }

  async historyKnowsAgents(pace) {
    return knowsAgents(await pace(stateOfSteps(this.history())));
  }

  // When each agent's recorded status began (history.js `statusSince`), as last built.
  sinceOf() {
    return this.facts.since?.value ?? NO_SINCE;
  }

  historySince(lines) {
    return statusSinceSteps(lines);
  }

  // What the away line says, put together once per change: {parts, text, tip, showing}, or null
  // when there is no away; "nothing new" when nothing it counts changed and the lines could tell,
  // else the prefix alone (words.js `awayParts`, `compared`). Whole parts are kept while they fit.
  // While the timeline shows the stretch (`showing`), the prefix names its start and end and the
  // hover ends with the way back.
  away(pic, width) {
    const s = this.awayStrip;
    if (!s) return null;
    return this.part(pic, "away", () => this.memo("away", [
      this.built, pic.itemsKey, s, this.listKnown, this.historyRead, this.showingAway(), width, this.window,
      new Date(pic.now).toDateString(), this.props.groupBy,
    ], () => this.awayLine(pic, width)));
  }

  // What changed in the stretch `s` and how many handoffs it saw, from the lines and the
  // providers: the part of the away line a build works out. Until a sample has seen a list of
  // agents it can trust (`known`), nothing is counted.
  *awayFacts(pic, s, known, got) {
    if (!known) return { changes: awayChanges([], [], s.left, s.back), handed: 0 };
    const changes = yield* awayChangesSteps(pic.lines, pic.items, s.left, s.back + RETURN_SLACK_MS, got("stitched"));
    return { changes, handed: (yield* handoffsSteps(this.trackProviders, s.left, s.back)).length };
  }

  awayLine(pic, width) {
    const s = this.awayStrip;
    // Until a build has counted this stretch, the line is its prefix alone.
    const built = this.facts.away?.strip === JSON.stringify(s) ? this.facts.away.value : null;
    const { changes, handed } = built ?? { changes: awayChanges([], [], s.left, s.back), handed: 0 };
    const room = width - AWAY_SPARE_PX;
    const showing = this.showingAway();
    const head = showing ? showingHead(s, pic.now) : stretchHead(s, pic.now);
    const checked = built !== null && this.compared(s);
    const fits = (t) => textPx(t, AWAY_FONT_PX) * AWAY_FIT_SCALE <= room;
    const parts = awayParts(changes, handed, head, fits, checked, showing ? SHOWING : null);
    const live = new Map(pic.items.map((it) => [it.key, it]));
    const nameOf = (key) => {
      const it = live.get(key) ?? changes.labels.get(key);
      return it?.tab ? rowName(it, this.props.groupBy) : SOMEONE;
    };
    const action = showing ? backTo(this.window) : undefined;
    return { parts, text: joinParts(parts), tip: awayTip(changes, handed, head, nameOf, checked, action), showing };
  }

  // Whether the lines could tell what changed in the stretch: with historyDays 0, this session's
  // lines (the only ones) begin at or before its start; otherwise a history load has worked.
  compared(s) {
    if (!this.listKnown) return false;
    if (this.props.historyDays === 0) return this.session.length > 0 && this.session[0].ts <= s.left;
    return this.historyRead;
  }

  // The terminals each live agent was restarted from, and the chains of closed terminals
  // (history.js `predecessors` with `closed`), for the timeline and the away line. `open`: the
  // keys of terminals still open (the `terminals` prop), which are not gone.
  stitched(lines, items, open = []) {
    return predecessorsSteps(lines, items, { closed: true, open });
  }

  part(pic, key, build) {
    if (!pic.parts.has(key)) pic.parts.set(key, build());
    return pic.parts.get(key);
  }

  // The radar's layout, labels and hovers for a side, once per picture (it takes nothing from the
  // history but the waits).
  radarPart(pic, side) {
    const p = this.props;
    const { items, waits, urgent, now } = pic;
    return this.part(pic, `radar:${side}`, () => {
      const shown = visible(items, p, "radar");
      const order = spaces().map((s) => ({ space: s.id, name: s.name }));
      const layout = layoutRadar(shown, p, waits, now, order, items);
      const texts = dishNames(shown, p.groupBy);
      const names = placeRimNames(layout.slices, layout.blips, side);
      return {
        layout, names, labels: placeLabels(layout.blips, texts, side, p.labels, names),
        tips: new Map(shown.map((it) => [it.key, tipFor(it, waits.get(it.key), now)])),
        arcs: messageArcs(this.msgList, layout.blips, now), interrupt: shown.some((it) => it.interrupt === true),
        centreTip: centreTip(p.centerOpens, urgent, urgent && waits.get(urgent.key), now, p.groupBy),
      };
    });
  }

  // blockW: the width of the block the radar sits in, its dish centred in it (`offset`): with
  // centerOpens the window opens beside that block, not beside the dish alone.
  radar(pic, side, offset, t, blockW = side) {
    const p = this.props;
    const { urgent } = pic;
    const r = this.radarPart(pic, side);
    return drawRadar({
      layout: r.layout, names: r.names, labels: r.labels, tips: r.tips, size: side, t, offset, arcs: r.arcs,
      focusOf: (key) => this.focus.get(key), open: (key, place) => this.open(key, place),
      card: (key, place) => this.open(key, place, "card"),
      press: (key, position, button) => this.pressed(key, position, button),
      onSpace: (id) => run("space.select", { id }),
      spaceFocusOf: (id) => this.spaceFocus.get(id),
      interrupt: r.interrupt,
      pulse: p.motion && Date.now() < this.pulseUntil,
      motion: p.motion,
      opens: p.centerOpens || urgent ? {
        tip: r.centreTip, focus: this.centreFocus, open: () => this.pressCentre(urgent?.key),
        press: p.centerOpens ? (position, local, box) => this.centrePressed(position, local, { x: box.x + offset.x, y: box.y + offset.y }, blockW, side) : null,
      } : null,
    });
  }

  // The status header's dish and words, once per picture (it takes nothing from the history but
  // the waits): every listed agent on the dish, so its size shows at rest; each space's letter
  // for the rim (timeline.js `spaceMarks`); the three lines and the hover, counted as the radar's
  // centre counts. Nothing here depends on the block's size: that is read at each render.
  statusPart(pic, width, height) {
    const p = this.props;
    const { items, listed, waits, urgent, now } = pic;
    const size = statusSize(height, width);
    return this.part(pic, `status:${size.name}`, () => {
      const order = pic.spaces.map((s) => ({ space: s.id, name: s.name }));
      const layout = layoutRadar(listed, p, waits, now, order, items);
      const interrupt = listed.some((it) => it.interrupt === true);
      const since = urgent ? waits.get(urgent.key) ?? null : null;
      return {
        layout, numbers: new Map([...pic.marks].map(([id, m]) => [id, m.letter])), interrupt,
        lines: statusLines(listed, urgent, since, now),
        // Each mark's hover, as a radar blip's, and its place in the urgency order.
        tips: new Map(listed.map((it) => [it.key, tipFor(it, waits.get(it.key), now)])),
        rank: new Map(pic.order.map((key, i) => [key, i])),
        tip: centreHover(listed, interrupt, centreTip(p.centerOpens, urgent, since, now, p.groupBy)),
      };
    });
  }

  // The status header: a press anywhere does what a press on the radar's centre does
  // (`pressCentre`); its `tab` control opens the large tab (`openTab`). The space the person is in
  // is read here, as the timeline reads it, for the highlight.
  status(pic, width, height, t) {
    const p = this.props;
    const { urgent } = pic;
    const s = this.statusPart(pic, width, height);
    // The dish follows the block's size on every render (a drag on the block's edge), not the part.
    const size = statusSize(height, width);
    const current = whereNow().space;
    // Each rim mark a lettered square where one fits outside the ring, else the letter alone.
    const ring = RINGS.working.outer * dishRadius(size);
    const square = rimSquareFits(size, ring) ? RIM_SQUARE_PX : null;
    const numbers = size.numbers ? placeRimNumbers(s.layout.slices, s.numbers, size.dish, ring, current, square, size.arc) : [];
    return drawStatus({
      width, height, t, layout: s.layout, numbers, marks: pic.marks, square: square !== null, current, lines: s.lines, tip: s.tip, interrupt: s.interrupt,
      pulse: p.motion && Date.now() < this.pulseUntil,
      opens: p.centerOpens || urgent ? {
        focus: this.centreFocus, open: () => this.pressCentre(urgent?.key),
        // The header under the strip: the box a window opened beside it starts at the strip's bottom.
        press: p.centerOpens ? (position, local) => this.centrePressed(position, local, { x: 0, y: 0 }, width, Math.max(0, height - STRIP_H)) : null,
      } : null,
      tab: { focus: this.expandFocus, open: () => this.openTab() },
      // A mark on the tall dish goes to its agent, whatever `click` says: the header has no room
      // for the card.
      agents: {
        go: (key, place) => this.open(key, place, "go"), press: (key, position, button) => this.pressed(key, position, button),
        focusOf: (key) => this.focus.get(key), tips: s.tips, rank: s.rank,
      },
    });
  }

  // The timeline's model for a width: the one last built, while it is of the window and the zoom
  // shown now (it may be a moment old: of another width or fold, of older lines). A build asks
  // for a new one (`wants`) when the history, the inbox, the items, the window, the zoom, the
  // folding or the width change, or when the clock has moved on by about one column of the track
  // (the now edge then moves by a pixel): at most once per sample, less often the wider the
  // window and the narrower the track. Until the first one for a window or a zoom is built, and
  // while the history is not worked on at all (`level` 3), the timeline is drawn as before any
  // history was read (`unread`).
  // With the `terminals` prop, the terminals that are not agents are put in after (`withTerminals`):
  // no build waits on them, and the spaces of terminals alone fold as the fold is now.
  timelinePart(pic, width) {
    return this.part(pic, `timeline:${width}`, () => {
      const f = this.level < 3 ? this.facts.timeline : null;
      // One built from an older list of spaces is brought up to the list now (`respaced`).
      const model = f && f.window === this.window && f.zoom === JSON.stringify(this.zoom) ? respaced(f.value, pic.spaces) : this.unread(pic, width);
      if (!this.showTerminals) return model;
      // Agents with a pane of their own started by another follow their parent's row, when the
      // parent is in the same space; in another space such an agent is a parent row of its own.
      const spaceOf = new Map(pic.items.map((it) => [it.key, it.space]));
      const children = new Set(pic.items.filter((it) => it.parent && spaceOf.get(it.parent) === it.space).map((it) => it.key));
      return withTerminals(model, pic.terms, this.foldSet(), { children, paneOf: pic.agentPanes });
    });
  }

  // The timeline with nothing read: a row for each live agent, not recorded.
  unread(pic, width) {
    const columns = (heads) => columnsFor(heads, width, this.large).trackW;
    return layoutTimeline([], pic.listed, { ...this.props, window: this.window }, pic.now, {
      known: pic.items, columns, collapsed: this.foldSet(), range: this.zoom, spaces: pic.spaces,
    });
  }

  // The clock in steps of about one column of a track `width` px wide (the shown span over the
  // width, which is a little less than a column); 0 while zoomed, which does not follow now.
  timelineStep(now, width) {
    if (this.zoom) return 0;
    // "today" grows through the day: its span is taken to the next whole hour, so the step holds
    // still within the hour.
    const elapsed = now - windowStart(this.window, now);
    const span = this.window === "today" ? Math.max(HOUR_MS, Math.ceil(elapsed / HOUR_MS) * HOUR_MS) : Math.max(1, elapsed);
    return Math.floor(now / (span / Math.max(1, width)));
  }

  // The timeline's model, as a generator a build runs (timeline.js `layoutTimelineSteps`); once
  // full ones were abandoned (`level` 2), a coarse one.
  timelineModel(pic, width, got, folds) {
    const { items, lines, listed: shown, now } = pic;
    const providers = this.providers;
    const merge = providers.length ? (segs, from, to) => mergeSegmentsSteps(segs, providers, from, to, now) : undefined;
    // Marks merge per column of the track as drawn: its width follows the names of the rows
    // drawn, closed agents' included (a folded space's rows are not drawn).
    const columns = (heads) => columnsFor(heads, width, this.large).trackW;
    return layoutTimelineSteps(lines, shown, { ...this.props, window: this.window }, now, {
      merge, tracks: got("tracks"), known: items, columns, collapsed: folds, range: this.zoom, stitched: got("stitched"),
      coarse: this.level >= 2, spaces: pic.spaces,
    });
  }

  timeline(pic, width, t) {
    const { listed: shown } = pic;
    const common = {
      width, windowName: this.window, t, collapsed: this.collapsed, toggleFocus: this.toggleFocus,
      onToggle: (cx) => this.toggleTimeline(cx),
      // With `newSpace`: Herdr's own new space, as its spaces list's "+" makes it.
      newSpace: this.props.newSpace ? { focus: this.newSpaceFocus, onNewSpace: () => run("space.new") } : null,
    };
    if (this.collapsed) return drawTimeline({ ...common, model: null, summary: collapsedSummary(shown) });
    const model = this.timelinePart(pic, width);
    const here = whereNow();
    const listed = new Map(shown.map((it) => [it.key, it]));
    return drawTimeline({
      ...common, model, note: storageNote(this.health), large: this.large,
      focusOf: (key) => this.focus.get(key),
      onWindow: (name, cx) => this.switchWindow(name, cx),
      open: (key, place) => this.open(key, place),
      // A right press while a left drag is under way opens nothing.
      card: (key, place) => {
        if (!this.drag?.moved) this.open(key, place, "card");
      },
      // A left press on a row may also start a drag, from where the pointer is on the track.
      press: (key, position, button) => {
        if (button === "right" && this.drag?.moved) return;
        this.pressed(key, position, button);
        if (button === "left") this.startDrag(this.pointer, true);
      },
      onGroup: (space, cx) => this.toggleGroup(space, cx),
      goTerminal: (key, place, cx) => this.goTerminal(key, place, cx),
      setGroup: (space, fold, cx) => this.setGroup(space, fold, cx),
      groupFocusOf: (space) => this.groupFocus.get(space),
      onSpace: (space, place, cx) => this.goSpace(space, place, cx),
      // Herdr's menu only for a space Herdr lists, and not while a left drag is under way.
      spaceMenu: this.props.newSpace ? (space) => {
        if (!this.drag?.moved && pic.spaces.some((sp) => sp.id === space)) spaceMenu(space);
      } : null,
      // A left press on a space's row may also start a drag, as on an agent's row.
      spacePress: (space, position, button) => {
        if (button === "right" && this.drag?.moved) return;
        this.pressed(`space:${space}`, position, button);
        if (button === "left") this.startDrag(this.pointer, true);
      },
      current: here.space, focused: this.showTerminals ? focusedTerminal() ?? here.agent : here.agent,
      waitOf: (key) => {
        const it = listed.get(key), since = pic.waits.get(key);
        return it && needsYou(it.status) && since != null ? duration(Math.max(0, pic.now - since)) : null;
      },
      pointer: {
        col: this.pointer, drag: this.drag, scale: zoomFactor(),
        move: (col, cx) => this.pointAt(col, cx),
        down: (col) => this.startDrag(col, false),
        dragTo: (col, held, pick, cx) => this.dragTo(col, held, pick, cx),
        up: (pick, cx) => this.endDrag(pick, cx),
      },
      zoom: this.zoom ? { focus: this.zoomFocus, onZoomOut: (cx) => this.zoomOut(cx) } : null,
      // The away line's stretch while the line rests; while it is shown it is the whole width.
      mark: this.awayStrip && !this.showingAway() ? { from: this.awayStrip.left, to: this.awayStrip.back } : null,
      scroll: this.rowsScroll, more: this.more, marks: pic.marks, onReveal: (cx) => this.checkMore(cx),
    });
  }

  // Whether the rows go on below what the list shows (`more`), from the rows' scroll handle (its
  // values are the last layout's, so it is read outside render, never from it): in a task after
  // anything that may change the rows or where they stand (`prepare`, so a sample, a fold, a
  // collapse, a window, a zoom or a resize; a finished build; a wheel; a key that scrolls a row
  // into view), which asks for a redraw only when it changed. True when it changed.
  readMore() {
    let more = false;
    if (this.rowsShown()) {
      try {
        // Rows below: the content less the mark's spacer (drawn while the mark is) beyond what
        // is shown, by more than MORE_SLACK_PX; the offset's sign is the kit's, its size what
        // counts. At the end the kit may stop short of the spacer, and with the mark off the
        // spacer goes, so the reading stays off.
        const h = this.rowsScroll;
        const content = h.content_size().height - (this.more ? MORE_H : 0);
        more = content - (Math.abs(h.offset().y) + h.viewport_size().height) > MORE_SLACK_PX;
      } catch {
        // Not known: no mark.
      }
    }
    if (more === this.more) return false;
    this.more = more;
    return true;
  }

  checkMore(cx) {
    if (!cx?.spawn || !this.rowsScroll || checking()) return;
    if (!this.rowsShown()) {
      this.more = false;
      return;
    }
    // Its wait goes through `away` under a watch of its own, like the other tasks' waits.
    cx.spawn(async (cx) => {
      const watch = newWatch();
      begin(watch);
      try {
        await away(watch, () => cx.sleep(0));
        if (this.readMore()) cx.notify();
      } catch {
        // The script was reloaded or the view closed while it slept.
      } finally {
        end(watch, true);
      }
    });
  }

  // With `block` (a status copy's own layout block): after a change of this copy's size or of the
  // window's height (`fitWindow`), once it has stayed put for FIT_SETTLE_MS (a drag of the boundary still under way changes it again
  // first, and wins), the block is checked against its column (fit.js `roomFor`: the window's
  // height in layout px, less what every other shown child of the column needs at its least).
  // Taller than that by more than 1 px (so a zoom's rounding is no reason), Herdr is asked
  // (`layout.resize`) to make it that tall, never under its own `min`, and it is checked again
  // FIT_SETTLE_MS later. Only ever shorter; FIT_TRIES resizes that leave the block as it was end it
  // until it has fitted again. From the size handler and the sample beat (`fitWindow`), never in
  // render.
  fitBlock(cx) {
    const p = this.props;
    if (!p.block || p.large || p.view !== "status" || !cx?.spawn || !this.size) return;
    const mine = ++this.fitTurn;
    cx.spawn(async (cx) => {
      const watch = newWatch();
      begin(watch);
      try {
        for (;;) {
          await away(watch, () => cx.sleep(FIT_SETTLE_MS));
          if (mine !== this.fitTurn || this.closed) return;
          let tree = null, height = 0;
          try {
            tree = hostLayout();
            height = (globalThis.window?.viewport_size?.()?.height ?? 0) / zoomFactor();
          } catch {
            tree = null;
          }
          if (height > 0) this.fitWindowWas = height;
          const room = roomFor(tree, p.block, height);
          if (!room) return;
          if (room.px <= room.most + FIT_SLACK_PX) {
            this.fitTries = 0;
            this.fitAsked = null;
            return;
          }
          const to = Math.max(room.min, Math.floor(room.most));
          if (to >= room.px) return;
          // The last resize left the block as it was: one try without effect.
          if (this.fitAsked !== null && room.px >= this.fitAsked) this.fitTries++;
          if (this.fitTries >= FIT_TRIES) return;
          this.fitAsked = room.px;
          run("layout.resize", { id: p.block, px: to });
        }
      } catch {
        // The script was reloaded or the view closed while it slept.
      } finally {
        end(watch, true);
      }
    });
  }

  // With `block`, at each sample beat: the window's height in layout px (its height over the zoom);
  // changed by more than FIT_SLACK_PX since the last beat (a window made shorter, a zoom), the
  // block is checked as after a change of its own size (`fitBlock`). One number compared a beat.
  fitWindow(cx) {
    const p = this.props;
    if (!p.block || p.large || p.view !== "status") return;
    let height = null;
    try {
      height = (globalThis.window?.viewport_size?.()?.height ?? 0) / zoomFactor();
    } catch {
      height = null;
    }
    if (!(height > 0)) return;
    const was = this.fitWindowWas;
    this.fitWindowWas = height;
    if (was !== null && Math.abs(height - was) > FIT_SLACK_PX) this.fitBlock(cx);
  }

  // Herdr closes this copy: a wait under way does nothing after it.
  async close() {
    this.closed = true;
    this.fitTurn++;
  }

  // Whether this copy draws the timeline's rows now.
  rowsShown() {
    if (this.props.view === "card" || this.collapsed) return false;
    return this.geometry(this.size?.width ?? 360, this.size?.height ?? 720).timelineW !== null;
  }

  // The pointer's column on the track, or null off it; drawn again only when it changes.
  pointAt(col, cx) {
    if (col === this.pointer) return;
    this.pointer = col;
    cx.notify();
  }

  // A left press at a track column (none: no drag). `row`: a row's click follows the release.
  startDrag(col, row) {
    this.drag = col === null ? null : { start: col, end: col, moved: false, row };
  }

  // The drag follows the pointer (timeline.js `dragStep`); the row's kept press is marked when
  // its click is spent.
  dragTo(col, held, pick, cx) {
    const step = dragStep(this.drag, col, held, pick);
    this.drag = step.drag;
    if (step.spent !== undefined && this.press) this.press = { ...this.press, dragged: step.spent };
    if (step.redraw) cx.notify();
  }

  // On the release, a drag shows the stretch it crossed (a minute at least, inside what is shown).
  endDrag(pick, cx) {
    const d = this.drag;
    this.drag = null;
    if (!d?.moved) return;
    this.zoom = pick(d.start, d.end) ?? this.zoom;
    this.prepare(cx);
    cx.notify();
  }

  zoomOut(cx) {
    this.zoom = null;
    this.prepare(cx);
    cx.notify();
  }

  // A click or Enter on a space's row: go to that space, where the person left it. A click after
  // a right press or after a press that became a drag goes nowhere; a key can also click. With the
  // `folded` prop, going there also clears a fold by hand, so the space opens as the one the
  // person is in; no open by hand is kept, so once left it folds again.
  goSpace(space, place, cx) {
    const p = this.press?.key === `space:${space}` ? this.press : null;
    this.press = null;
    if (place === null && (p?.dragged || p?.button === "right")) return;
    if (repeated(this.last, "space", space, Date.now())) return;
    run("space.select", { id: space });
    if (!this.foldsByDefault || !this.groups.has(space)) return;
    this.groups = new Set(this.groups);
    this.groups.delete(space);
    keep(GROUPS_KEY, this.groups.size ? JSON.stringify([...this.groups]) : null);
    if (!cx) return;
    this.prepare(cx);
    cx.notify();
  }

  // A click or Enter on a terminal's row (the `terminals` prop): Herdr shows its space and its tab
  // and focuses its pane. A click after a right press or a press that became a drag goes nowhere;
  // a key can also click.
  goTerminal(key, place) {
    const p = this.press?.key === key ? this.press : null;
    this.press = null;
    if (place === null && (p?.dragged || p?.button === "right")) return;
    if (repeated(this.last, "terminal", key, Date.now())) return;
    const tm = this.terms.find((x) => x.key === key);
    if (!tm) return;
    // The list may be a sample old: each step is taken only while what it names is still there.
    let space, pane;
    try {
      space = spaces().find((s) => s.id === tm.space);
      pane = space?.tabs?.some((t) => t.id === tm.tab) ? panes().find((p) => p.pane === tm.pane && p.tab === tm.tab) : undefined;
    } catch {
      return;
    }
    if (!space) return;
    run("space.select", { id: tm.space });
    if (!space.tabs.some((t) => t.id === tm.tab)) return;
    run("tab.select", { id: tm.tab });
    if (pane) run("pane.focus", { pane: tm.pane });
  }

  // Left and Right on a space's row: fold it or open it, and keep that (`setCollapsedGroup`).
  setGroup(space, fold, cx) {
    if (this.foldsByDefault) {
      if (this.foldSet().has(space) !== fold) this.choose(space, fold, cx);
      return;
    }
    if (this.groups.has(space) === fold) return;
    this.groups = setCollapsedGroup(this.groups, space, fold);
    keep(GROUPS_KEY, this.groups.size ? JSON.stringify([...this.groups]) : null);
    this.prepare(cx);
    cx.notify();
  }

  // A space's chevron: fold or unfold its rows (timeline.js `toggleCollapsedGroup`), and keep that
  // (a key can also click). A fold while one of its agents' rows has the keyboard moves it to the
  // space's row.
  toggleGroup(space, cx) {
    const now = Date.now();
    if (repeated(this.last, "group", space, now)) return;
    if (this.foldsByDefault) {
      this.choose(space, !this.foldSet().has(space), cx);
      return;
    }
    this.groups = toggleCollapsedGroup(this.groups, space);
    // Folding the rows that hold the keyboard hands it to the space's row.
    if (this.groups.has(space)) {
      const mine = [...(this.pic?.listed ?? []), ...this.terms].filter((it) => it.space === space);
      if (mine.some((it) => this.focus.get(it.key)?.is_focused?.())) this.groupFocus.get(space)?.focus();
    }
    keep(GROUPS_KEY, this.groups.size ? JSON.stringify([...this.groups]) : null);
    this.prepare(cx);
    cx.notify();
  }

  // The spaces folded, for laying out: those folded by hand, or with the `folded` prop
  // (timeline.js `defaultFolds`) every space but those open; and the same as a key that changes
  // when they do.
  // `copy`: a fold that later changes to the state leave as it is.
  foldSet(copy = false) {
    const own = (set) => (copy ? new Set(set) : set);
    if (!this.foldsByDefault) return own(this.groups);
    return defaultFolds({ folds: own(this.groups), opens: own(this.opens), passed: own(this.passed), current: this.here });
  }

  foldKey() {
    return this.foldsByDefault ? [[...this.groups], [...this.opens], [...this.passed], this.here] : [...this.groups];
  }

  // With the `folded` prop, the person folds (`fold` true) or opens `space` by hand (timeline.js
  // `chooseFold`), and both lists are kept; nothing else folds or opens.
  choose(space, fold, cx) {
    const next = chooseFold({ folds: this.groups, opens: this.opens }, space, fold);
    this.groups = next.folds;
    this.opens = next.opens;
    if (fold) this.passed.delete(space);
    keep(GROUPS_KEY, this.groups.size ? JSON.stringify([...this.groups]) : null);
    keep(OPENED_KEY, this.opens.size ? JSON.stringify([...this.opens]) : null);
    this.refocus();
    this.prepare(cx);
    cx.notify();
  }

  // With the `folded` prop: takes up the space Herdr shows now, when it changed. The space left
  // stays open, as passed through, while the pointer is over this copy, so no row moves under it;
  // with the pointer elsewhere it folds at once, and so does anything still passed through (should
  // a leave not have been heard). True when it changed.
  follow() {
    const now = whereNow().space;
    if (now === this.here) return false;
    if (this.over && this.here !== null) this.passed.add(this.here);
    else this.passed.clear();
    this.passed.delete(now);
    this.here = now;
    return true;
  }

  // The pointer left this copy: what was passed through folds.
  left(cx) {
    this.over = false;
    if (!this.passed.size) return;
    this.passed.clear();
    this.refocus();
    this.prepare(cx);
    cx.notify();
  }

  // Whether a point in this copy's own box (window px, as `local_position`) lies outside it.
  // The event's own box (`bounds`, window px) when it gives one, else the size last heard.
  outside(local, bounds) {
    if (!local) return false;
    if (Number.isFinite(bounds?.width) && Number.isFinite(bounds?.height) && bounds.width > 0 && bounds.height > 0) {
      return local.x < 0 || local.y < 0 || local.x >= bounds.width || local.y >= bounds.height;
    }
    if (!this.size) return false;
    const z = zoomFactor(), x = local.x / z, y = local.y / z;
    return x < 0 || y < 0 || x >= this.size.width || y >= this.size.height;
  }

  // The keyboard is never left on an agent's row whose space is folded: it moves to the space's row.
  refocus() {
    const folded = this.foldSet();
    for (const it of [...(this.pic?.listed ?? []), ...this.terms]) {
      if (!folded.has(it.space) || !this.focus.get(it.key)?.is_focused?.()) continue;
      this.groupFocus.get(it.space)?.focus();
      return;
    }
  }

  // Draws from what is held at once; a window reaching further back than the last reload
  // also reloads now, through the sampler and its busy guard (when a sample is running, the
  // next one reloads).
  switchWindow(name, cx) {
    this.setWindow(name, cx);
    this.prepare(cx);
    cx.notify();
  }

  setWindow(name, cx) {
    const now = Date.now();
    this.window = name;
    this.zoom = null;
    if (this.sampling && windowStart(name, now) < this.loadedFrom) {
      this.loadedAt = 0;
      cx.spawn((cx) => this.sample(cx));
    }
  }

  // The timeline's title: collapse or expand, and keep it (a key can also click).
  toggleTimeline(cx) {
    const now = Date.now();
    if (repeated(this.last, "toggle", "timeline", now)) return;
    this.collapsed = !this.collapsed;
    // A collapsed timeline hears no pointer: what it last heard is forgotten.
    this.pointer = null;
    this.drag = null;
    keep(COLLAPSED_KEY, this.collapsed ? "1" : null);
    this.prepare(cx);
    cx.notify();
  }

  openTab() {
    run("tab.new", { name: "herdradar", mod: "herdradar", props: { ...publicProps(this.props), view: "both", large: true } });
  }

  // The small button of a column copy showing the timeline: it opens the same mod large, in a tab.
  // Left of it, after an away, the line saying what changed (`away`), as a small pill at the
  // row's left: the quiet surface of the tab button (the selected background while the timeline
  // shows the stretch) with a 1 px outline in the border colour. Inside it two controls side by
  // side: the body (the counts in the full text colour, blocked and done in their status colours,
  // the prefix and separators muted; each part its own node, only the last cut, by the kit's
  // ellipsis) and, at the right end, the dismiss control.
  expandRow(t, away) {
    const tip = "Open in a tab";
    const line = away ? [div().id("away-pill").flex().flex_row().items_center()
      .flex_initial().min_w(0).mr_auto().overflow_hidden().h(AWAY_H).rounded_full()
      .bg(away.showing ? t.selected : t.surface).border(1).border_color(t.border)
      .child(button("away", this.awayFocus, away.tip, (cx) => this.showAway(cx), t)
        .flex_initial().min_w(0).overflow_hidden().h_full().pl(AWAY_PAD_PX - RING_PX).pr(AWAY_GAP_PX - RING_PX).rounded_full()
        .tooltip(away.tip)
        .child(div().flex().flex_row().items_center().flex_initial().min_w(0).overflow_hidden()
          .children(awayNodes(away.parts, t))))
      .child(button("away:dismiss", this.awayDismissFocus, "dismiss", (cx) => this.dismissAway(cx), t)
        .justify_center().w(AWAY_X_PX).h(AWAY_X_PX).rounded_full().tooltip("dismiss")
        .child(svg(icon("close")).size(AWAY_X_ICON_PX).flex_none().text_color(t.muted)))] : [];
    return div().id("expand").flex().flex_row().items_center().justify_end().gap(6).px(8).h(EXPAND_ROW_H).flex_none()
      .children(line)
      .children(this.props.tab ? [button("expand:tab", this.expandFocus, tip, () => this.openTab(), t)
        .px(6 - RING_PX).h(16).text_size(10).bg(t.surface).text_color(t.muted).tooltip(tip).child("tab")] : []);
  }

  render(cx) {
    const t = theme();
    const p = this.props;
    // With the `folded` prop, Herdr showing another space is heard here (render runs when Herdr's
    // focus changes); a task, after the render, takes it up and lays out again.
    if (this.foldsByDefault && !this.following && whereNow().space !== this.here && cx?.spawn) {
      this.following = true;
      // A spawned task runs at once, inside render, up to its first wait: it first waits for the
      // host (`cx.sleep(0)`), so taking up the change, moving the keyboard and the redraw it asks
      // for all happen after render, in the task's own phase.
      cx.spawn(async (cx) => {
        await cx.sleep(0);
        this.following = false;
        if (cx.phase?.() === "render" || !this.follow()) return;
        this.refocus();
        this.prepare(cx);
        cx.notify();
      });
    }
    let root = div().id("herdradar").size_full().flex().flex_col().bg(t.chrome)
      // Sizes are window px, like event positions: kept in the px the layout is written in.
      .on_size_change((px, cx) => {
        const z = zoomFactor(), size = { width: px.width / z, height: px.height / z };
        if (this.size?.width === size.width && this.size?.height === size.height) return;
        this.size = size;
        this.prepare(cx);
        cx.notify();
        this.checkMore(cx);
        this.fitBlock(cx);
      })
      // This copy's top left in the window: the pointer's window position less its position
      // in this box (the kit's types call `bounds` element-local, so it is no window position).
      // A move or a wheel over the copy is a sign of the person: only its time is stamped here,
      // for the next sample (`signs`, `shareSign`); nothing is worked out and nothing redrawn.
      .on_mouse_move((e) => {
        this.over = true;
        const p = e.position;
        if (p && (p.x !== this.signPos?.x || p.y !== this.signPos?.y)) {
          this.signPos = { x: p.x, y: p.y };
          this.signAt = Date.now();
        }
        if (e.position && e.local_position) this.origin = { x: e.position.x - e.local_position.x, y: e.position.y - e.local_position.y };
      })
      .on_scroll_wheel((_e, cx) => {
        this.signAt = Date.now();
        this.checkMore(cx);
      });
    // With the `folded` prop: the pointer's entry and exit over this copy (the kit's `on_hover`).
    // While spaces wait to fold on a leave, any move in the window outside this copy's box counts
    // as one too, should the exit not have been reported (`outside`); heard only then.
    if (this.foldsByDefault) {
      root = root.on_hover((hovered, cx) => {
        if (hovered) this.over = true;
        else this.left(cx);
      });
      if (this.over && this.passed.size) {
        root = root.on_window_mouse_move((e, cx) => {
          if (this.outside(e.local_position, e.bounds)) this.left(cx);
        });
      }
    }
    if (p.view === "card") return root.child(this.card(t));

    const width = this.size?.width ?? 360;
    const height = this.size?.height ?? 720;
    const pic = this.picture(width, height);
    this.publishOrder(pic.order, pic.listed);
    const g = this.geometry(width, height);
    if (g.status) return root.child(this.status(pic, width, height, t));
    if (g.sideBySide) {
      return root.child(div().id("large").flex().flex_row().flex_1().min_h(0)
        .child(this.radar(pic, g.side, g.offset, t))
        .child(this.timeline(pic, g.timelineW, t)));
    }
    if (g.side !== null) root = root.child(div().flex().flex_row().justify_center().flex_none().child(this.radar(pic, g.side, g.offset, t, width)));
    if (g.rowShown) root = root.child(this.expandRow(t, this.away(pic, width)));
    if (g.timelineW !== null) root = root.child(this.timeline(pic, g.timelineW, t));
    return root;
  }
}
