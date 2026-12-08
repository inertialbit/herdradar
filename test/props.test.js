import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS, normalizeProps, publicProps } from "../mods/herdradar/props.js";

test("undefined input yields the defaults", () => {
  assert.deepEqual(normalizeProps(undefined), DEFAULTS);
});

test("invalid values fall back and unknown keys are dropped", () => {
  const out = normalizeProps({ driftMinutes: "soon", view: "map", extra: 1 });
  assert.deepEqual(out, DEFAULTS);
  assert.equal("extra" in out, false);
});

test("out-of-range numbers fall back to the default", () => {
  assert.equal(normalizeProps({ driftMinutes: 0 }).driftMinutes, 30);
  assert.equal(normalizeProps({ driftMinutes: 241 }).driftMinutes, 30);
  assert.equal(normalizeProps({ historyDays: 1.5 }).historyDays, 30);
});

test("historyDays 0 is kept", () => {
  assert.equal(normalizeProps({ historyDays: 0 }).historyDays, 0);
});

test("historyDays \"forever\" is kept; any other string falls back to 30", () => {
  assert.equal(normalizeProps({ historyDays: "forever" }).historyDays, "forever");
  for (const bad of ["Forever", "always", "30", "", null, 366, -1]) assert.equal(normalizeProps({ historyDays: bad }).historyDays, 30);
});

test("valid enum values are kept", () => {
  const out = normalizeProps({ subagents: "always", labels: "off", view: "card", agent: "t1" });
  assert.equal(out.subagents, "always");
  assert.equal(out.labels, "off");
  assert.equal(out.view, "card");
});

test("view card without an agent falls back to the default view", () => {
  assert.equal(normalizeProps({ view: "card" }).view, "both");
  assert.equal(normalizeProps({ view: "card", agent: "" }).view, "both");
});

test("large and agent pass through only when valid", () => {
  assert.deepEqual(
    { l: normalizeProps({ large: true }).large, a: normalizeProps({ agent: "x" }).agent },
    { l: true, a: "x" },
  );
  const bad = normalizeProps({ large: "yes", agent: "" });
  assert.equal("large" in bad, false);
  assert.equal("agent" in bad, false);
});

test("non-object input yields the defaults", () => {
  assert.deepEqual(normalizeProps(null), DEFAULTS);
  assert.deepEqual(normalizeProps("x"), DEFAULTS);
});

test("the card's since and was pass through only when valid, and are not public props", () => {
  const ok = normalizeProps({ since: 1234, was: "blocked" });
  assert.equal(ok.since, 1234);
  assert.equal(ok.was, "blocked");
  for (const [since, was] of [[NaN, "x"], ["1234", "gone"], [Infinity, null], [null, undefined]]) {
    const bad = normalizeProps({ since, was });
    assert.equal("since" in bad, false);
    assert.equal("was" in bad, false);
  }
  assert.equal(Object.keys(DEFAULTS).length, 18);
  assert.ok(!("since" in DEFAULTS) && !("was" in DEFAULTS));
});

test("click is \"card\" (the default) or \"go\"; anything else is \"card\"", () => {
  assert.equal(DEFAULTS.click, "card");
  assert.equal(normalizeProps({ click: "go" }).click, "go");
  for (const bad of ["Go", "jump", "", null, true]) assert.equal(normalizeProps({ click: bad }).click, "card");
});

test("centerOpens is a mod name other than herdradar; anything else is unset", () => {
  assert.equal(DEFAULTS.centerOpens, null);
  for (const ok of ["my-list", "a", "0x", "a".repeat(64)]) assert.equal(normalizeProps({ centerOpens: ok }).centerOpens, ok);
  for (const bad of ["herdradar", "-list", "My-List", "my_list", "a/b", "../x", "", "a".repeat(65), 7, null]) {
    assert.equal(normalizeProps({ centerOpens: bad }).centerOpens, null, String(bad));
  }
});

test("window accepts 1h, today, 24h, 72h and 7d; anything else falls back to today", () => {
  for (const w of ["1h", "today", "24h", "72h", "7d"]) assert.equal(normalizeProps({ window: w }).window, w);
  for (const w of ["48h", "7D", "week", "", null, 72]) assert.equal(normalizeProps({ window: w }).window, "today");
});

