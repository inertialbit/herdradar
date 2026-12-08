import { test } from "node:test";
import assert from "node:assert/strict";
import { CHUNK, advance, away, begin, end, finish, meter, newWatch, paced, pauseAt, rest, sortSteps, worked } from "../mods/herdradar/slices.js";

// A generator's steps one at a time: the most units any one step counted, and its result.
function stepped(steps) {
  let most = 0, r;
  do {
    meter.spent = 0;
    r = steps.next();
    most = Math.max(most, meter.spent);
  } while (!r.done);
  return { most, value: r.value };
}

function* counting(n) {
  for (let i = 0; i < n; i++) if (pauseAt(i)) yield;
  rest(n);
  return n;
}

test("a loop counts what it passes and pauses every chunk", () => {
  const { most, value } = stepped(counting(3 * CHUNK + 17));
  assert.equal(value, 3 * CHUNK + 17);
  assert.equal(most, CHUNK);
  meter.spent = 0;
  finish(counting(3 * CHUNK + 17));
  assert.equal(meter.spent, 3 * CHUNK + 17, "every item counted once");
});

test("advance runs to the first pause after the slice is spent; paced rests between slices", async () => {
  meter.spent = 0;
  const steps = counting(10 * CHUNK);
  assert.equal(advance(steps, 2500).done, false);
  assert.equal(meter.spent, 3 * CHUNK);
  let rests = 0;
  meter.spent = 0;
  const value = await paced(counting(10 * CHUNK), 2500, async () => {
    rests++;
    meter.spent = 0;
  });
  assert.deepEqual([value, rests], [10 * CHUNK, 3]);
});

test("a long list is sorted as Array.prototype.sort sorts it, a chunk at a time", () => {
  let seed = 9;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const list = Array.from({ length: 20000 }, (_, i) => ({ ts: Math.floor(rnd() * 500), i }));
  const cmp = (a, b) => a.ts - b.ts;
  const { most, value } = stepped(sortSteps(list, cmp));
  assert.deepEqual(value, [...list].sort(cmp), "equal items keep their order");
  assert.ok(most <= CHUNK, `${most} units in one step`);
  assert.notEqual(value, list);
  // In order already: read once, nothing moved.
  meter.spent = 0;
  const same = finish(sortSteps(value, cmp));
  assert.deepEqual(same, value);
  assert.ok(meter.spent <= value.length);
  assert.deepEqual(finish(sortSteps([], cmp)), []);
  assert.deepEqual(finish(sortSteps([{ ts: 2 }, { ts: 1 }], cmp)), [{ ts: 1 }, { ts: 2 }]);
});

test("a watch is open while its task's script runs and closed while the task waits for the host", async () => {
  const watch = newWatch();
  assert.equal(watch.open, false);
  begin(watch);
  worked(40);
  let answer;
  const asked = away(watch, () => {
    assert.equal(watch.open, true, "still open while it asks");
    return new Promise((resolve) => { answer = resolve; });
  });
  assert.equal(watch.open, false, "waiting, however long, is not work");
  const rests = meter.rests;
  answer("text");
  assert.equal(await asked, "text");
  assert.deepEqual([watch.open, meter.spent, meter.rests], [true, 0, rests + 1], "a new stretch, counting from nothing");
  worked(7);
  end(watch, true);
  assert.deepEqual([watch.open, meter.spent], [false, 0]);
  // A rejected answer still begins the next stretch.
  begin(watch);
  await assert.rejects(away(watch, () => Promise.reject(new Error("no"))));
  assert.equal(watch.open, true);
  end(watch);
});
