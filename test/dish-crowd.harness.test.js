// In a crowded tall dish each mark's press box leaves its neighbours' marks free: a press on any
// pixel of a mark's drawn circle (its dot, or its disc with the icon) reaches that mark's own
// control, except inside the square of a more urgent mark that has no room past its own (two
// crowded marks whose squares overlap). A box keeps its full size where there is room, and a box
// larger than its mark reaches no other mark's circle.
import test from "node:test";
import assert from "node:assert/strict";
import { SENTINELS, agent, mount } from "./harness/view.js";
import { host, theme } from "./harness/herdr.js";
import * as kit from "./harness/gpui-kit.js";

const STATUSES = ["blocked", "working", "done", "idle", "working", "idle", "done", "working"];
const NAMES = ["web", "api", "docs", "ops", "atlas", "orchard"];

// `count` agents spread over `spaces` spaces, mixed statuses, some waits known and some not.
function herd(count, spaces) {
  host.reset();
  host.theme = { ...SENTINELS };
  host.spaces = NAMES.slice(0, spaces).map((name, i) => ({ id: `s${i + 1}`, name, tabs: [], active: i === 0 }));
  const now = Date.now();
  host.agents = Array.from({ length: count }, (_, i) => {
    const space = `s${(i % spaces) + 1}`;
    const since = i % 3 === 0 ? undefined : now - ((i * 7) % 40) * 60000;
    return agent(`t${i + 1}`, space, `agent${i + 1}`, STATUSES[i % STATUSES.length],
      { space_name: NAMES[(i % spaces)], ...(since ? { since } : {}) });
  });
  host.terminals = [];
  kit.viewport.width = 1600;
  kit.viewport.height = 1000;
}

const arg = (n, name) => n?.calls.find(([k]) => k === name)?.[1][0];
const has = (n, name) => n.calls.some(([k]) => k === name);
const marksOf = (tree) => (kit.byId(tree, "status-marks") ? kit.nodeOf(kit.byId(tree, "status-marks")).kids.map(kit.nodeOf) : []);

// Each control in drawn order: its key, its press box, and its mark's drawn square (a control
// that has shrunk to its mark is drawn as the mark itself).
function controls(tree) {
  return marksOf(tree).map((m) => {
    const b = { x: arg(m, "left"), y: arg(m, "top"), s: arg(m, "w") };
    const own = has(m, "rounded_full");
    const v = own ? b.s : arg(kit.nodeOf(m.kids[0]), "w");
    const o = (b.s - v) / 2;
    return { key: String(kit.idOf(m)).slice("mark:".length), node: m, box: b, shape: { x: b.x + o, y: b.y + o, s: v } };
  });
}
const inside = (r, x, y) => x >= r.x && x < r.x + r.s && y >= r.y && y < r.y + r.s;
// A control with no room past its mark is the mark's own square: a press box is square, so where
// such a square reaches a neighbour's circle (crowded marks, their squares overlapping) the more
// urgent, drawn later, takes the press there.
const bare = (c, x, y) => c.box.s === c.shape.s && inside(c.shape, x, y);
// A pixel of a mark's drawn circle: its centre lies within the circle inscribed in the mark's square.
const onCircle = (r, x, y) => (x + 0.5 - (r.x + r.s / 2)) ** 2 + (y + 0.5 - (r.y + r.s / 2)) ** 2 < (r.s / 2) ** 2;

// Every pixel of every mark's drawn shape whose topmost control is another's, and not under that
// other's own drawn shape: {key, by, x, y}.
function covered(list) {
  const out = [];
  list.forEach((c, i) => {
    for (let y = c.shape.y; y < c.shape.y + c.shape.s; y++) {
      for (let x = c.shape.x; x < c.shape.x + c.shape.s; x++) {
        let top = i;
        for (let j = list.length - 1; j > i; j--) if (inside(list[j].box, x, y)) { top = j; break; }
        if (!onCircle(c.shape, x, y)) continue;
        if (top !== i && !onCircle(list[top].shape, x, y) && !bare(list[top], x, y)) out.push({ key: c.key, by: list[top].key, x, y });
        // A box drawn under this one that covers the pixel is under this control: it never wins.
      }
    }
  });
  return out;
}

async function at(count, spaces, width, height) {
  herd(count, spaces);
  const copy = await mount({ view: "status" });
  kit.handlerOf(kit.byId(copy.render(), "herdradar"), "on_size_change")({ width, height }, copy.cx);
  return { copy, tree: copy.render() };
}