test("publicProps keeps the public props and drops the internal ones; terminals only when on, tab and block never", () => {
  const p = normalizeProps({ view: "card", agent: "t1", since: 5, was: "blocked", large: true, window: "7d", centerOpens: "notes", block: "status" });
  const out = publicProps(p);
  assert.deepEqual(Object.keys(out), Object.keys(DEFAULTS).filter((k) => !["terminals", "newSpace", "tab", "block"].includes(k)));
  assert.equal(out.window, "7d");
  assert.equal(out.centerOpens, "notes");
  assert.equal(out.view, "card");
});

test("motion is on by default and takes only a boolean", () => {
  assert.equal(DEFAULTS.motion, true);
  assert.equal(normalizeProps({ motion: false }).motion, false);
  for (const bad of ["false", 0, null, "off"]) assert.equal(normalizeProps({ motion: bad }).motion, true, String(bad));
  assert.equal(publicProps(normalizeProps({ motion: false })).motion, false);
});

test("centerOpensSize is two whole numbers of px, 40 to 4000; anything else is [300, 420]", () => {
  assert.deepEqual(DEFAULTS.centerOpensSize, [300, 420]);
  for (const ok of [[300, 420], [40, 40], [4000, 4000], [200, 150]]) assert.deepEqual(normalizeProps({ centerOpensSize: ok }).centerOpensSize, ok);
  for (const bad of [[300], [300, 420, 1], [0, 420], [300, 39], [300, 4001], [300.5, 420], ["300", 420], "300x420", null, {}, [NaN, 420]]) {
    assert.deepEqual(normalizeProps({ centerOpensSize: bad }).centerOpensSize, [300, 420], JSON.stringify(bad));
  }
  assert.deepEqual(publicProps(normalizeProps({ centerOpensSize: [200, 150] })).centerOpensSize, [200, 150]);
});

test("folded is off by default and takes only a boolean; a copy opened large keeps it", () => {
  assert.equal(DEFAULTS.folded, false);
  assert.equal(normalizeProps({ folded: true }).folded, true);
  for (const bad of ["true", 1, null, "on"]) assert.equal(normalizeProps({ folded: bad }).folded, false, String(bad));
  assert.equal(publicProps(normalizeProps({ folded: true })).folded, true);
});

test("terminals is off by default and takes only a boolean; a copy opened large keeps it when on", () => {
  assert.equal(DEFAULTS.terminals, false);
  assert.equal(normalizeProps({ terminals: true }).terminals, true);
  for (const bad of ["true", 1, null, "on"]) assert.equal(normalizeProps({ terminals: bad }).terminals, false, String(bad));
  assert.equal(publicProps(normalizeProps({ terminals: true })).terminals, true);
  assert.equal("terminals" in publicProps(normalizeProps({})), false, "off: the props a tab is opened with are as before");
});

test("newSpace is off by default and takes only a boolean; a copy opened large keeps it when on", () => {
  assert.equal(DEFAULTS.newSpace, false);
  assert.equal(normalizeProps({ newSpace: true }).newSpace, true);
  for (const bad of ["true", 1, null, "on"]) assert.equal(normalizeProps({ newSpace: bad }).newSpace, false, String(bad));
  assert.equal(publicProps(normalizeProps({ newSpace: true })).newSpace, true);
  assert.equal("newSpace" in publicProps(normalizeProps({})), false, "off: the props a tab is opened with are as before");
});

test("block is a layout node's id; unset by default", () => {
  assert.equal(DEFAULTS.block, null);
  assert.equal(normalizeProps({ block: "status" }).block, "status");
  for (const bad of ["", 5, null, "a".repeat(65), "two words"]) assert.equal(normalizeProps({ block: bad }).block, null, String(bad));
  assert.equal("keep" in DEFAULTS || "above" in DEFAULTS, false);
});

test("RECIPE counts the public props", async () => {
  const { readFileSync } = await import("node:fs");
  const words = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
  const recipe = readFileSync(new URL("../RECIPE.md", import.meta.url), "utf8");
  const n = Object.keys(DEFAULTS).length;
  assert.match(recipe, new RegExp(`\\*\\*Props\\.\\*\\* ${words[n][0].toUpperCase()}${words[n].slice(1)},`));
  assert.match(recipe, new RegExp(`not among the ${words[n]}`));
});
