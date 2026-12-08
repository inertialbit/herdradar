// The words on screen (RECIPE.md "Words on screen"), one builder at a time.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  duration, rowName, dishNames, SOMEONE, waitWords, tipFor, centreTip, changeText, needText, collapsedSummary, storageNote,
  awayText, awayParts, joinParts, awayTip, stretchHead, closedTip, showingHead, backTo, statusCounts, statusLines, centreHover,
} from "../mods/herdradar/words.js";

const MIN = 60000;
const NOW = new Date(2026, 5, 10, 14, 30).getTime();
const item = (over = {}) => ({
  key: "a1", space: "sp1", spaceName: "atlas", tab: "api", app: "claude-code",
  status: "working", sub: false, parent: null, ...over,
});

test("duration reads minutes, hours and minutes, then days and hours", () => {
  assert.equal(duration(59000), "<1m");
  assert.equal(duration(12 * MIN + 5000), "12m");
  assert.equal(duration(125 * MIN), "2h 5m");
  assert.equal(duration(3 * 1440 * MIN), "3d 0h");
  assert.equal(duration((2 * 1440 + 5 * 60 + 7) * MIN), "2d 5h");
});

test("rowName is the tab, or space / tab with groupBy none", () => {
  assert.equal(rowName(item({ tab: "api" }), "space"), "api");
  assert.equal(rowName(item({ tab: "api" }), "none"), "atlas / api");
  assert.equal(SOMEONE, "another agent");
});

test("dishNames: only a name shared by different spaces keeps the prefix", () => {
  const a = item({ key: "a", space: "s1", spaceName: "atlas", tab: "web" });
  const b = item({ key: "b", space: "s2", spaceName: "ops", tab: "api" });
  const c = item({ key: "c", space: "s2", spaceName: "ops", tab: "web" });
  assert.deepEqual([...dishNames([a, b], "none")], [["a", "web"], ["b", "api"]]);
  assert.deepEqual([...dishNames([a, b, c], "none")], [["a", "atlas / web"], ["b", "api"], ["c", "ops / web"]], "cross-space twins");
  const d = item({ key: "d", space: "s1", spaceName: "atlas", tab: "web" });
  assert.deepEqual([...dishNames([a, d], "none")], [["a", "web"], ["d", "web"]], "same-space twins");
  const sub = item({ key: "s", space: "s1", spaceName: "atlas", tab: "web", sub: true });
  assert.deepEqual([...dishNames([a, sub], "none")], [["a", "web"], ["s", "web"]], "a sub-agent is no twin of its parent");
  const e = item({ key: "e", space: "s3", spaceName: "lab", tab: "web" });
  assert.deepEqual([...dishNames([a, c, e], "none")].map(([, v]) => v), ["atlas / web", "ops / web", "lab / web"], "three-way");
  assert.deepEqual([...dishNames([a, c], "space")], [["a", "web"], ["c", "web"]], "grouped, the name is the tab as before");
  assert.equal(dishNames([item({ tab: "" })], "none").get("a1"), "atlas / ");
});

test("a wait reads waiting for blocked and done, for when working or idle", () => {
  assert.equal(waitWords("blocked", NOW - 3 * 86400000, NOW), "waiting 3d 0h");
  assert.equal(waitWords("working", NOW - 125 * MIN, NOW), "for 2h 5m");
  assert.equal(waitWords("done", NOW - 1000, NOW), "waiting <1m");
  assert.equal(waitWords("idle", NOW - 12 * MIN, NOW), "for 12m");
});

test("an unknown wait has one wording for a wait and one for a status, everywhere", () => {
  assert.equal(waitWords("blocked", null, NOW), "wait unknown (began before herdradar was watching)");
  assert.equal(waitWords("done", undefined, NOW), "wait unknown (began before herdradar was watching)");
  assert.equal(waitWords("working", null, NOW), "since unknown");
  assert.equal(waitWords("idle", null, NOW), "since unknown");
});

