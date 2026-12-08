// A copy of the mod over a busy week of history (busy-history.js), for the tests that count
// what it costs.
import assert from "node:assert/strict";
import { SENTINELS, mount, built } from "./view.js";
import { host } from "./herdr.js";
import * as kit from "./gpui-kit.js";
import { seedBusy, seedProvider } from "./busy-history.js";
import { groupEdges } from "../../mods/herdradar/timeline.js";
import { meter, SLICE_MOST } from "../../mods/herdradar/slices.js";

// After the kit's stand-in is in place (view.js), which the module draws with.
const { columnsFor } = await import("../../mods/herdradar/draw-timeline.js");

// A start one second past a 28-minute boundary: a whole minute, and a whole step of the 24 h and
// 7 d timelines in a 360 px column (4 and 28 minutes), so a sample 5 s later is inside all of them.
// The boundary nearest to noon (UTC) of the day the run starts, whatever the hour: today's file
// then holds half a busy day, as the tests that read it again count on, at any hour of the run.
// Worked out once, so every test, in whichever file, seeds the same lines (worked out once, `seedBusy`).
const DAY_MS = 86400000;
const START_AT = Math.floor((Math.floor(Date.now() / DAY_MS) * DAY_MS + DAY_MS / 2) / 1680000) * 1680000 + 1000;
export const START = () => START_AT;

// Runs `body` with Date.now() reading `clock.now`, restored afterwards.
export async function withClock(start, body) {
  const real = Date.now;
  const clock = { now: start };
  Date.now = () => clock.now;
  try {
    await body(clock);
  } finally {
    Date.now = real;
  }
}

export async function busyCopy(window, clock, { away = false, provider = null, width = 360, props = {} } = {}) {
  host.reset();
  host.theme = { ...SENTINELS };
  // An away line from a moment ago, for an hour: its counts come from the history too.
  if (away) host.storage.set("herdradar.away.strip", JSON.stringify({ left: clock.now - 3600000, back: clock.now - 1000 }));
  const n = await seedBusy({ now: clock.now });
  assert.ok(n > 40000 && n < 46000, `${n} lines`);
  if (provider) seedProvider({ now: clock.now, ...provider });
  const copy = await mount({ view: "both", window, motion: false, ...props });
  kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width, height: 820 }, copy.cx);
  await copy.cx.tick();
  await built(copy);
  return copy;
}

// The timeline's model as the last render drew it.
export const modelOf = (copy) => {
  copy.render();
  return [...copy.view.pic.parts].find(([k]) => k.startsWith("timeline:"))[1];
};
export const rowsOf = (model) => model.groups.flatMap((g) => g.rows);

// At a wider step every row's bars and strips, live and closed, lie on one grid of columns
// (timeline.js `groupEdges`) and the column at now; only where a closed agent went is off it.
export function onOneGrid(copy, width, activity) {
  const model = modelOf(copy);
  const rows = rowsOf(model);
  const cols = columnsFor(model.heads ?? rows, width, false).trackW;
  const on = (grid, x) => grid.some((e) => Math.abs(e - x * cols) < 1e-6);
  assert.ok(model.step > 1, `the bars are drawn at a wider step (${model.step})`);
  const grid = [...groupEdges(cols, model.step), cols - 1];
  let bars = 0;
  for (const r of rows) {
    r.drawn.forEach((b, i) => {
      assert.ok(on(grid, b.x0), `${r.key}: a bar begins at ${b.x0 * cols}, off the grid of step ${model.step}`);
      assert.ok(on(grid, b.x1) || (r.closed && i === r.drawn.length - 1), `${r.key}: a bar ends at ${b.x1 * cols}, off the grid of step ${model.step}`);
      bars++;
    });
  }
  assert.ok(bars > rows.length && rows.some((r) => r.closed && r.drawn.length), "bars on live and closed rows");
  if (!activity) return;
  assert.ok(model.activityStep > 1);
  const lanes = groupEdges(cols, model.activityStep);
  for (const r of rows) for (const lane of r.lanes) for (const sp of lane.spans) assert.ok(on(lanes, sp.x0) && on(lanes, sp.x1), `${r.key}: a strip from ${sp.x0 * cols} to ${sp.x1 * cols}`);
}

// A busy provider beside the busy week, `days` of its lines: its first load and build, and a
// later sample, count no more than a slice and one piece of work in any stretch.
export async function providerInSlices(clock, window, width, days) {
  meter.most = 0;
  meter.rests = 0;
  const copy = await busyCopy(window, clock, { provider: { perDay: 30000, days }, width });
  const { view } = copy;
  assert.equal(view.trackProviders[0].events.length, 30000 * days, "every line of the provider was read");
  const model = modelOf(copy);
  const rows = rowsOf(model);
  assert.equal(rows.length, 40, `${window} at ${width}: built`);
  assert.ok(model.activityStep > 1, "its activity is drawn in wider steps");
  assert.ok(rows.some((r) => r.lanes.length) && rows.some((r) => r.clashes.length) && rows.some((r) => r.handoffs.length) && rows.some((r) => r.messages.length));
  assert.ok(view.pic.items.some((it) => it.provider === "tracker"), "the provider's states are over Herdr's");
  assert.ok(meter.most <= SLICE_MOST, `${window} at ${width}: ${meter.most} units in one stretch`);
  assert.ok(meter.rests >= 40, `${meter.rests} returns to the host`);
  // One grid of columns for every row's bars, and one for the activity.
  onOneGrid(copy, width, true);
  // A later sample: an unchanged inbox is told by its signature.
  const tracks = view.tracksRev;
  meter.most = 0;
  clock.now += 20000;
  await copy.cx.tick();
  await built(copy);
  assert.equal(view.tracksRev, tracks, "the same inbox");
  assert.ok(meter.most <= SLICE_MOST, `${window} at ${width}, a later sample: ${meter.most} units in one stretch`);
}
