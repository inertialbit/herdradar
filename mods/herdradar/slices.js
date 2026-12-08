// Work in short slices. Herdr abandons a stretch of script that runs too long (from one return
// to the host to the next), and the code after it never runs. So everything sized by the history
// or by a provider's events is written as a generator that counts its work in units and pauses
// (a `yield`) at least every CHUNK units; whoever runs it returns to the host once a slice is
// spent. Work is counted (lines, events, rows, columns), never timed.
// A unit is about one history line or provider event through one pass; parsing a line counts
// PARSE_UNITS, and admitting a provider's line (its id, area and subs looked up and kept)
// ADMIT_UNITS.
// Pure module: no imports, no I/O.

// A slice ends at the first pause after this many units: about three fifths of what the 1 px
// layout of a dozen busy rows over 24 h counts.
export const SLICE = 24000;
// The most one stretch counts: a slice, and the one piece of work that takes it past its size.
// A piece is at most a chunk of lines, events, columns or groups, or one row's segments put end
// to end.
export const SLICE_MOST = SLICE + 8000;
// The slice after a sample or a build was abandoned.
export const SMALL_SLICE = SLICE / 8;
// A pass pauses at least this often: the smallest slice there is, used once work in small
// slices was abandoned too.
export const CHUNK = 1000;
export const PARSE_UNITS = 12;
export const ADMIT_UNITS = 4;

// The units counted since the last return to the host, the most any stretch counted and the
// number of returns (for the tests), and `at`: the watch of the stretch that last asked the
// host for something (`away`).
export const meter = { spent: 0, most: 0, rests: 0, at: null };

export function worked(units = 1) {
  meter.spent += units;
  if (meter.spent > meter.most) meter.most = meter.spent;
}

// Counts the items a loop has passed up to index `i`, `units` each, and says when to pause:
// every CHUNK units.
export function pauseAt(i, units = 1) {
  const every = Math.max(1, Math.floor(CHUNK / units));
  if (i % every !== every - 1) return false;
  worked(every * units);
  return true;
}
// The items of a loop of `n` passed after its last pause.
export const rest = (n, units = 1) => worked((n % Math.max(1, Math.floor(CHUNK / units))) * units);

// `list` sorted by `cmp` as Array.prototype.sort sorts it (equal items keep their order), as a
// generator that pauses every chunk of items it moves: a merge sort, so a long list is never
// sorted in one stretch. A new array; a list already in order is only read.
export function* sortSteps(list, cmp) {
  let ordered = true;
  for (let i = 1; i < list.length && ordered; i++) {
    if (pauseAt(i)) yield;
    ordered = cmp(list[i - 1], list[i]) <= 0;
  }
  let from = [...list];
  if (ordered) return from;
  let to = new Array(from.length), moved = 0;
  for (let width = 1; width < from.length; width *= 2) {
    for (let lo = 0; lo < from.length; lo += 2 * width) {
      const mid = Math.min(lo + width, from.length), hi = Math.min(lo + 2 * width, from.length);
      let a = lo, b = mid;
      for (let k = lo; k < hi; k++) {
        to[k] = a < mid && (b >= hi || cmp(from[a], from[b]) <= 0) ? from[a++] : from[b++];
        if (++moved % CHUNK === 0) {
          worked(CHUNK);
          yield;
        }
      }
    }
    [from, to] = [to, from];
  }
  worked(moved % CHUNK);
  return from;
}

// A watch says whether a stretch of one task's script is under way: `open` from begin() to
// end(), and not while the task waits for the host (`away`). A watch found open by a stretch the
// host began afterwards (a timer) was left by a stretch Herdr abandoned: nothing after the
// point it was cut at ever ran.
export const newWatch = () => ({ open: false });

export function begin(watch) {
  watch.open = true;
}

// The task's last stretch ends; with `last`, nothing is counted any more.
export function end(watch, last = false) {
  watch.open = false;
  if (last) meter.spent = 0;
}

// Asks the host for something (`ask()`: a file read, a sleep) and awaits the answer: the
// stretch under `watch` ends there and a new one begins when the answer comes, counting from
// nothing. Waiting, however long, is not work.
export async function away(watch, ask) {
  meter.at = watch;
  const answer = ask();
  end(watch);
  try {
    return await answer;
  } finally {
    meter.spent = 0;
    meter.rests++;
    begin(watch);
  }
}

// Runs `steps` (a generator) to its end at once: for work known to be small, and for callers
// outside Herdr.
export function finish(steps) {
  let r = steps.next();
  while (!r.done) r = steps.next();
  return r.value;
}

// Runs `steps` until it ends or `slice` units are spent: {done, value}.
export function advance(steps, slice) {
  for (;;) {
    const r = steps.next();
    if (r.done || meter.spent >= slice) return r;
  }
}

// Runs `steps` to its end, awaiting rest() (a return to the host) whenever a slice is spent.
export async function paced(steps, slice, rest) {
  for (;;) {
    const r = advance(steps, slice);
    if (r.done) return r.value;
    await rest();
  }
}
