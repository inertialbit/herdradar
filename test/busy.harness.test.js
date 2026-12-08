// A busy week of history: what a render costs. The host abandons a render that runs too long, so
// render only builds elements, their count does not grow with the bars, and everything worked out
// from the history is worked out once per change, outside render. The host also abandons any
// other stretch of script that runs too long, so that work is done in slices: counted here in
// units of work per stretch (slices.js `meter`), never timed.
import test from "node:test";
import assert from "node:assert/strict";
import { SENTINELS, mount, built } from "./harness/view.js";
import { host } from "./harness/herdr.js";
import * as kit from "./harness/gpui-kit.js";
import { START, withClock, busyCopy, modelOf, rowsOf } from "./harness/busy-copy.js";
import { unitsOf, barsOf, boxesOf } from "./harness/bars.js";
import { RECT_LIMIT, COARSE_STEP, drawUnits, windowStart } from "../mods/herdradar/timeline.js";
import { meter, SLICE, SLICE_MOST, SMALL_SLICE } from "../mods/herdradar/slices.js";

const { default: Herdradar } = await import("../mods/herdradar/main.js");

// Stops the copy's builds at their returns to the host, while its samples run on, until open().
function gateBuilds(copy) {
  const gate = { shut: true, waiting: [] };
  const drive = copy.view.drive;
  const sleep = () => {
    if (!gate.shut) return Promise.resolve();
    kit.taskContext.getStore()?.park();
    return new Promise((resolve) => gate.waiting.push(resolve));
  };
  copy.view.drive = function (cx, me) {
    return drive.call(this, new Proxy(cx, { get: (target, name) => (name === "sleep" ? sleep : target[name]) }), me);
  };
  gate.open = () => {
    gate.shut = false;
    for (const resolve of gate.waiting.splice(0)) resolve();
  };
  return gate;
}
// A click on a window button, heard with the copy's own context.
const pick = (copy, window) => kit.handlerOf(kit.byId(copy.render(), `window:${window}`), "on_click")({}, copy.cx);

test("a busy week in the 24h, 72h and 7d windows draws within the drawing limit, every row shown", async () => {
  await withClock(START(), async (clock) => {
    const copy = await busyCopy("24h", clock);
    for (const window of ["24h", "72h", "7d"]) {
      if (window !== "24h") {
        pick(copy, window);
        await copy.cx.tick();
        await built(copy);
      }
      const tree = copy.render();
      assert.equal(copy.view.window, window);
      const rows = kit.all(tree).filter((n) => /^row:/.test(kit.idOf(n) ?? ""));
      assert.equal(rows.length, 12 + 28, `${window}: every live and closed agent has its row`);
      // What the rows' tracks draw, counted from the elements built, in rectangle units.
      const units = rows.reduce((n, r) => n + unitsOf(tree, kit.idOf(r).slice(4)), 0);
      assert.ok(units <= RECT_LIMIT, `${window}: ${units} units`);
      const model = [...copy.view.pic.parts].find(([k]) => k.startsWith("timeline:"))[1];
      assert.equal(units, boxesOf(model), `${window}: what is drawn is what the model holds`);
      assert.ok(units <= drawUnits(model), `${window}: never more than the model's count`);
      assert.ok(model.step > 1, `${window}: drawn in wider steps`);
      assert.equal(model.layouts, 40, `${window}: each row laid out from its segments once`);
      // At this step too, every bar's edges are on whole px and each starts where the last ends.
      for (const r of rows) {
        const bars = barsOf(tree, kit.idOf(r).slice(4));
        assert.ok(bars.every((b) => Number.isInteger(b.x0) && Number.isInteger(b.x1)), `${window}: whole px`);
        // A blocked or done bar reaching now is drawn at least 3 px wide, over the ends of the
        // ones before (the column at now is one px of its own); the rest meet end to end.
        const end = Math.max(...bars.map((b) => b.x1));
        const cur = bars.find((b) => b.x1 === end && b.h === 10 && ["blocked", "done"].includes(b.status) && b.x1 - b.x0 === 3);
        const chain = bars.filter((b) => b !== cur);
        for (let i = 1; i < chain.length; i++) {
          assert.ok(chain[i].x0 === chain[i - 1].x1, `${window} ${kit.idOf(r)}: no gap, no overlap at ${chain[i].x0}`);
        }
        if (cur) assert.ok(chain.at(-1).x1 >= cur.x0 && chain.at(-1).x1 < end, `${window} ${kit.idOf(r)}: the bar at now lies over the end of the ones before`);
      }
      const count = kit.all(tree).length;
      assert.ok(count < RECT_LIMIT + 600, `${window}: ${count} elements`);
    }
  });
});

// The View's methods that work something out from the history lines.
const DERIVED = ["historySince", "stitched", "timelineModel", "awayFacts", "awayLine"];

