// The pictures in docs/examples: every image the captions page shows is there, every picture there
// is shown, each is a plain PNG (no text chunks), every link to the main README lands on a heading,
// and the main README links to the page.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const dir = new URL("../docs/examples/", import.meta.url);
const page = fs.readFileSync(new URL("README.md", dir), "utf8");
const readme = fs.readFileSync(new URL("../README.md", import.meta.url), "utf8");

test("every image the page shows exists, and every PNG in the folder is shown once", () => {
  const shown = [...page.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map((m) => m[1]);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".png")).sort();
  assert.ok(files.length > 0);
  for (const f of shown) assert.ok(fs.existsSync(new URL(f, dir)), f);
  assert.deepEqual([...shown].sort(), files);
});

test("each picture holds only IHDR, IDAT and IEND, with nothing after IEND", () => {
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".png"))) {
    const b = fs.readFileSync(new URL(f, dir));
    assert.equal(b.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", f);
    let i = 8, end = -1;
    const kinds = new Set();
    while (i < b.length) {
      const n = b.readUInt32BE(i), kind = b.subarray(i + 4, i + 8).toString("latin1");
      kinds.add(kind);
      i += 12 + n;
      if (kind === "IEND") { end = i; break; }
    }
    assert.deepEqual([...kinds].sort(), ["IDAT", "IEND", "IHDR"], f);
    assert.equal(end, b.length, `${f}: nothing after IEND`);
  }
});

test("every link to the main README lands on one of its headings, and the main README links to the page", () => {
  const slug = (h) => h.toLowerCase().replace(/[^a-z0-9 -]/g, "").trim().replace(/ /g, "-");
  const anchors = new Set([...readme.matchAll(/^#+ (.+)$/gm)].map((m) => slug(m[1])));
  const links = [...page.matchAll(/\]\(\.\.\/\.\.\/README\.md#([^)]+)\)/g)].map((m) => m[1]);
  assert.ok(links.length > 0);
  for (const a of links) assert.ok(anchors.has(a), a);
  assert.match(readme, /\]\(docs\/examples\/README\.md\)/);
});
