import test from "node:test";
import assert from "node:assert/strict";
import { ticksDue } from "../../apps/slime/src/sim/clock.ts";

test("tick progress depends on elapsed time, not on frame rate", () => {
  for (const fps of [24, 30, 60, 144]) {
    let carry = 0, ticks = 0;
    const dt = 1000 / fps, frames = fps * 10;
    for (let k = 0; k < frames; k++) { const r = ticksDue(60, dt, carry, 1000); carry = r.carry; ticks += r.n; }
    assert.ok(Math.abs(ticks - 600) <= 1, `${fps} fps gave ${ticks} ticks in 10 s`);
  }
});
test("a stalled frame drops the backlog instead of spiralling", () => {
  const r = ticksDue(60, 5000, 0, 20);
  assert.equal(r.n, 20); assert.equal(r.behind, true); assert.equal(r.carry, 0);
});