test("unchanged samples, a reload among them, and the renders after them work out nothing from the history", async () => {
  await withClock(START(), async (clock) => {
    const copy = await busyCopy("7d", clock, { away: true });
    const first = copy.render();
    assert.match(kit.texts(kit.byId(first, "away")).join(""), /blocked|done|working|idle|gone|new|nothing new/, "the away line counts");
    const calls = Object.fromEntries(DERIVED.map((m) => [m, 0]));
    const originals = DERIVED.map((m) => [m, Herdradar.prototype[m]]);
    try {
      for (const [m, f] of originals) {
        assert.equal(typeof f, "function", m);
        Herdradar.prototype[m] = function (...args) {
          calls[m]++;
          return f.apply(this, args);
        };
      }
      // Four samples, 20 s: the history and the inbox are read again (every 15 s) and bring the
      // same lines.
      const loaded = copy.view.loadedAt;
      for (let i = 0; i < 4; i++) {
        clock.now += 5000;
        await copy.cx.tick();
        copy.render();
      }
      assert.ok(copy.view.loadedAt > loaded, "a reload ran");
      assert.deepEqual(calls, Object.fromEntries(DERIVED.map((m) => [m, 0])));
      // A change of window works the timeline out again, once, outside render.
      pick(copy, "24h");
      const once = calls.timelineModel;
      assert.equal(once, 1);
      await built(copy);
      copy.render();
      assert.equal(calls.timelineModel, once, "the build and the render after it reuse it");
    } finally {
      for (const [m, f] of originals) Herdradar.prototype[m] = f;
    }
  });
});

test("the clock moving on works the timeline out again once a column's time has passed, not every sample", async () => {
  await withClock(START(), async (clock) => {
    const copy = await busyCopy("24h", clock);
    copy.render();
    const f = Herdradar.prototype.timelineModel;
    let calls = 0;
    Herdradar.prototype.timelineModel = function (...args) {
      calls++;
      return f.apply(this, args);
    };
    try {
      clock.now += 5000;
      await copy.cx.tick();
      assert.equal(calls, 0, "5 s is less than a column of 24 h");
      clock.now += 10 * 60000;
      await copy.cx.tick();
      assert.equal(calls, 1, "ten minutes later the now edge has moved");
    } finally {
      Herdradar.prototype.timelineModel = f;
    }
  });
});

test("while the first build for a window runs the timeline is drawn as before any history was read; a build replaced never shows", async () => {
  await withClock(START(), async (clock) => {
    const copy = await busyCopy("24h", clock);
    const day = modelOf(copy);
    assert.equal(rowsOf(day).length, 40);
    // Every return to the host now waits: builds stay unfinished.
    copy.cx.hold();
    const shown = [];
    const note = () => shown.push(copy.view.facts.timeline.window);
    pick(copy, "72h");
    await copy.cx.settle();
    note();
    assert.ok(copy.view.job, "the build for 72 h is running");
    const waiting = modelOf(copy);
    assert.equal(waiting.from, windowStart("72h", clock.now), "the window picked");
    assert.deepEqual(rowsOf(waiting).map((r) => r.bars.map((b) => b.status)), Array.from({ length: 12 }, () => ["gap"]), "live rows, nothing recorded");
    assert.equal(kit.texts(kit.byId(copy.render(), "window:72h")).join(""), "72 h");
    // Another window before it ends: the 72 h build is dropped, one build runs.
    const dropped = copy.view.job;
    pick(copy, "7d");
    await copy.cx.settle();
    note();
    assert.ok(copy.view.job && copy.view.job !== dropped);
    assert.equal(modelOf(copy).from, windowStart("7d", clock.now));
    assert.equal(rowsOf(modelOf(copy)).length, 12, "still as before any history was read");
    copy.cx.release();
    await built(copy);
    note();
    const week = modelOf(copy);
    assert.equal(week.from, windowStart("7d", clock.now));
    assert.equal(rowsOf(week).length, 40, "the finished build is drawn");
    assert.deepEqual(shown, ["24h", "24h", "7d"], "nothing built for 72 h was ever swapped in");
    assert.equal(dropped.steps.next().done, false, "the dropped build never ran to its end");
  });
});

test("samples that come while a build runs start no other; what they changed is built when it ends", async () => {
  await withClock(START(), async (clock) => {
    const copy = await busyCopy("24h", clock);
    const f = Herdradar.prototype.build;
    let calls = 0;
    Herdradar.prototype.build = function (...args) {
      calls++;
      return f.apply(this, args);
    };
    try {
      const gate = gateBuilds(copy);
      clock.now += 9 * 60000;
      await copy.cx.tick();
      const job = copy.view.job;
      assert.ok(job && calls === 1, "nine minutes later a build runs");
      const before = modelOf(copy);
      for (let i = 0; i < 2; i++) {
        clock.now += 6 * 60000;
        await copy.cx.tick();
        assert.equal(copy.view.job, job, "the same build");
      }
      assert.equal(calls, 1, "no other started");
      assert.equal(modelOf(copy), before, "the last finished picture is drawn meanwhile");
      gate.open();
      await built(copy);
      assert.equal(calls, 2, "one more build for what changed meanwhile, not two");
      assert.equal(modelOf(copy).to, clock.now);
    } finally {
      Herdradar.prototype.build = f;
    }
  });
});

