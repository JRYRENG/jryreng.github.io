/** Fixed-tick clock: how many whole ticks are due after `elapsedMs` at `rate` ticks/s, carrying the remainder.
 * Simulation progress depends only on wall time and rate, never on how often frames are drawn. */
export function ticksDue(rate: number, elapsedMs: number, carry: number, maxPerCall: number) {
  const exact = carry + (rate * Math.max(0, elapsedMs)) / 1000;
  const due = Math.floor(exact);
  const n = Math.min(due, maxPerCall);
  // when the machine is too slow, drop the backlog instead of spiralling (reported as "behind")
  return { n, carry: due > maxPerCall ? 0 : exact - due, behind: due > maxPerCall };
}