test("a blip's hover: tab, space, status and wait, then the provider", () => {
  assert.equal(tipFor(item({ status: "blocked" }), NOW - 12 * MIN, NOW), "api · atlas · blocked · waiting 12m");
  assert.equal(tipFor(item(), null, NOW), "api · atlas · working · since unknown");
  assert.equal(tipFor(item({ status: "done", provider: "tracker" }), NOW - 5 * MIN, NOW), "api · atlas · done · waiting 5m · from tracker");
});

test("the centre's hover: open a mod, else go to the most urgent agent, else none", () => {
  const urgent = item({ status: "blocked" });
  assert.equal(centreTip("notes", urgent, NOW - 10 * MIN, NOW, "space"), "open notes");
  assert.equal(centreTip(null, urgent, NOW - 10 * MIN, NOW, "space"), "go to api · blocked · waiting 10m");
  assert.equal(centreTip(null, urgent, null, NOW, "none"), "go to atlas / api · blocked · wait unknown (began before herdradar was watching)");
  assert.equal(centreTip(null, null, null, NOW, "space"), null);
});

test("a change on the card: local HH:MM, from and to; start and gone for null", () => {
  const ts = new Date(2026, 5, 10, 9, 5).getTime();
  assert.equal(changeText({ ts, from: "working", to: "blocked" }), "09:05 working → blocked");
  assert.equal(changeText({ ts, from: null, to: "idle" }), "09:05 start → idle");
  assert.equal(changeText({ ts, from: "done", to: null }), "09:05 done → gone");
});

test("the collapsed summary counts blocked and done rows, or says All clear", () => {
  const its = (...s) => s.map((status, i) => item({ key: `k${i}`, status }));
  assert.equal(collapsedSummary(its("blocked", "working", "blocked", "done")), "2 blocked · 1 done");
  assert.equal(collapsedSummary(its("done")), "1 done");
  assert.equal(collapsedSummary(its("blocked")), "1 blocked");
  assert.equal(collapsedSummary(its("working", "idle")), "All clear");
  assert.equal(collapsedSummary([]), "All clear");
  assert.equal(needText(its("working", "idle")), "");
});

test("the storage note: nothing when all is well, else each trouble joined by ·", () => {
  const ok = { saving: true, loading: true, bad: 0, inboxLoading: true, skipped: { providers: 0, files: 0, lines: 0 } };
  assert.equal(storageNote(ok), null);
  assert.equal(storageNote({ ...ok, bad: 1 }), "1 history line skipped");
  assert.equal(
    storageNote({ saving: false, loading: false, bad: 2, inboxLoading: false, skipped: { providers: 1, files: 2, lines: 3 } }),
    "history not saving · history not loading · 2 history lines skipped · providers not loading"
      + " · 1 provider skipped · 2 provider files skipped · 3 provider lines skipped",
  );
});

// What changed while away (history.js `awayChanges`): arrays of keys per kind.
const changes = (over = {}) => ({ blocked: [], done: [], working: [], idle: [], appeared: [], gone: [], restarted: [], ...over });
// The prefixes of an away of 1h 5m and of 40m (`stretchHead`).
const AWAY = stretchHead({ left: NOW - 65 * MIN, back: NOW }, NOW);
const AWAY_40 = stretchHead({ left: NOW - 40 * MIN, back: NOW }, NOW);

test("a stretch's prefix: away and its length; a quiet one, since the clock time of its last sign", () => {
  assert.equal(AWAY, "away 1h 5m");
  assert.equal(AWAY_40, "away 40m");
  const left = new Date(2026, 5, 10, 9, 5).getTime();
  assert.equal(stretchHead({ left, back: NOW - MIN, quiet: true }, NOW), "since 09:05");
  // On an earlier local day: the short weekday too (2026-06-09 is a Tuesday).
  const night = new Date(2026, 5, 9, 23, 53).getTime();
  assert.equal(stretchHead({ left: night, back: NOW - MIN, quiet: true }, NOW), "since Tue 23:53");
  assert.equal(stretchHead({ left: night, back: night + 40 * MIN, quiet: true }, new Date(2026, 5, 9, 23, 59).getTime()), "since 23:53");
});

