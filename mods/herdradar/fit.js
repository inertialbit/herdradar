// Pure: how tall a px-sized layout block may be so that every other child of its column keeps its
// least, read from the layout as Herdr gives it (`layout()`, with its saved sizes) and the window's
// height in layout px. Herdr's layout nodes: `size` {px} or {weight}, `min`, `hidden`, `padding`
// (px, or [vertical, horizontal]), and on a row or column `gap` and `divider` {width} between
// its children.

const shown = (n) => n && typeof n === "object" && n.hidden !== true;
const kids = (n) => (Array.isArray(n?.children) ? n.children.filter(shown) : []);
const vpad = (n) => {
  const p = n?.padding;
  if (typeof p === "number") return p;
  if (Array.isArray(p) && typeof p[0] === "number") return p[0];
  return 0;
};
const px = (n) => (typeof n?.size?.px === "number" ? n.size.px : null);
// The least a child takes: its min (a saved drag may have given a flexible child a px size too),
// else its px, else nothing.
const least = (n) => (typeof n?.min === "number" ? n.min : px(n) ?? 0);
// What a column spends between its shown children.
const between = (col, count) => Math.max(0, count - 1) * ((Number(col.gap) || 0) + (Number(col.divider?.width) || 0));

// The path from `node` to the node with `id`, or null.
function pathTo(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return [node];
  for (const c of Array.isArray(node.children) ? node.children : []) {
    const rest = pathTo(c, id);
    if (rest) return [node, ...rest];
  }
  return null;
}

// The height inside `path`'s last node, its padding taken off; null where it is not known (a
// flexible child that shares its column's height with another).
function innerOf(path, height) {
  let outer = height;
  for (let i = 0; i < path.length; i++) {
    const n = path[i];
    if (i > 0) {
      const parent = path[i - 1];
      if (parent.type === "column") {
        if (px(n) !== null) outer = px(n);
        else {
          const all = kids(parent);
          const others = all.filter((c) => c !== n);
          if (others.some((c) => px(c) === null)) return null;
          outer = outer - others.reduce((s, c) => s + least(c), 0) - between(parent, all.length);
        }
      }
    }
    outer -= 2 * vpad(n);
  }
  return outer;
}

// The block `id`: {px, min, most}, `most` the tallest it may be with every other shown child of
// its column at its least; null for a block that is missing, hidden, not px-sized or not in a
// column, or a column whose height is not known.
export function roomFor(tree, id, height) {
  if (!(height > 0)) return null;
  const path = pathTo(tree, id);
  if (!path || path.length < 2) return null;
  const node = path.at(-1), parent = path.at(-2);
  if (!path.every(shown) || parent.type !== "column" || px(node) === null) return null;
  const inner = innerOf(path.slice(0, -1), height);
  if (inner === null) return null;
  const all = kids(parent);
  const others = all.filter((c) => c !== node);
  const most = inner - others.reduce((s, c) => s + least(c), 0) - between(parent, all.length);
  return { px: px(node), min: typeof node.min === "number" ? node.min : 0, most };
}
