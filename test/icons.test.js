// The icon set: every name icons.js lists is a file on disk and every file is listed; each
// file is a plain one-colour 16 x 16 drawing with nothing but shapes in it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { ICON_NAMES, STATUS_ICON, SUB_ICON, icon, statusIcon } from "../mods/herdradar/icons.js";

const DIR = new URL("../mods/herdradar/icons/", import.meta.url);

test("the icon list matches the files on disk", () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".svg")).map((f) => f.slice(0, -4)).sort();
  assert.deepEqual([...ICON_NAMES].sort(), files);
  for (const n of ICON_NAMES) assert.equal(icon(n), `mods/herdradar/icons/${n}.svg`);
});

test("the set is nine icons", () => {
  assert.equal(ICON_NAMES.length, 9);
});

test("each status and a pane-less sub-agent has its own icon", () => {
  assert.deepEqual({ ...STATUS_ICON, sub: SUB_ICON },
    { blocked: "agent-blocked", done: "agent-done", working: "agent-working", idle: "agent-idle", sub: "agent-sub" });
  for (const n of [...Object.values(STATUS_ICON), SUB_ICON]) assert.ok(ICON_NAMES.includes(n), n);
});

test("every icon file is a plain 16 x 16 drawing in one colour", () => {
  for (const n of ICON_NAMES) {
    const text = fs.readFileSync(new URL(`${n}.svg`, DIR), "utf8");
    assert.match(text, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 16 16"/, n);
    assert.doesNotMatch(text, /<!--|\bid=|<metadata|<title|<desc|<mask|<defs|opacity|inkscape|sodipodi|data-/i, n);
    const colours = new Set([...text.matchAll(/(?:fill|stroke)="(#[0-9a-fA-F]+|currentColor)"/g)].map((m) => m[1]));
    assert.deepEqual([...colours], ["#000"], n);
  }
});

test("a status the set has no icon for takes idle's icon; a sub-agent always takes its own", () => {
  assert.equal(statusIcon({ status: "unknown", sub: false }), "agent-idle");
  assert.equal(statusIcon({ status: "idle", sub: true }), "agent-sub");
});
