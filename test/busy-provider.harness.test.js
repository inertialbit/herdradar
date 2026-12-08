// A busy week of history with a busy provider: the work is done in slices, counted in units of
// work per stretch (slices.js `meter`), never timed; and what was read before and has not
// changed is not worked on again.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { built } from "./harness/view.js";
import { host } from "./harness/herdr.js";
import { START, withClock, busyCopy, modelOf, rowsOf, providerInSlices } from "./harness/busy-copy.js";
import { meter, SLICE_MOST } from "../mods/herdradar/slices.js";

test("a busy provider is read, laid over the bars and drawn in slices too: no stretch counts more than a slice and one piece of work", async () => {
  await withClock(START(), async (clock) => {
    for (const [window, width] of [["24h", 360], ["7d", 1600]]) await providerInSlices(clock, window, width, 1);
  });
});

// ---- what has not changed is not worked on again ----

test("reloads that find every file as it was parse nothing, go through no event and build nothing; a line more is read in", async () => {
  await withClock(START(), async (clock) => {
    const copy = await busyCopy("7d", clock, { provider: { perDay: 30000 } });
    const { view } = copy;
    const rows = JSON.stringify(rowsOf(modelOf(copy)));
    const { tracks, timeline } = view.facts;
    const { lines, trackProviders, covers, built: builds, loadedAt } = view;
    // Eight samples, 40 s: the history and the inbox are read again (every 15 s).
    meter.most = 0;
    for (let i = 0; i < 8; i++) {
      clock.now += 5000;
      await copy.cx.tick();
      await built(copy);
      copy.render();
    }
    assert.ok(view.loadedAt >= loadedAt + 30000, "reloads ran");
    assert.equal(meter.most, 0, "no unit of work counted: no line parsed, no event gone through");
    assert.deepEqual([view.lines === lines, view.trackProviders === trackProviders, view.covers === covers], [true, true, true], "what is held is what was held");
    assert.deepEqual([view.built, view.facts.tracks === tracks, view.facts.timeline === timeline], [builds, true, true], "nothing built");
    assert.equal(JSON.stringify(rowsOf(modelOf(copy))), rows, "the same timeline is drawn");
    // The provider writes one line more: it is read in and the tracks are built again.
    const dir = `${host.io.root}/mods/herdradar/.inbox/tracker`;
    const last = fs.readdirSync(dir).filter((name) => name.endsWith(".jsonl")).sort().at(-1);
    fs.appendFileSync(`${dir}/${last}`, `${JSON.stringify({ v: 1, id: "one-more", ts: clock.now, kind: "work", agent: host.agents[0].address, area: "api" })}\n`);
    const rev = view.tracksRev;
    clock.now += 15000;
    await copy.cx.tick();
    await built(copy);
    assert.equal(view.trackProviders[0].events.length, 30001);
    assert.equal(view.tracksRev, rev + 1);
    assert.notEqual(view.facts.tracks, tracks);
    assert.ok(meter.most > 0 && meter.most <= SLICE_MOST, `${meter.most} units in one stretch`);
  });
});