// Samples, 5 s apart.
async function ticks(copy, clock, n) {
  for (let i = 0; i < n; i++) {
    clock.now += 5000;
    await copy.cx.tick();
  }
}
const noteOf = (copy) => kit.texts(kit.byId(copy.render(), "timeline-note") ?? kit.div()).join("");

// A busy copy on 24 h, then 7 d picked under a host that abandons any stretch counting more than
// `limit` units; `builds` lists the level each build was started at.
async function abandoning(clock, limit, body) {
  const copy = await busyCopy("24h", clock);
  const f = Herdradar.prototype.build;
  const builds = [];
  Herdradar.prototype.build = function (...args) {
    builds.push(this.level);
    return f.apply(this, args);
  };
  try {
    copy.cx.limit = limit;
    pick(copy, "7d");
    await copy.cx.settle();
    await body(copy, builds);
  } finally {
    Herdradar.prototype.build = f;
  }
}

test("a sample and a build the host abandoned are not started again as they were: the work goes on in smaller slices, ends, and later goes back to full ones", async () => {
  await withClock(START(), async (clock) => {
    await abandoning(clock, SLICE / 2, async (copy, builds) => {
      const { view } = copy;
      assert.deepEqual([view.level, view.slice(), builds], [0, SLICE, [0]]);
      assert.ok(view.busy && view.job, "the 7 d reload and the build both stopped where the host left them");
      assert.equal(rowsOf(modelOf(copy)).length, 12, "meanwhile: as before any history was read");
      await ticks(copy, clock, 1);
      assert.deepEqual([view.level, view.slice()], [1, SMALL_SLICE], "the next sample gives them up, and goes on in smaller slices");
      await built(copy);
      const week = modelOf(copy);
      assert.deepEqual([week.from, rowsOf(week).length, week.layouts], [windowStart("7d", clock.now), 40, 40], "built in full");
      // Not the coarse view: laid out in full, at whatever step fits.
      assert.ok(week.step < COARSE_STEP, `step ${week.step}`);
      assert.equal(noteOf(copy), "");
      await ticks(copy, clock, 4);
      await built(copy);
      assert.equal(view.level, 1);
      assert.deepEqual(builds.filter((level) => level === 0), [0], "no build in full slices again so soon");
      // Minutes later, with builds ended at this level, full slices are tried again: once.
      copy.cx.limit = Infinity;
      for (let i = 0; i < 4 && view.level; i++) {
        clock.now += 6 * 60000;
        await copy.cx.tick();
        await built(copy);
      }
      assert.deepEqual([view.level, view.slice()], [0, SLICE], "back in full slices");
      clock.now += 6 * 60000;
      await copy.cx.tick();
      await built(copy);
      assert.equal(rowsOf(modelOf(copy)).length, 40);
      assert.equal(view.level, 0);
    });
  });
});

test("work abandoned in smaller slices too goes on in the smallest, with the timeline drawn coarsely and a note", async () => {
  await withClock(START(), async (clock) => {
    await abandoning(clock, SMALL_SLICE - 100, async (copy, builds) => {
      const { view } = copy;
      await ticks(copy, clock, 1);
      assert.equal(view.level, 1);
      assert.equal(noteOf(copy), "");
      await ticks(copy, clock, 1);
      assert.equal(view.level, 2);
      await built(copy);
      const coarse = modelOf(copy);
      assert.deepEqual([coarse.step, coarse.layouts, coarse.from], [COARSE_STEP, 0, windowStart("7d", clock.now)]);
      assert.equal(rowsOf(coarse).length, 40, "every row, at one wide step");
      assert.ok(rowsOf(coarse).every((r) => r.lanes.length === 0 && r.bars.length <= 40 && r.drawn === undefined));
      assert.match(noteOf(copy), /history very large: timeline drawn coarsely/);
      // It stays coarse meanwhile: another window, later samples.
      pick(copy, "72h");
      await ticks(copy, clock, 3);
      await built(copy);
      assert.deepEqual([modelOf(copy).step, view.level], [COARSE_STEP, 2]);
      assert.ok(Math.abs(modelOf(copy).from - windowStart("72h", clock.now)) <= 15000, "the 72 h window");
      assert.ok(builds.at(-1) === 2 && builds.filter((level) => level < 2).length <= 2, `${builds}: no full build again`);
    });
  });
});

