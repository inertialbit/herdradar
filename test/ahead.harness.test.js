// A provider's line dated a little ahead (its clock runs fast) is taken in when its time has
// come, at the next reload, though no file changed, and makes no reload come sooner; and a view with nothing dated ahead left
// works nothing out while idle.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { SENTINELS, agent, mount, built } from "./harness/view.js";
import { host } from "./harness/herdr.js";
import { faults } from "./harness/fs.js";
import { meter } from "../mods/herdradar/slices.js";

const MIN = 60000;

async function copyWith(props, clock) {
  host.reset();
  host.theme = { ...SENTINELS };
  host.spaces = [{ id: "s1", name: "atlas", tabs: [] }, { id: "s2", name: "ops", tabs: [] }];
  host.agents = [agent("t1", "s1", "api", "blocked"), agent("t3", "s2", "deploy", "working")];
  host.terminals = [];
  const dir = `${host.io.root}/mods/herdradar/.inbox/tracker`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${dir}/provider.json`, JSON.stringify({ version: 1, name: "tracker", roles: ["activity", "comms"], priority: 50 }));
  const file = `${dir}/${new Date(clock.now).toISOString().slice(0, 10)}.jsonl`;
  fs.writeFileSync(file, `${JSON.stringify({ v: 1, id: "w1", ts: clock.now - 2 * MIN, kind: "work", agent: "t1", area: "api" })}\n`);
  const copy = await mount({ motion: false, ...props });
  await built(copy);
  return { copy, file };
}

async function sample(copy, clock, ms = 5000) {
  clock.now += ms;
  await copy.cx.tick();
  await built(copy);
  copy.render();
}

for (const [name, props] of [["the radar alone", { view: "radar", window: "1h" }], ["1 h", { view: "both", window: "1h" }], ["7 d", { view: "both", window: "7d" }]]) {
  test(`a message dated 2 s ahead shows at the first reload after its time, on ${name}; after it an idle view works nothing out`, async () => {
    const real = Date.now;
    // Midday, so no sample crosses a UTC midnight.
    const clock = { now: Math.floor(real() / 86400000) * 86400000 + 12 * 3600000 + 1000 };
    Date.now = () => clock.now;
    try {
      const { copy, file } = await copyWith(props, clock);
      const { view } = copy;
      // Written 14 s on, dated 2 s after the reload that reads it (at 15 s).
      await sample(copy, clock, 14000);
      const at = clock.now + 3000;
      fs.appendFileSync(file, `${JSON.stringify({ v: 1, id: "m1", ts: at, kind: "msg", from: "t3", to: "t1", type: "request" })}\n`);
      await sample(copy, clock, 1000);
      assert.ok(view.loadedAt === clock.now && view.trackProviders[0].events.length === 2, "the line was read");
      assert.equal(view.msgList.length, 0, "not yet its time");
      const read = view.loadedAt;
      await sample(copy, clock);
      await sample(copy, clock);
      assert.equal(view.loadedAt, read, "its time has come; no reload comes sooner for it");
      // (On 1 h the timeline's clock moves on by a column meanwhile: the tracks built then have it already.)
      if (props.window !== "1h" || props.view === "radar") assert.equal(view.msgList.length, 0);
      await sample(copy, clock);
      assert.deepEqual([view.loadedAt, view.msgList.length], [read + 15000, 1], "shown at the first reload after its time");
      // Nothing dated ahead is left: samples and reloads count no work.
      await sample(copy, clock);
      meter.most = 0;
      const { built: builds, loadedAt, tracksRev, trackProviders } = view;
      for (let i = 0; i < 8; i++) await sample(copy, clock);
      assert.ok(view.loadedAt > loadedAt, "reloads ran");
      assert.deepEqual([view.tracksRev, view.trackProviders === trackProviders], [tracksRev, true], "the inbox is not worked on again");
      // (On 1 h the timeline's clock moves on by a column meanwhile, which is built.)
      if (props.window !== "1h" || props.view === "radar") assert.deepEqual([meter.most, view.built], [0, builds]);
    } finally {
      Date.now = real;
    }
  });
}

test("a line dated an hour ahead costs an idle view nothing until its time", async () => {
  const real = Date.now;
  const clock = { now: Math.floor(real() / 86400000) * 86400000 + 12 * 3600000 + 1000 };
  Date.now = () => clock.now;
  try {
    const { copy, file } = await copyWith({ view: "radar", window: "1h" }, clock);
    const { view } = copy;
    const at = clock.now + 60 * MIN;
    fs.appendFileSync(file, `${JSON.stringify({ v: 1, id: "m1", ts: at, kind: "msg", from: "t3", to: "t1", type: "request" })}\n`);
    await sample(copy, clock, 16000);
    await sample(copy, clock);
    assert.equal(view.trackProviders[0].events.length, 2);
    meter.most = 0;
    const builds = view.built, held = view.trackProviders;
    for (let i = 0; i < 20; i++) await sample(copy, clock);
    assert.deepEqual([meter.most, view.built, view.trackProviders === held, view.msgList.length], [0, builds, true, 0]);
    clock.now = at - 5000;
    await sample(copy, clock, 6000);
    await sample(copy, clock, 15000);
    assert.equal(view.msgList.length, 1, "taken in once its time has come");
  } finally {
    Date.now = real;
  }
});

// A provider writing a line every sample for 100 s, each dated `skew` ms from the sample:
// how many reloads and builds that makes.
async function writing(skew) {
  const real = Date.now;
  const clock = { now: Math.floor(real() / 86400000) * 86400000 + 12 * 3600000 + 1000 };
  Date.now = () => clock.now;
  try {
    const { copy, file } = await copyWith({ view: "both", window: "7d" }, clock);
    const { view } = copy;
    let reloads = 0;
    const reload = view.reload.bind(view);
    view.reload = (...args) => {
      reloads++;
      return reload(...args);
    };
    const builds = view.built;
    for (let i = 0; i < 20; i++) {
      fs.appendFileSync(file, `${JSON.stringify({ v: 1, id: `x${i}`, ts: clock.now + 5000 + skew, kind: "work", agent: "t1", area: "api" })}\n`);
      await sample(copy, clock);
    }
    return { reloads, builds: view.built - builds, read: view.trackProviders[0].events.length };
  } finally {
    Date.now = real;
  }
}

test("a provider whose clock runs fast, writing all the time, makes no more reloads and builds than one whose clock runs slow", async () => {
  const behind = await writing(-1000), ahead = await writing(2000);
  assert.ok(behind.reloads >= 6 && behind.reloads <= 7 && behind.builds >= 6, JSON.stringify(behind));
  assert.deepEqual(ahead, behind);
});

test("with a line whose time has come and an inbox that cannot be read, reloads still come every 15 s only", async () => {
  const real = Date.now;
  const clock = { now: Math.floor(real() / 86400000) * 86400000 + 12 * 3600000 + 1000 };
  Date.now = () => clock.now;
  try {
    const { copy, file } = await copyWith({ view: "radar", window: "1h" }, clock);
    const { view } = copy;
    fs.appendFileSync(file, `${JSON.stringify({ v: 1, id: "m1", ts: clock.now + 20000, kind: "msg", from: "t3", to: "t1", type: "request" })}\n`);
    await sample(copy, clock, 15000);
    assert.equal(view.inboxNext, clock.now + 5000);
    await sample(copy, clock, 10000);
    let reloads = 0;
    const reload = view.reload.bind(view);
    view.reload = (...args) => {
      reloads++;
      return reload(...args);
    };
    faults.readdir = true;
    for (let i = 0; i < 12; i++) await sample(copy, clock);
    assert.equal(reloads, 4, "one every 15 s over a minute");
    faults.readdir = false;
    await sample(copy, clock, 15000);
    assert.equal(view.msgList.length, 1, "taken in once the inbox reads again");
  } finally {
    faults.readdir = false;
    Date.now = real;
  }
});
