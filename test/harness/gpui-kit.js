// A fake of the gpui-kit module for tests that run without Herdr. Every builder
// call is recorded on its element (node.calls) and children are kept (node.kids),
// so a test can walk the tree a render returned, read its colours back and call
// its handlers.
//
// Like Herdr: cx.notify() during render throws (and is recorded, so a mod that
// swallows the throw still fails the test), and pointer, keyboard and hover
// wiring on a bare svg throws (the real kit drops it silently), a key handler on an
// element without track_focus throws (no key would reach it), and cx.focus_handle()
// during render throws (the kit wants handles made in init, handlers or tasks), and
// loop() with a property or policy the kit's types do not allow throws, and so does a bare-number
// line_height above 3 (a multiplier, never px).
// A task that waits on Herdr's nextCommand() is parked: settle() stops waiting for it.
import { AsyncLocalStorage } from "node:async_hooks";
import { meter } from "../../mods/herdradar/slices.js";

// The task a piece of async code runs in; the herdr fake's nextCommand() parks it.
export const taskContext = new AsyncLocalStorage();

const kidsOf = (name, args) => (name === "child" ? [args[0]] : name === "children" ? [...(args[0] ?? [])] : []);

// gpui-kit.d.ts: loop(property: MotionProperty, policy: LoopPolicy {from, to, period? >= 100, easing?}).
const MOTION_PROPERTIES = ["opacity", "width", "height", "left", "top"];
function checkLoop([property, policy]) {
  const ok = MOTION_PROPERTIES.includes(property) && policy && Number.isFinite(policy.from) && Number.isFinite(policy.to)
    && (policy.period === undefined || (Number.isFinite(policy.period) && policy.period >= 100));
  if (!ok) throw new TypeError("gpui-kit: loop(property, {from, to, period >= 100}) got something else");
}

const SVG_UNWIRED = (name) =>
  /^on_/.test(name) || /^cursor_/.test(name) ||
  ["tooltip", "hover", "active", "track_focus", "tab_index", "key_context"].includes(name);

export function el(kind) {
  const node = { kind, calls: [], kids: [] };
  const proxy = new Proxy(node, {
    get(target, name) {
      if (name === "__node") return node;
      if (name === "then" || typeof name === "symbol") return undefined;
      return (...args) => {
        if (kind === "svg" && SVG_UNWIRED(name)) {
          throw new TypeError(`gpui-kit: \`${name}\` is not wired on a svg; wrap the svg in a div`);
        }
        // Keys travel the focus path: a key handler on an element that tracks no
        // focus handle never hears anything in the real kit.
        if ((name === "on_key_down" || name === "on_key_up") && !node.calls.some(([k]) => k === "track_focus")) {
          throw new TypeError(`gpui-kit: \`${name}\` without track_focus(handle) never receives a key`);
        }
        if (name === "loop") checkLoop(args);
        // gpui-kit.d.ts: line_height(DefiniteLength): a bare number is a multiple of the font
        // size, not px; one above 3 is a px value written by mistake, and clips the line away.
        if (name === "line_height" && typeof args[0] === "number" && args[0] > 3) {
          throw new TypeError(`gpui-kit: line_height(${args[0]}) is a multiple of the font size; write px as "${args[0]}px"`);
        }
        node.calls.push([name, args]);
        node.kids.push(...kidsOf(name, args));
        return proxy;
      };
    },
  });
  return proxy;
}

export const div = () => el("div");
export const svg = (path) => {
  const e = el("svg");
  e.__node.path = path;
  return e;
};

export const PathBuilder = {
  fill: () => el("path"),
  stroke: (width) => {
    if (typeof width !== "number") throw new TypeError("PathBuilder.stroke(width) takes a number");
    const e = el("path");
    e.__node.stroke = width;
    return e;
  },
};

export const Background = {
  solid: (color) => ({ background: "solid", color }),
  pattern_slash: (color, width, interval) => ({ background: "pattern_slash", color, width, interval }),
};

// The window's drawable area in px, as the kit's `window.viewport_size()` gives it; a test sets it.
export const viewport = { width: 1600, height: 1000 };

// The kit's window object: paint_path keeps its background on the element; viewport_size reads
// `viewport`.
globalThis.window = {
  viewport_size: () => ({ width: viewport.width, height: viewport.height }),
  paint_path: (path, background) => {
    const e = el("paint_path");
    e.__node.background = background;
    // The built path's calls (move_to, line_to, close, build), to read back what is painted.
    e.__node.shape = nodeOf(path)?.calls ?? [];
    // A stroked path's width; a filled one has none.
    e.__node.stroke = nodeOf(path)?.stroke ?? null;
    return e;
  },
};

const violations = [];
export const notifyViolations = () => violations;