test("the away line: blocked, done, gone, new, restarted, handoffs; zero parts dropped; working and idle left out", () => {
  const c = changes({ blocked: ["a"], done: ["b", "c"], working: ["d"], idle: ["e"] });
  assert.equal(awayText(c, 0, AWAY), "away 1h 5m · 1 blocked · 2 done");
  assert.equal(awayText(changes({ restarted: ["a"] }), 0, AWAY_40), "away 40m · 1 restarted");
  assert.equal(awayText(changes({ gone: ["a"], appeared: ["b", "c"], done: ["d"] }), 1, AWAY), "away 1h 5m · 1 done · 1 gone · 2 new · 1 handoff");
  assert.equal(awayText(changes(), 2, AWAY), "away 1h 5m · 2 handoffs");
});

test("the away line says nothing new when only working or idle changed, or nothing did", () => {
  assert.equal(awayText(changes({ working: ["a"], idle: ["b"] }), 0, AWAY), "away 1h 5m · nothing new");
  assert.equal(awayText(changes(), 0, AWAY), "away 1h 5m · nothing new");
  assert.equal(awayText(changes(), 0, stretchHead({ left: new Date(2026, 5, 10, 10, 55).getTime(), back: NOW, quiet: true }, NOW)), "since 10:55 · nothing new");
  const earlier = stretchHead({ left: new Date(2026, 5, 8, 23, 53).getTime(), back: NOW, quiet: true }, NOW);
  assert.equal(awayText(changes(), 0, earlier), "since Mon 23:53 · nothing new");
});

test("nothing new keeps its prefix when it does not fit; the rest is cut where it is drawn", () => {
  assert.equal(awayText(changes(), 0, AWAY, (s) => s.length <= 12), "away 1h 5m · nothing new");
  assert.equal(awayText(changes(), 0, AWAY, () => false), "away 1h 5m · nothing new");
});

test("the hover after nothing new: the prefix, nothing new, show on the timeline", () => {
  const head = stretchHead({ left: new Date(2026, 5, 10, 10, 55).getTime(), back: NOW, quiet: true }, NOW);
  assert.equal(awayTip(changes({ working: ["a"] }), 0, head, (k) => k), "since 10:55 · nothing new · show on the timeline");
  assert.equal(awayTip(changes(), 0, AWAY, (k) => k), "away 1h 5m · nothing new · show on the timeline");
});

test("when the lines to compare are not there, the prefix alone: nothing new is not claimed", () => {
  const head = stretchHead({ left: new Date(2026, 5, 10, 10, 55).getTime(), back: NOW, quiet: true }, NOW);
  assert.equal(awayText(changes(), 0, head, () => true, false), "since 10:55");
  assert.equal(awayText(changes({ working: ["a"] }), 0, AWAY, () => false, false), "away 1h 5m");
  assert.equal(awayTip(changes(), 0, head, (k) => k, false), "since 10:55 · show on the timeline");
  // What was counted is still said.
  assert.equal(awayText(changes(), 2, AWAY, () => true, false), "away 1h 5m · 2 handoffs");
  assert.equal(awayTip(changes({ done: ["web"] }), 0, AWAY, (k) => k, false), "away 1h 5m · web done · show on the timeline");
});

test("the away line drops its prefix first when it does not fit", () => {
  const c = changes({ blocked: ["a"], done: ["b", "c"] });
  assert.equal(awayText(c, 0, AWAY, (s) => s.length <= 20), "1 blocked · 2 done");
  assert.equal(awayText(c, 0, AWAY, (s) => s.length <= 14), "1 blocked · …", "whole parts while they fit, then an ellipsis");
  assert.equal(awayText(c, 0, AWAY, () => false), "1 blocked · …", "not even one part fits: the first, cut where it is drawn, and the ellipsis");
  assert.equal(awayText(changes({ done: ["a"] }), 0, AWAY, () => false), "1 done", "a lone part hides nothing: no ellipsis");
});

