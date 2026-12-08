// A busy week of history: the work is done in slices, counted in units of
// work per stretch (slices.js `meter`), never timed.
import test from "node:test";
import assert from "node:assert/strict";
import { built } from "./harness/view.js";
import { START, withClock, busyCopy, modelOf, rowsOf, onOneGrid } from "./harness/busy-copy.js";
import { meter, SLICE, SLICE_MOST } from "../mods/herdradar/slices.js";

test("a busy week is read and worked out in slices: no stretch counts more than a slice and one piece of work", async () => {
  await withClock(START(), async (clock) => {
    for (const [window, width] of [["24h", 360], ["72h", 360], ["7d", 360], ["7d", 1600]]) {
      meter.most = 0;
      meter.rests = 0;
      const copy = await busyCopy(window, clock, { away: true, width });
      const model = modelOf(copy);
      assert.equal(rowsOf(model).length, 40, `${window}: built`);
      assert.ok(meter.most <= SLICE_MOST, `${window}: ${meter.most} units in one stretch`);
      assert.ok(meter.most > SLICE / 2 && meter.rests >= 10, `${window}: ${meter.rests} returns to the host`);
      // One grid of columns for every row, where the bars are drawn at a wider step.
      if (window === "7d") onOneGrid(copy, width, false);
      // An hour later: a sample with a reload, new lines and a new build.
      meter.most = 0;
      clock.now += 3600000;
      await copy.cx.tick();
      await built(copy);
      assert.ok(meter.most <= SLICE_MOST, `${window}, a later sample: ${meter.most} units in one stretch`);
    }
  });
});