process.on("exit", () => {
  if (!violations.length) return;
  console.error(`cx.notify() called during render (${violations.length}x)`);
  process.exitCode = 1;
});

export class View {
  constructor() {
    const render = this.render;
    if (typeof render !== "function") return;
    this.render = (cx, ...rest) => {
      if (!cx || typeof cx.notify !== "function") return render.call(this, cx, ...rest);
      const notify = cx.notify;
      cx.inRender = true;
      cx.notify = () => {
        violations.push(new Error("cx.notify() during render").stack);
        throw new Error("cx.notify() during render (Herdr throws here)");
      };
      try {
        return render.call(this, cx, ...rest);
      } finally {
        cx.notify = notify;
        cx.inRender = false;
      }
    };
  }
}

// A context like the one Herdr hands init, render, handlers and tasks. Timers do
// not run by themselves: a test fires them with tick().
export function fakeCx() {
  const timers = [];
  const tasks = [];
  const cx = {
    notified: 0,
    timers,
    notify() {
      cx.notified++;
    },
    spawn(body) {
      const task = {};
      task.parked = new Promise((resolve) => (task.park = resolve));
      // Like Herdr's: the body runs at once, up to its first await, in whatever phase spawned it
      // (from render, a notify or a focus before that await throws).
      task.done = taskContext.run(task, () => {
        try {
          return Promise.resolve(body(cx));
        } catch (e) {
          return Promise.reject(e);
        }
      });
      tasks.push(task);
      return { cancel() {} };
    },
    // Like Herdr's cx.sleep: the script stops here and goes on in a later turn. Herdr abandons a
    // stretch of script that runs too long, and nothing after the point it is cut at ever runs:
    // with `limit` set, a stretch that reaches a sleep having counted more units of work than
    // that (slices.js `meter`) is taken as cut before it got there. The sleep never resolves,
    // its task is parked, and the stretch's watch is left open, as a cut stretch leaves it.
    // After hold(), sleeps wait for release().
    sleeps: 0,
    slept: [],
    limit: Infinity,
    held: null,
    sleep(ms = 0) {
      cx.sleeps++;
      cx.slept.push(ms);
      const abandoned = meter.spent > cx.limit;
      if (!abandoned && !cx.held) return Promise.resolve();
      taskContext.getStore()?.park();
      if (!abandoned) return new Promise((resolve) => cx.held.push(resolve));
      const watch = meter.at;
      queueMicrotask(() => {
        if (watch) watch.open = true;
      });
      return new Promise(() => {});
    },
    hold() {
      cx.held = [];
    },
    release() {
      const held = cx.held ?? [];
      cx.held = null;
      for (const resolve of held) resolve();
    },
    timer: {
      every(ms, fn) {
        timers.push({ ms, fn, every: true });
        return { cancel() {} };
      },
    },
    handles: 0,
    focused: 0,
    focus_handle() {
      if (cx.inRender) throw new Error("cx.focus_handle() during render");
      cx.handles++;
      return {
        focus() {
          if (cx.inRender) throw new Error("handle.focus() during render");
          cx.focused++;
        },
        is_focused: () => false,
        release: () => true,
      };
    },
    stopped: 0,
    stop_propagation() {
      cx.stopped++;
    },
    // Runs every repeating timer once and waits for what it started. A timer fires in a later
    // turn of the host than the handler a test just called: what that handler started runs on
    // to its next real wait first.
    async tick() {
      await new Promise((resolve) => setImmediate(resolve));
      for (const t of timers.filter((x) => x.every)) await t.fn(cx);
      await cx.settle();
    },
    async settle() {
      while (tasks.length) {
        const task = tasks.shift();
        await Promise.race([task.done, task.parked]);
      }
    },
  };
  return cx;
}

// Tree helpers.
// Accepts an element or a node already taken out of one.
export const nodeOf = (e) => e?.__node ?? (Array.isArray(e?.calls) ? e : null);

export function walk(e, visit) {
  const n = nodeOf(e);
  if (!n) return;
  visit(n);
  for (const k of n.kids) walk(k, visit);
}

export function all(e) {
  const out = [];
  walk(e, (n) => out.push(n));
  return out;
}

export const idOf = (n) => n.calls.find(([k]) => k === "id")?.[1][0];

export function byId(e, id) {
  return all(e).find((n) => idOf(n) === id) ?? null;
}

export function handlerOf(n, name) {
  const c = n?.calls.find(([k]) => k === name);
  return c ? c[1][c[1].length - 1] : null;
}

export function texts(e) {
  const out = [];
  const visit = (x) => {
    if (typeof x === "string") out.push(x);
    else nodeOf(x)?.kids.forEach(visit);
  };
  visit(e);
  return out;
}