test("the away line's parts: each with a kind for its colour, joined by the same separator", () => {
  const c = changes({ blocked: ["a"], done: ["b", "c"], gone: ["d"], appeared: ["e"], restarted: ["f"] });
  const parts = awayParts(c, 2, AWAY);
  assert.deepEqual(parts, [
    { text: "away 1h 5m", kind: "prefix" }, { text: "1 blocked", kind: "blocked" }, { text: "2 done", kind: "done" },
    { text: "1 gone", kind: "plain" }, { text: "1 new", kind: "plain" }, { text: "1 restarted", kind: "plain" },
    { text: "2 handoffs", kind: "plain" },
  ]);
  assert.equal(joinParts(parts), "away 1h 5m · 1 blocked · 2 done · 1 gone · 1 new · 1 restarted · 2 handoffs");
  assert.deepEqual(awayParts(changes(), 0, AWAY), [{ text: "away 1h 5m", kind: "prefix" }, { text: "nothing new", kind: "plain" }]);
  const quiet = stretchHead({ left: new Date(2026, 5, 10, 10, 55).getTime(), back: NOW, quiet: true }, NOW);
  assert.deepEqual(awayParts(changes({ done: ["a"] }), 0, quiet), [{ text: "since 10:55", kind: "prefix" }, { text: "1 done", kind: "done" }]);
  assert.deepEqual(awayParts(changes(), 0, quiet, () => true, false), [{ text: "since 10:55", kind: "prefix" }], "the prefix alone");
  assert.deepEqual(awayParts(changes(), 0, quiet, () => false, false), [{ text: "since 10:55", kind: "prefix" }], "never dropped alone");
  assert.deepEqual(awayParts(changes(), 0, AWAY, () => false), [{ text: "away 1h 5m", kind: "prefix" }, { text: "nothing new", kind: "plain" }]);
});

test("a long away line keeps whole parts in order while they fit, then ends with an ellipsis", () => {
  const c = changes({ blocked: ["a"], done: ["b"], gone: ["d"], appeared: ["e"] });
  const fits = (s) => s.length <= 22;
  const parts = awayParts(c, 0, AWAY, fits);
  assert.deepEqual(parts, [{ text: "1 blocked", kind: "blocked" }, { text: "1 done", kind: "done" }, { text: "…", kind: "more" }]);
  assert.equal(joinParts(parts), "1 blocked · 1 done · …");
  assert.ok(fits(joinParts(parts)));
  // Every part fits: no ellipsis.
  assert.equal(awayText(c, 0, AWAY, (s) => s.length <= 35), "1 blocked · 1 done · 1 gone · 1 new");
});

test("the away hover names the agents, most urgent kind first, at most 6, then how many more", () => {
  const name = (k) => k;
  const c = changes({ done: ["web", "docs"], blocked: ["api"], working: ["lint"] });
  assert.equal(awayTip(c, 0, AWAY, name), "away 1h 5m · api blocked · web done · docs done · show on the timeline");
  const many = changes({ blocked: ["a", "b"], done: ["c", "d"], gone: ["e"], appeared: ["f", "g"], restarted: ["h"] });
  assert.equal(awayTip(many, 2, AWAY, name),
    "away 1h 5m · a blocked · b blocked · c done · d done · e gone · f new · and 2 more · 2 handoffs · show on the timeline");
  assert.equal(awayTip(changes({ restarted: ["h"] }), 1, AWAY_40, (k) => `x ${k}`), "away 40m · x h restarted · 1 handoff · show on the timeline");
});

test("a quiet stretch's line and hover: since, then the same counts and names", () => {
  const head = stretchHead({ left: new Date(2026, 5, 10, 9, 5).getTime(), back: NOW, quiet: true }, NOW);
  const c = changes({ done: ["web", "docs"] });
  assert.equal(awayText(c, 0, head), "since 09:05 · 2 done");
  assert.equal(awayText(c, 0, head, (s) => s.length <= 10), "2 done");
  assert.equal(awayTip(c, 0, head, (k) => k), "since 09:05 · web done · docs done · show on the timeline");
  assert.equal(awayText(changes({ working: ["a"] }), 0, head), "since 09:05 · nothing new");
});

