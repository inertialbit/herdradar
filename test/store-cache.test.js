// What the loads keep between them (store.js `load`, `loadInbox`): whatever happens to the
// files, and whichever loads are cut short on the way, a load with what was kept gives what a
// load with nothing kept gives. Seeded, so every run takes the same steps.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fakeIo, HISTORY_DIR } from "./harness/herdr.js";
import { append, load, prune, loadInbox } from "../mods/herdradar/store.js";

const DAY = 86400000;
const INBOX = "mods/herdradar/.inbox";
const CUT = new Error("cut short");
const strip = (x) => JSON.parse(JSON.stringify(x));
const utc = (ms) => new Date(ms).toISOString().slice(0, 10);

async function steps(seed, count) {
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  // Runs a load's passes to their end, or (share > 0) stops at some slice for good.
  const pacer = (share) => async (pass) => {
    let r;
    while (!(r = pass.next()).done) if (share && rnd() < share) throw CUT;
    return r.value;
  };
  const io = fakeIo();
  io.inboxDir = INBOX;
  const history = path.join(io.root, HISTORY_DIR), inbox = path.join(io.root, INBOX);
  let now = Date.UTC(2026, 5, 10, 21, 0, 0);
  let reach = 7;
  let id = 0;
  const historyKept = {}, inboxKept = {};
  const providers = ["atlas", "ops", "orchard"];
  const roleSets = [["attention"], ["attention", "activity"], ["activity", "comms"], ["attention", "activity", "comms"]];
  const event = (ts) => {
    const kind = pick(["state", "state", "work", "msg", "beat", "handoff"]);
    // Some ids come twice; more areas and subs than a provider may name.
    const eid = rnd() < 0.08 ? `id${Math.floor(rnd() * Math.max(1, id))}` : `id${id++}`;
    const agent = `t${Math.floor(rnd() * 5)}`;
    if (kind === "state") return { v: 1, id: eid, ts, kind, agent, to: pick(["working", "blocked", "idle", "done", null]) };
    if (kind === "beat") return { v: 1, id: eid, ts, kind };
    if (kind === "work") return { v: 1, id: eid, ts, kind, agent, area: `a${Math.floor(rnd() * 70)}`, ...(rnd() < 0.3 ? { sub: `s${Math.floor(rnd() * 20)}` } : {}) };
    if (kind === "handoff") return { v: 1, id: eid, ts, kind, from: "t1", to: "t2", area: `a${Math.floor(rnd() * 70)}` };
    return { v: 1, id: eid, ts, kind, from: "t1", to: "t3", type: "request" };
  };
  const write = (file, text, add = true) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (add) fs.appendFileSync(file, text);
    else fs.writeFileSync(file, text);
  };
  const dayFilesOf = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith(".jsonl")) : []);
  const halve = (file) => {
    const lines = fs.readFileSync(file, "utf8").split("\n");
    write(file, lines.slice(0, Math.floor(lines.length / 2)).join("\n") + "\n", false);
  };
  const ops = [
    async () => append(io, Array.from({ length: 1 + Math.floor(rnd() * 6) }, (_, k) => ({ v: 1, t: "beat", ts: now - k }))),
    // A further part of today.
    async () => {
      const part = dayFilesOf(history).filter((n) => n.startsWith(utc(now))).length + 1;
      write(path.join(history, `${utc(now)}${part === 1 ? "" : `.${part}`}.jsonl`), `${JSON.stringify({ v: 1, t: "beat", ts: now })}\n`, false);
    },
    async () => { const f = pick([...dayFilesOf(history), ""]); if (f) write(path.join(history, f), "nonsense\n"); },
    async () => { const f = pick([...dayFilesOf(history), ""]); if (f) halve(path.join(history, f)); },
    async () => { const f = pick([...dayFilesOf(history), ""]); if (f) fs.rmSync(path.join(history, f)); },
    async () => prune(io, utc(now), 7),
    // The clock moves on, over a UTC midnight now and then.
    async () => { now += Math.floor(rnd() * 3 * 3600000); },
    async () => { reach = reach === 7 ? 1 : 7; },
    // A provider writes, some lines dated ahead.
    async () => {
      const p = pick(providers);
      if (!fs.existsSync(path.join(inbox, p, "provider.json"))) write(path.join(inbox, p, "provider.json"), JSON.stringify({ version: 1, name: p, roles: pick(roleSets), priority: 50 }), false);
      const ts = now - Math.floor(rnd() * 2 * DAY);
      let text = "";
      for (let k = 0, n = 1 + Math.floor(rnd() * 8); k < n; k++) text += `${JSON.stringify(event(rnd() < 0.1 ? now + Math.floor(rnd() * 3600000) : ts + k * 1000))}\n`;
      write(path.join(inbox, p, `${utc(ts)}.jsonl`), text);
    },
    // A last line without its newline.
    async () => { const p = pick(providers); if (fs.existsSync(path.join(inbox, p))) write(path.join(inbox, p, `${utc(now)}.jsonl`), JSON.stringify(event(now - 5))); },
    async () => { const p = pick(providers); write(path.join(inbox, p, "provider.json"), JSON.stringify({ version: 1, name: p, roles: pick(roleSets), priority: pick([10, 50, 90]) }), false); },
    async () => fs.rmSync(path.join(inbox, pick(providers)), { recursive: true, force: true }),
    async () => { const p = pick(providers); const f = pick([...dayFilesOf(path.join(inbox, p)), ""]); if (f) halve(path.join(inbox, p, f)); },
  ];
  let cut = 0;
  try {
    for (let s = 0; s < count; s++) {
      await pick(ops)();
      const from = now - reach * DAY;
      // Now and then a load is cut short first, at any of its slices.
      if (rnd() < 0.5) {
        for (const run of [() => load(io, from, now, pacer(0.3), historyKept), () => loadInbox(io, from, now, pacer(0.3), inboxKept)]) {
          await run().catch((e) => {
            if (e !== CUT) throw e;
            cut++;
          });
        }
      }
      assert.deepEqual(strip(await load(io, from, now, pacer(0), historyKept)), strip(await load(io, from, now)), `history, step ${s}`);
      assert.deepEqual(strip(await loadInbox(io, from, now, pacer(0), inboxKept)), strip(await loadInbox(io, from, now)), `inbox, step ${s}`);
    }
  } finally {
    io.cleanup();
  }
  return cut;
}

for (const seed of [1, 2, 3, 4]) {
  test(`with what earlier loads kept, some of them cut short, a load gives what a load with nothing kept gives (seed ${seed})`, async () => {
    const cut = await steps(seed, 120);
    assert.ok(cut > 5, `${cut} loads cut short`);
  });
}
