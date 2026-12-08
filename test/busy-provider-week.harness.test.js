// A busy week of history with a provider that was busy all week: the work is done in slices,
// counted in units of work per stretch (slices.js `meter`), never timed.
import test from "node:test";
import { START, withClock, providerInSlices } from "./harness/busy-copy.js";

test("a week of a busy provider's lines is read, laid over the bars and drawn in slices: no stretch counts more than a slice and one piece of work", async () => {
  await withClock(START(), (clock) => providerInSlices(clock, "7d", 1600, 7));
});
