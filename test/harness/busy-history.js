// A busy week of history for the fake Herdr: twelve live agents in three spaces and `closed`
// agents that went in the last hours, each changing status every few minutes, recorded one
// sample a minute with the mod's own `observe` and written with its own `append`. Made-up names.
import fs from "node:fs";
import { host } from "./herdr.js";
import { agent } from "./view.js";

const LIVE = [
  ["t1", "atlas", "api"], ["t3", "atlas", "web"], ["t4", "atlas", "docs"], ["t5", "atlas", "auth"],
  ["t6", "ops", "cache"], ["t7", "ops", "search"], ["t8", "ops", "deploy"], ["t10", "ops", "infra"],
  ["t11", "orchard", "queue"], ["t12", "orchard", "dns"], ["t13", "orchard", "backup"], ["t14", "orchard", "notes"],
];
const SPACE_ID = { atlas: "s1", ops: "s2", orchard: "s3" };
const STATUSES = ["working", "working", "blocked", "done", "idle"];

// The lines last worked out, kept for the next seed with the same arguments.
let made = { key: null, lines: null, files: null };

// Seeds host (spaces, agents) and the history folder; returns the number of lines written.
export async function seedBusy({ days = 7, mean = 6.3, closed = 28, now = Date.now() } = {}) {
  const { observe } = await import("../../mods/herdradar/history.js");
  const { append } = await import("../../mods/herdradar/store.js");
  const key = JSON.stringify([days, mean, closed, now]);
  host.spaces = Object.entries(SPACE_ID).map(([name, id]) => ({ id, name, tabs: [] }));
  host.agents = LIVE.map(([k, space, tab], i) => ({ ...agent(k, SPACE_ID[space], tab, i % 2 ? "idle" : "blocked"), space_name: space }));
  host.terminals = [];
  const agents = LIVE.map(([key, spaceName, tab]) => ({ key, spaceName, tab }));
  const names = Object.keys(SPACE_ID);
  for (let k = 0; k < closed; k++) agents.push({ key: `t9${String(k).padStart(2, "0")}`, spaceName: names[k % 3], tab: `old-${k}`, gone: k });
  // Seeded before with the same arguments: the same day files, put back as they were written.
  const dir = `${host.io.root}/mods/herdradar/.history`;
  if (made.key === key) {
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, text] of made.files) fs.writeFileSync(`${dir}/${name}`, text);
    return made.lines.length;
  }
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const start = now - days * 86400000;
  const cur = new Map(agents.map((a) => [a.key, { s: "idle", next: start + rnd() * mean * 60000 }]));
  let state = null;
  const lines = [];
  for (let t = start; t <= now - 60000; t += 60000) {
    const items = [];
    for (const a of agents) {
      if (a.gone !== undefined && t > now - (a.gone + 1) * 15 * 60000) continue;
      const c = cur.get(a.key);
      if (t >= c.next) {
        c.s = STATUSES[Math.floor(rnd() * STATUSES.length)];
        c.next = t + (0.3 + rnd() * 1.4) * mean * 60000;
      }
      items.push({ key: a.key, spaceName: a.spaceName, tab: a.tab, app: "claude-code", sub: false, status: c.s });
    }
    const r = observe(state, items, t);
    state = r.state;
    lines.push(...r.lines);
  }
  for (let i = 0; i < lines.length; i += 2000) await append(host.io, lines.slice(i, i + 2000));
  made = { key, lines, files: fs.readdirSync(dir).filter((name) => name.endsWith(".jsonl")).map((name) => [name, fs.readFileSync(`${dir}/${name}`, "utf8")]) };
  return lines.length;
}

// A busy provider (attention, activity and comms) for the agents seeded: `perDay` lines a day
// for the last `days`, evenly spread, written into the inbox as day files in parts under
// Herdr's read limit. Returns the number of lines written.
let madeProvider = { key: null, files: null, total: 0 };
export function seedProvider({ now = Date.now(), perDay = 30000, days = 1 } = {}) {
  const dir = `${host.io.root}/mods/herdradar/.inbox/tracker`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${dir}/provider.json`, JSON.stringify({ version: 1, name: "tracker", roles: ["attention", "activity", "comms"], priority: 5 }));
  const key = JSON.stringify([now, perDay, days, host.agents.map((a) => a.address)]);
  if (madeProvider.key === key) {
    for (const [name, text] of madeProvider.files) fs.writeFileSync(`${dir}/${name}`, text);
    return madeProvider.total;
  }
  const files = [];
  const keys = host.agents.map((a) => a.address);
  const areas = ["api", "web", "docs", "deploy", "infra", "notes", "lint", "scheduler"];
  let seed = 23;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const one = (list) => list[Math.floor(rnd() * list.length)];
  const pair = () => {
    const a = Math.floor(rnd() * keys.length);
    return [keys[a], keys[(a + 1 + Math.floor(rnd() * (keys.length - 1))) % keys.length]];
  };
  const total = perDay * days, from = now - days * 86400000;
  const byDay = new Map();
  for (let i = 0; i < total; i++) {
    const ts = Math.floor(from + ((i + 1) * (now - from - 1000)) / total);
    const base = { v: 1, id: `e${i}`, ts };
    const r = rnd();
    let line;
    if (r < 0.5) line = { ...base, kind: "work", agent: one(keys), area: rnd() < 0.1 ? null : one(areas), ...(rnd() < 0.6 ? { sub: `s${Math.floor(rnd() * 5)}` } : {}) };
    else if (r < 0.65) line = { ...base, kind: "state", agent: one(keys), to: one(["working", "blocked", "review", "idle"]) };
    else if (r < 0.75) {
      const first = ts - Math.floor(rnd() * 600000);
      line = { ...base, kind: "clash", agents: pair(), area: one(areas), firstTs: first, lastTs: ts };
    } else if (r < 0.87) {
      const [f, t] = pair();
      line = { ...base, kind: "handoff", from: f, to: t, area: one(areas) };
    } else {
      const [f, t] = pair();
      line = { ...base, kind: "msg", from: f, to: t, type: one(["request", "reply", "relay"]) };
    }
    const day = new Date(ts).toISOString().slice(0, 10);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(JSON.stringify(line));
  }
  for (const [day, lines] of byDay) {
    let part = 1, text = "";
    const flush = () => {
      if (text) files.push([`${day}${part === 1 ? "" : `.${part}`}.jsonl`, text]);
      part++;
      text = "";
    };
    for (const line of lines) {
      if (text.length + line.length + 1 > 900000) flush();
      text += `${line}\n`;
    }
    flush();
  }
  for (const [name, text] of files) fs.writeFileSync(`${dir}/${name}`, text);
  madeProvider = { key, files, total };
  return total;
}