test("29 agents in four spaces and 64 in six: no pixel of a mark's drawn circle is under another control's box, but inside a crowded mark's own square", async () => {
  for (const [count, spaces] of [[29, 4], [64, 6]]) {
    for (const [w, h] of [[320, 178], [320, 300], [320, 406], [240, 406]]) {
      const { tree } = await at(count, spaces, w, h);
      const list = controls(tree);
      assert.equal(list.length, count, `${count} at ${w} x ${h}`);
      const bad = covered(list);
      assert.deepEqual(bad.slice(0, 3), [], `${count} at ${w} x ${h}: ${bad.length} pixels covered`);
      const D = arg(kit.byId(tree, "status-dish"), "w");
      for (const c of list) {
        const { box: b, shape: s } = c;
        for (const k of ["x", "y", "s"]) assert.ok(Number.isInteger(b[k]), `${c.key} ${k}`);
        assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.s <= D && b.y + b.s <= D, `${c.key} inside the dish`);
        assert.ok(b.s >= s.s && (b.s - s.s) % 2 === 0, `${c.key}: the mark exactly centred in its box`);
        assert.ok(b.s >= 16 || b.s === s.s || b.s >= s.s + 4, `${c.key}: full, or room for the ring, or the mark itself`);
        if (b.s === s.s) continue;
        // A box larger than its mark reaches no pixel of another mark's circle.
        for (const o of list) {
          if (o === c) continue;
          for (let y = Math.max(b.y, o.shape.y); y < Math.min(b.y + b.s, o.shape.y + o.shape.s); y++) {
            for (let x = Math.max(b.x, o.shape.x); x < Math.min(b.x + b.s, o.shape.x + o.shape.s); x++) {
              assert.ok(!onCircle(o.shape, x, y), `${c.key}'s box reaches ${o.key}'s circle at ${x},${y}`);
            }
          }
        }
      }
    }
  }
});

test("a click on the centre of every mark of a crowded dish goes to that mark's own agent", async () => {
  const { tree } = await at(29, 4, 320, 178);
  const list = controls(tree);
  const real = Date.now;
  let now = real();
  Date.now = () => (now += 1000);
  try {
    for (const c of list) {
      const cx0 = c.shape.x + Math.floor(c.shape.s / 2), cy0 = c.shape.y + Math.floor(c.shape.s / 2);
      const top = list.findLast((o) => inside(o.box, cx0, cy0));
      const mine = top === c || inside(top.shape, cx0, cy0);
      assert.ok(mine, `${c.key}: its centre is under ${top.key}'s box`);
      if (top !== c) continue;
      host.actions.length = 0;
      kit.handlerOf(top.node, "on_click")({ click_count: 1 }, kit.fakeCx());
      assert.deepEqual(host.actions.filter(([k, n]) => k === "run" && n === "agent.focus").map(([, , a]) => a), [{ terminal: c.key }]);
    }
  } finally {
    Date.now = real;
  }
});

test("a mark shrunk to its own size is drawn as the mark, keeps the accent ring as its own border and its hover", async () => {
  const { tree } = await at(64, 6, 320, 178);
  const own = controls(tree).filter((c) => has(c.node, "rounded_full"));
  assert.ok(own.length > 0, "some marks have no room past their own shape");
  for (const c of own) {
    assert.equal(arg(c.node, "border"), 2, c.key);
    assert.ok(c.node.calls.some(([k, a]) => k === "focus" && typeof a[0] === "function"), `${c.key}: the ring under the keyboard`);
    assert.ok(has(c.node, "hover") && has(c.node, "bg"), c.key);
    assert.ok(has(c.node, "tab_index"), c.key);
  }
});

test("the boxes are worked out once per picture and dish size: a render with nothing changed gives the same boxes", async () => {
  const { copy, tree } = await at(64, 6, 320, 178);
  const again = copy.render();
  assert.deepEqual(controls(again).map((c) => c.box), controls(tree).map((c) => c.box));
});

test("a box yields to a neighbour's circle, not its square: a box that reaches only a square's corner keeps 17 px; one that would reach the circle does not", async () => {
  const { markBoxes } = await import("../mods/herdradar/draw-status.js");
  // Two 13 px discs 13.45 px apart: they do not touch, but a 17 px box about either would reach
  // the other's circle (pixel 79,51 lies 5.7 px from the second's centre), so both keep their
  // bare squares.
  assert.deepEqual(markBoxes([{ l: 67, t: 40, v: 13 }, { l: 77, t: 49, v: 13 }], 132).map((b) => b.side), [13, 13]);
  // A full box (49, 25, 17) that comes no nearer than 7.8 px to a 13 px disc's centre.
  assert.deepEqual(markBoxes([{ l: 51, t: 27, v: 13 }, { l: 65, t: 41, v: 13 }], 132).map((b) => b.side), [17, 17]);
  // Discs that overlap: each its bare square.
  assert.deepEqual(markBoxes([{ l: 60, t: 60, v: 13 }, { l: 66, t: 60, v: 13 }], 132).map((b) => b.side), [13, 13]);
});

test("one picture at two dish sizes: the boxes follow each size", async () => {
  // The header is drawn from the picture's part for its size name (`tall` at 178 and at 406 px);
  // the dish follows the size passed at each draw. Boxes kept for one dish are not reused for
  // another.
  const { copy, tree } = await at(29, 4, 320, 178);
  const pic = copy.view.pic;
  const small = controls(tree).map((c) => c.box);
  const large = controls(copy.view.status(pic, 320, 406, theme())).map((c) => c.box);
  const fresh = controls((await at(29, 4, 320, 406)).tree).map((c) => c.box);
  assert.deepEqual(large, fresh);
  assert.notDeepEqual(large, small);
  const again = controls(copy.view.status(pic, 320, 178, theme())).map((c) => c.box);
  assert.deepEqual(again, small);
});
