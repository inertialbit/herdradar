// The header and the rows show the same wait: a blocked agent's wait goes from 6m to 7m at its
// start plus 7 minutes, not at the wall clock's minute, and the status header's Next line and the
// timeline's row (two copies, each with its own samples) both move in the sample that crosses it.
// A sample in which no written wait crosses a minute, and the clock's minute does not turn, works
// nothing out again.
import test from "node:test";
import assert from "node:assert/strict";
import { SENTINELS, agent, mount, built } from "./harness/view.js";
import { host } from "./harness/herdr.js";
import * as kit from "./harness/gpui-kit.js";

const MIN = 60000;

function scene(since) {
  host.reset();
  host.theme = { ...SENTINELS };
  host.spaces = [{ id: "s1", name: "atlas", tabs: [] }, { id: "s2", name: "ops", tabs: [] }];
  host.agents = [
    agent("t1", "s1", "api", "blocked", { space_name: "atlas", since }),
    agent("t2", "s2", "deploy", "working", { space_name: "ops" }),
  ];
  host.terminals = [];
}

const sized = (copy, width, height) => {
  kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width, height }, copy.cx);
  return copy.render();
};
const nextLine = (tree) => kit.texts(kit.byId(tree, "status-next")).join("");
const rowWait = (tree) => kit.all(kit.byId(tree, "row:t1")).flatMap((n) => n.kids).find((k) => typeof k === "string" && /^\d+m$/.test(k)) ?? null;

test("the header's Next wait and the row's wait both move from 6m to 7m in the sample that crosses the agent's start plus 7 minutes", async () => {
  const real = Date.now;
  // Midday, on a whole minute; the agent was blocked 7 minutes before 20 s past this minute.
  const minute = Math.floor(real() / 86400000) * 86400000 + 12 * 3600000;
  const since = minute + 20000 - 7 * MIN;
  const clock = { now: minute + 1000 };
  Date.now = () => clock.now;
  try {
    scene(since);
    const status = await mount({ view: "status", motion: false });
    const rows = await mount({ view: "timeline", window: "today", motion: false });
    await built(status);
    await built(rows);
    sized(status, 320, 178);
    sized(rows, 320, 400);
    const step = async (ms) => {
      clock.now += ms;
      await status.cx.tick();
      await rows.cx.tick();
      await built(status);
      await built(rows);
      return { head: nextLine(status.render()), row: rowWait(rows.render()) };
    };
    // 05, 10, 15 s past the minute: 6 minutes and some seconds.
    for (const ms of [4000, 5000, 5000]) {
      const seen = await step(ms);
      assert.match(seen.head, /· 6m/, `header at ${(clock.now - minute) / 1000} s`);
      assert.equal(seen.row, "6m", `row at ${(clock.now - minute) / 1000} s`);
    }
    // 25 s past the minute: the wait crossed 7 minutes at 20 s.
    const versionBefore = status.view.version;
    const seen = await step(10000);
    assert.match(seen.head, /· 7m/, "the header moved in this sample");
    assert.equal(seen.row, "7m", "the row moved in the same sample");
    assert.ok(status.view.version > versionBefore, "the status copy worked its picture out again");
    // 30 s past: nothing shown crosses a minute, so the status copy works nothing out again.
    const v = status.view.version, pic = status.view.pic;
    await step(5000);
    assert.equal(status.view.version, v, "a sample that changes no shown wait moves nothing");
    assert.equal(status.view.pic, pic);
    // Up to the wall clock's next minute nothing more; at it (60 s) the hovers move, once.
    for (let i = 0; i < 5; i++) await step(5000);
    assert.equal(status.view.version, v, "nothing until the clock's minute");
    const after = await step(5000);
    assert.equal(status.view.version, v + 1, "the clock's minute: once");
    assert.match(after.head, /· 7m/);
    assert.equal(after.row, "7m");
  } finally {
    Date.now = real;
  }
});

test("16 working agents with known starts and nobody waiting: the status picture is worked out again at most once a minute", async () => {
  const real = Date.now;
  const minute = Math.floor(real() / 86400000) * 86400000 + 12 * 3600000;
  const clock = { now: minute + 1000 };
  Date.now = () => clock.now;
  try {
    host.reset();
    host.theme = { ...SENTINELS };
    host.spaces = [{ id: "s1", name: "atlas", tabs: [] }, { id: "s2", name: "ops", tabs: [] }];
    // Starts spread over a minute, so each agent's own minute turns at a different second.
    host.agents = Array.from({ length: 16 }, (_, i) =>
      agent(`t${i + 1}`, i % 2 ? "s2" : "s1", `w${i + 1}`, "working", { since: minute - 3 * MIN - i * 3750 }));
    host.terminals = [];
    const status = await mount({ view: "status", motion: false });
    await built(status);
    sized(status, 320, 178);
    const from = status.view.version;
    for (let i = 0; i < 10 * 12; i++) {
      clock.now += 5000;
      await status.cx.tick();
      await built(status);
      status.render();
    }
    assert.ok(status.view.version - from <= 10, `${status.view.version - from} re-works in 10 minutes`);
  } finally {
    Date.now = real;
  }
});