test("when the coarse work is abandoned too, the history is no longer read or worked on: live rows only, with a note, and one try a level up now and then", async () => {
  await withClock(START(), async (clock) => {
    await abandoning(clock, 100, async (copy, builds) => {
      const { view } = copy;
      await ticks(copy, clock, 3);
      assert.equal(view.level, 3);
      const started = builds.length;
      assert.ok(started <= 3, `${builds}: at most one build a level`);
      const read = host.io.seen.length;
      host.agents = host.agents.map((a, i) => (i === 0 ? { ...a, status: "done" } : a));
      await ticks(copy, clock, 12);
      assert.deepEqual([view.level, view.busy, view.job, builds.length], [3, false, null, started], "no build is started again");
      const today = new Date(clock.now).toISOString().slice(0, 10);
      const days = host.io.seen.slice(read).filter((p) => p.includes(".history/") && /\.jsonl$/.test(p) && !p.includes(today));
      assert.deepEqual(days, [], "no earlier day's file is read again");
      assert.match(noteOf(copy), /history too large to draw/);
      assert.equal(rowsOf(modelOf(copy)).length, 12, "the live rows, as before any history was read");
      assert.equal(view.pic.items.find((it) => it.key === host.agents[0].address)?.status, "done", "the radar follows the live agents");
      // The window whose timeline was built before: its old model is not drawn under the note.
      pick(copy, "24h");
      await copy.cx.settle();
      assert.equal(view.facts.timeline, undefined, "the timeline built before is not kept");
      assert.equal(rowsOf(modelOf(copy)).length, 12, "live rows only");
      assert.match(noteOf(copy), /history too large to draw/);
      // Ten minutes on, one try a level up; abandoned again, it is back, and that was all.
      clock.now += 10 * 60000;
      await copy.cx.tick();
      assert.equal(view.level, 2);
      assert.equal(rowsOf(modelOf(copy)).length, 12, "no older timeline on the way back up");
      await ticks(copy, clock, 1);
      assert.equal(view.level, 3);
      const tried = builds.length;
      await ticks(copy, clock, 12);
      assert.deepEqual([view.level, view.busy, view.job, builds.length], [3, false, null, tried]);
    });
  });
});

test("waiting is not being abandoned: a sample and a build kept waiting by the host, however long, are not given up", async () => {
  await withClock(START(), async (clock) => {
    const copy = await busyCopy("24h", clock);
    const { view } = copy;
    copy.cx.hold();
    pick(copy, "7d");
    await copy.cx.settle();
    assert.ok(view.busy && view.job, "a reload and a build are under way");
    const job = view.job, runs = view.runs;
    await ticks(copy, clock, 6);
    assert.deepEqual([view.level, view.runs, view.job === job, view.busy], [0, runs, true, true], "still the same ones, at full slices");
    assert.equal(noteOf(copy), "");
    copy.cx.release();
    await built(copy);
    assert.deepEqual([view.level, rowsOf(modelOf(copy)).length], [0, 40]);
  });
});

test("a sample given up that goes on all the same takes and changes nothing more", async () => {
  await withClock(START(), async (clock) => {
    const copy = await busyCopy("24h", clock);
    const { view } = copy;
    const reloadInbox = view.reloadInbox;
    let inboxLoads = 0;
    view.reloadInbox = function (...args) {
      inboxLoads++;
      return reloadInbox.apply(this, args);
    };
    copy.cx.hold();
    // A change is recorded, so today's file is read into the model again.
    host.agents = host.agents.map((a, i) => (i === 0 ? { ...a, status: "done" } : a));
    clock.now += 20000;
    await copy.cx.tick();
    assert.ok(view.busy && view.loadedAt === clock.now, "a sample waits in the middle of its reload");
    // As a stretch Herdr cut leaves it: its watch still open when the next timer comes.
    view.sampleWatch.open = true;
    clock.now += 5000;
    await copy.cx.tick();
    assert.deepEqual([view.level, view.runs], [1, 1], "given up");
    const lines = view.lines, rev = view.linesRev, watch = view.sampleWatch, seen = host.io.seen.length;
    copy.cx.release();
    await built(copy);
    await copy.cx.settle();
    // The sample given up ends at its first look; only the samples after it read and load.
    assert.equal(view.lines, lines, "it put no lines in place");
    assert.deepEqual([view.linesRev, inboxLoads, host.io.seen.length], [rev, 0, seen], "it read no file and loaded no inbox");
    assert.deepEqual([view.sampleWatch === watch, watch.open, view.busy], [true, false, false], "and left the watch alone");
    clock.now += 20000;
    await copy.cx.tick();
    await built(copy);
    assert.deepEqual([view.level, inboxLoads, view.busy], [1, 1, false], "the next sample works as usual");
  });
});