test("the prefix while the timeline shows the stretch: its start and end on the local clock", () => {
  const left = new Date(2026, 5, 10, 13, 25).getTime(), back = new Date(2026, 5, 10, 14, 30).getTime();
  assert.equal(showingHead({ left, back }, NOW), "showing 13:25–14:30");
  assert.equal(showingHead({ left, back, quiet: true }, NOW), "showing 13:25–14:30", "a quiet stretch reads the same");
  // A start on an earlier local day carries its short weekday (2026-06-09 is a Tuesday).
  const night = new Date(2026, 5, 9, 23, 53).getTime();
  assert.equal(showingHead({ left: night, back: new Date(2026, 5, 10, 0, 40).getTime() }, NOW), "showing Tue 23:53–00:40");
  assert.equal(showingHead({ left: night, back: night + 40 * MIN }, new Date(2026, 5, 9, 23, 59).getTime()), "showing 23:53–00:33");
});

test("the way back names the window it returns to", () => {
  assert.equal(backTo("1h"), "back to 1 h");
  assert.equal(backTo("today"), "back to today");
  assert.equal(backTo("24h"), "back to 24 h");
  assert.equal(backTo("72h"), "back to 72 h");
  assert.equal(backTo("7d"), "back to 7 d");
});

test("the hover while showing ends with the way back; the counts and names are the same", () => {
  const left = new Date(2026, 5, 10, 13, 25).getTime(), back = new Date(2026, 5, 10, 14, 30).getTime();
  const head = showingHead({ left, back }, NOW);
  const c = changes({ blocked: ["api"], done: ["web"] });
  assert.equal(awayTip(c, 0, head, (k) => k, true, backTo("today")), "showing 13:25–14:30 · api blocked · web done · back to today");
  assert.equal(awayTip(changes(), 0, head, (k) => k, true, backTo("1h")), "showing 13:25–14:30 · nothing new · back to 1 h");
  assert.equal(awayText(c, 0, head), "showing 13:25–14:30 · 1 blocked · 1 done");
  assert.equal(awayTip(c, 0, AWAY, (k) => k), "away 1h 5m · api blocked · web done · show on the timeline", "resting: as before");
});

test("a showing line too wide for its row gives its span up first, keeping the word showing", () => {
  const left = new Date(2026, 5, 10, 13, 25).getTime(), back = new Date(2026, 5, 10, 14, 30).getTime();
  const head = showingHead({ left, back }, NOW);
  const c = changes({ blocked: ["a"], done: ["b", "c"] });
  const fits = (n) => (s) => s.length <= n;
  assert.equal(awayText(c, 0, head, fits(60), true, "showing"), "showing 13:25–14:30 · 1 blocked · 2 done");
  assert.equal(awayText(c, 0, head, fits(30), true, "showing"), "showing · 1 blocked · 2 done");
  assert.equal(awayText(c, 0, head, fits(20), true, "showing"), "1 blocked · 2 done", "then no prefix, as before");
  assert.equal(awayText(changes(), 0, head, fits(30), true, "showing"), "showing · nothing new");
  assert.equal(awayText(changes(), 0, head, fits(40), true, "showing"), "showing 13:25–14:30 · nothing new");
  assert.equal(awayText(changes(), 0, head, () => false, true, "showing"), "showing · nothing new", "never dropped: cut where drawn");
  assert.equal(awayText(changes(), 0, head, fits(10), false, "showing"), "showing", "the prefix alone, short");
  assert.equal(awayText(changes(), 0, head, fits(30), false, "showing"), "showing 13:25–14:30");
  // Resting lines have no short form: as before.
  assert.equal(awayText(c, 0, AWAY, fits(20)), "1 blocked · 2 done");
  assert.equal(awayText(changes(), 0, AWAY, () => false), "away 1h 5m · nothing new");
});

