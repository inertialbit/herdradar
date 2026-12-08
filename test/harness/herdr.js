// A fake of Herdr's file functions over a real temp folder, shaped like the
// `io` object store.js takes. It enforces writeTextFile's compare-and-swap
// faithfully and records every path it is asked about.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { taskContext } from "./gpui-kit.js";

export const HISTORY_DIR = "mods/herdradar/.history";
export const READ_LIMIT = 1048576;

export function fakeIo(dir = HISTORY_DIR) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdradar-"));
  const seen = [];
  const real = (p) => {
    seen.push(p);
    const abs = path.resolve(root, p);
    if (!abs.startsWith(root + path.sep)) throw new Error(`path escapes the sandbox: ${p}`);
    return abs;
  };
  const io = {
    dir,
    seen,
    root,
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    },
    // Like Herdr's: null for a missing path, a rejection for a folder or for a file
    // over 1 MiB (measured in Herdr).
    async readTextFile(p) {
      try {
        const abs = real(p);
        if (fs.statSync(abs).size > READ_LIMIT) throw new Error("`herdr.readTextFile`: file is larger than 1 MiB");
        return fs.readFileSync(abs, "utf8");
      } catch (e) {
        if (e.code === "ENOENT") return null;
        if (e.code === "EISDIR") throw new Error("`herdr.readTextFile`: Not a regular file");
        throw e;
      }
    },
    // Synchronous inside, so two callers cannot interleave between the
    // comparison and the write.
    async writeTextFile(p, text, expected) {
      const abs = real(p);
      if (expected === null) {
        fs.writeFileSync(abs, text, { flag: "wx" }); // rejects if it exists
        return null;
      }
      let current;
      try {
        current = fs.readFileSync(abs, "utf8");
      } catch (e) {
        if (e.code === "ENOENT") throw new Error("stale snapshot: file is gone");
        throw e;
      }
      if (current !== expected) throw new Error("stale snapshot: file changed");
      const tmp = `${abs}.tmp`;
      fs.writeFileSync(tmp, text);
      fs.renameSync(tmp, abs);
      return null;
    },
    // Like Herdr's fs/promises: a missing folder rejects with a plain Error, no `code`.
    async readdir(p) {
      try {
        return fs.readdirSync(real(p));
      } catch (e) {
        if (e.code === "ENOENT") throw new Error(`cannot list \`${path.basename(p)}\`: No such file or directory (os error 2)`);
        throw e;
      }
    },
    async unlink(p) {
      fs.unlinkSync(real(p));
    },
    async mkdir(p, options) {
      fs.mkdirSync(real(p), options);
    },
  };
  return io;
}

// Herdr's window() while Herdr is the window in front.
const inFront = () => ({ platform: "linux", titlebar: "none", buttons: false, maximized: false, fullscreen: false, active: true, visible: true });

// Herdr's focused(): the focused space, tab, pane and terminal.
const focusedPane = () => ({ space: "s1", tab: "tab-t1", pane: "p-t1", terminal: "t1", shown: null, agent: "t1", cwd: null, selection: null });

// A fake of the `herdr` module itself, for tests that load main.js (the test maps
// the bare "herdr" import to this file). `host` holds what each call returns;
// a test changes it before rendering. Files go through a fakeIo whose root is
// what appHome() returns, so nothing is written outside a temp folder.
export const host = {
  agents: [],
  terminals: [],
  // What panes() returns (every pane in every tab), and how many times it was called.
  panes: [],
  paneReads: 0,
  spaces: [],
  theme: {},
  checking: false,
  overlays: [],
  // run and closeOverlay calls, in order: ["run", name, args] or ["closeOverlay", id].
  actions: [],
  // Every setAgentOrder(addresses) call, in order.
  agentOrders: [],
  // What props() returns (Herdr adds `overlay` to an overlay copy's props).
  props: null,
  // shared()/setShared() values, and the nextCommand() calls waiting for a command.
  shared: {},
  waiting: [],
  io: null,
  failReads: false,
  // A predicate on the path: writes to matching files reject.
  failWrites: null,
  // What the fake localStorage holds; with storageThrows every call on it throws.
  storage: new Map(),
  storageThrows: false,
  // What settings() returns: Herdr's zoom among the app's settings.
  settings: { zoom: 1 },
  // What window() returns: Herdr's window state, `active` while Herdr is the window in front.
  window: inFront(),
  // What focused() returns: where Herdr's focus is.
  focused: focusedPane(),
  // What layout() returns: the shown layout with its saved sizes, or null.
  layout: null,
  // Called with each run(name, args) after it is recorded: a test's stand-in for what Herdr does.
  onRun: null,
  reset() {
    this.io?.cleanup();
    this.io = fakeIo();
    Object.assign(this, { agents: [], terminals: [], panes: [], paneReads: 0, spaces: [], theme: {}, checking: false, overlays: [], actions: [], agentOrders: [], props: null, shared: {}, waiting: [], failReads: false, failWrites: null, storage: new Map(), storageThrows: false, settings: { zoom: 1 }, window: inFront(), focused: focusedPane(), layout: null, onRun: null });
  },
};

// Herdr's bare `localStorage` (a browser's Storage: string values, null for a missing key).
const storageCall = (fn) => (...args) => {
  if (host.storageThrows) throw new Error("localStorage is not available");
  return fn(...args);
};
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: storageCall((k) => (host.storage.has(k) ? host.storage.get(k) : null)),
    setItem: storageCall((k, v) => void host.storage.set(k, String(v))),
    removeItem: storageCall((k) => void host.storage.delete(k)),
  },
});

export const agents = () => host.agents;
export const terminals = () => host.terminals;
export const spaces = () => host.spaces;
export function panes() {
  host.paneReads++;
  return host.panes;
}
export const theme = () => host.theme;
export const checking = () => host.checking;
export const appHome = () => host.io.root;
export const props = () => host.props;
export const settings = () => host.settings;
export const window = () => host.window;
export const focused = () => host.focused;
export const layout = () => host.layout;
export const shared = (key) => host.shared[key];
export function setShared(key, value) {
  host.shared[key] = value;
  return null;
}
// Like Herdr: a command reaches every copy waiting in nextCommand().
export function nextCommand() {
  taskContext.getStore()?.park();
  return new Promise((resolve) => host.waiting.push(resolve));
}
export async function sendCommand(command) {
  const waiting = host.waiting.splice(0);
  for (const resolve of waiting) resolve(command);
  await new Promise((r) => setImmediate(r));
}
export function run(name, args) {
  host.actions.push(["run", name, args]);
  host.onRun?.(name, args);
  return null;
}
export function setAgentOrder(addresses) {
  host.agentOrders.push([...addresses]);
  return null;
}
export function closeOverlay(id) {
  host.actions.push(["closeOverlay", id]);
  return null;
}
export function openOverlay(spec) {
  host.overlays.push(spec);
  return `overlay-${host.overlays.length}`;
}
export function readTextFile(p) {
  if (host.failReads) return Promise.reject(new Error("read failed"));
  return host.io.readTextFile(p);
}
export function writeTextFile(p, text, expected) {
  if (host.failWrites?.(p)) return Promise.reject(new Error("write failed"));
  return host.io.writeTextFile(p, text, expected);
}
