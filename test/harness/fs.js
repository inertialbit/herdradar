// A fake of Herdr's `fs/promises` for tests that load main.js (the test maps the bare
// "fs/promises" import to this file). It works on real files but fails the way Herdr's
// does: a missing folder rejects with a plain Error whose message names the folder and
// which carries no `code`.
import * as real from "node:fs/promises";
import path from "node:path";

const plain = (verb, p, e) =>
  e?.code === "ENOENT" ? new Error(`cannot ${verb} \`${path.basename(p)}\`: No such file or directory (os error 2)`) : e;

// Set `faults.readdir` to make every listing reject, as a folder Herdr cannot list does.
export const faults = { readdir: false };

export async function readdir(p) {
  if (faults.readdir) throw new Error(`cannot list \`${path.basename(p)}\`: Permission denied (os error 13)`);
  try {
    return await real.readdir(p);
  } catch (e) {
    throw plain("list", p, e);
  }
}
export async function unlink(p) {
  try {
    return await real.unlink(p);
  } catch (e) {
    throw plain("remove", p, e);
  }
}
export const mkdir = (p, options) => real.mkdir(p, options);