test("closedTip: the name, then how long ago it closed", () => {
  assert.equal(closedTip("web", 10 * MIN), "web · closed 10m ago");
  assert.equal(closedTip("atlas / web", 26 * 60 * MIN), "atlas / web · closed 1d 2h ago");
});

test("statusCounts is the one count of who needs you: the centre, the summaries and the status header read it", () => {
  const its = (...s) => s.map((status, i) => item({ key: `k${i}`, status }));
  assert.deepEqual(statusCounts(its("blocked", "done", "done", "working", "idle", "idle")), { blocked: 1, done: 2, working: 1, idle: 2 });
  assert.equal(needText(its("blocked", "done", "done")), "1 blocked · 2 done");
});

test("statusLines: one waiting count, the split in status colours, and who is next; at rest All clear and the herd muted", () => {
  const its = [item({ key: "a", status: "blocked", tab: "api", spaceName: "atlas" }), item({ key: "b", status: "done" }), item({ key: "c", status: "working" })];
  const busy = statusLines(its, its[0], NOW - 14 * MIN, NOW);
  assert.equal(busy.headline, "2 waiting on you");
  assert.deepEqual(busy.split, [{ text: "1 blocked", kind: "blocked" }, { text: "1 done", kind: "done" }]);
  assert.deepEqual(busy.next, { agent: "api", place: "atlas · 14m", space: "atlas", wait: "14m" });
  assert.deepEqual(statusLines(its, its[0], null, NOW).next, { agent: "api", place: "atlas", space: "atlas", wait: null }, "an unknown wait is left out");
  assert.deepEqual(statusLines([its[1]], its[1], NOW, NOW).split, [{ text: "1 done", kind: "done" }], "zero parts dropped");
  const rest = statusLines([item({ key: "c", status: "working" }), item({ key: "d", status: "idle" }), item({ key: "e", status: "working" })], null, null, NOW);
  assert.deepEqual(rest, { headline: "All clear", split: [{ text: "2 working", kind: "muted" }, { text: "1 idle", kind: "muted" }], next: null });
  assert.deepEqual(statusLines([], null, null, NOW), { headline: "All clear", split: [], next: null });
});

test("centreHover: who needs you, interrupt, then what a press does", () => {
  const its = [item({ key: "a", status: "blocked" })];
  assert.equal(centreHover(its, true, "go to api · blocked · waiting 2m"), "1 blocked · interrupt · go to api · blocked · waiting 2m");
  assert.equal(centreHover([], false, null), "");
});

test("underSpace: a name that begins with its space's name and a separator shows the rest; otherwise whole", async () => {
  const { underSpace } = await import("../mods/herdradar/words.js");
  const one = (space, name) => underSpace(space, [name])[0];
  assert.equal(one("atlas", "atlas-api"), "api");
  assert.equal(one("atlas", "Atlas / web"), "web");
  assert.equal(one("Atlas", "atlas_docs"), "docs");
  assert.equal(one("atlas", "atlas: ops"), "ops");
  assert.equal(one("atlas", "atlas.web"), "web");
  assert.equal(one("atlas", "atlas · web"), "web");
  assert.equal(one("atlas", "atlas -- api"), "api", "several separators");
  assert.equal(one("atlas", "atlasapi"), "atlasapi", "no separator");
  assert.equal(one("atlas", "atlas"), "atlas", "the space's own name");
  assert.equal(one("atlas", "atlas - "), "atlas - ", "nothing would be left");
  assert.equal(one("atlas", "orchard-api"), "orchard-api");
  assert.equal(one("", "atlas-api"), "atlas-api", "no space name");
  // Two that would read the same and did not before stay whole; two alike before stay alike.
  assert.deepEqual(underSpace("atlas", ["atlas-api", "api", "atlas-web"]), ["atlas-api", "api", "web"]);
  assert.deepEqual(underSpace("atlas", ["atlas-api", "atlas/api"]), ["atlas-api", "atlas/api"]);
  assert.deepEqual(underSpace("atlas", ["atlas-api", "atlas-api"]), ["api", "api"]);
});
