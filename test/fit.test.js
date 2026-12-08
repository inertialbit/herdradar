// fit.js: the most a px-sized layout block may take in its column, from the layout Herdr gives
// (`layout()`, with its saved sizes) and the window's height in layout px.
import test from "node:test";
import assert from "node:assert/strict";
import { roomFor } from "../mods/herdradar/fit.js";

// The default layout's shape: a row; its side column holds an upper column (the header over the
// list, a divider between them) and the 72 px footer.
const left = (px, extra = {}) => ({
  id: "root", type: "row", divider: { width: 1, color: "border" }, children: [
    { id: "left", type: "column", size: { px: 320 }, children: [
      { id: "upper", type: "column", size: { weight: 1 }, divider: { width: 1, color: "border", hover: "accent" }, ...extra, children: [
        { id: "status", type: "block", size: { px }, min: 178 },
        { id: "timeline", type: "block", size: { weight: 1 }, min: 150 },
      ] },
      { id: "side-foot", type: "block", size: { px: 72 } },
    ] },
    { id: "work", type: "column", children: [{ id: "tabs", type: "block", size: { px: 30 } }] },
  ],
});

test("the most the header may take: the window less the footer, the divider and the list's least", () => {
  assert.deepEqual(roomFor(left(900), "status", 600), { px: 900, min: 178, most: 600 - 72 - 1 - 150 });
  assert.equal(roomFor(left(178), "status", 1000).most, 1000 - 72 - 1 - 150);
});

test("the default layout's 406 px header: cut to 377 px in a 600 px window, so the list keeps its 150 px; left alone in an 820 px one", () => {
  assert.deepEqual(roomFor(left(406), "status", 600), { px: 406, min: 178, most: 600 - 72 - 1 - 150 });
  assert.equal(600 - 72 - 1 - 150, 377);
  const tall = roomFor(left(406), "status", 820);
  assert.equal(tall.most, 820 - 72 - 1 - 150);
  assert.ok(tall.px <= tall.most, "406 fits: nothing to cut");
  assert.equal(406 + 1 + 150 + 72, 629, "the least window height that leaves 406 whole");
});

test("a gap and a padding count, a hidden sibling does not", () => {
  const tree = left(900, { gap: 4, padding: [6, 0] });
  assert.equal(roomFor(tree, "status", 600).most, 600 - 72 - 6 * 2 - 4 - 1 - 150);
  const hidden = left(900);
  hidden.children[0].children[1].hidden = true;
  assert.equal(roomFor(hidden, "status", 600).most, 600 - 1 - 150, "no footer");
  const alone = left(900);
  alone.children[0].children[0].children[1].hidden = true;
  assert.equal(roomFor(alone, "status", 600).most, 600 - 72, "no list, no divider");
});

test("a column straight in the root, and padding on the root", () => {
  const tree = { id: "root", type: "column", padding: 10, children: [
    { id: "status", type: "block", size: { px: 400 }, min: 106 },
    { id: "list", type: "block", size: { weight: 1 }, min: 150 },
  ] };
  assert.deepEqual(roomFor(tree, "status", 500), { px: 400, min: 106, most: 500 - 20 - 150 });
});

test("nothing for a block that is missing, hidden, weight-sized, not in a column, or under a column that is not the only flexible child", () => {
  assert.equal(roomFor(left(900), "nowhere", 600), null);
  assert.equal(roomFor(null, "status", 600), null);
  const hidden = left(900);
  hidden.children[0].children[0].children[0].hidden = true;
  assert.equal(roomFor(hidden, "status", 600), null);
  const weight = left(900);
  weight.children[0].children[0].children[0].size = { weight: 1 };
  assert.equal(roomFor(weight, "status", 600), null);
  assert.equal(roomFor(left(900), "tabs", 600)?.most ?? null, 600, "a px block in a column straight under the row");
  const inRow = { id: "root", type: "row", children: [{ id: "status", type: "block", size: { px: 200 } }] };
  assert.equal(roomFor(inRow, "status", 600), null);
  const shared = left(900);
  shared.children[0].children.push({ id: "more", type: "block", size: { weight: 1 } });
  assert.equal(roomFor(shared, "status", 600), null, "two flexible blocks share the column's height in a way not known");
  assert.equal(roomFor(left(900), "status", 0), null);
});

test("a sibling with a `min` counts at its `min`, though a saved drag gave it a px size; one with no `min` at its px", () => {
  const tree = left(900);
  tree.children[0].children[0].children[1].size = { px: 527 };
  assert.equal(roomFor(tree, "status", 600).most, 377);
});
