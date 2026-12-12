import { test } from "node:test";
import assert from "node:assert/strict";
import { Engine, CELL } from "../../apps/slime/src/sim/engine.ts";

const sum = (a: Float32Array) => a.reduce((s, v) => s + v, 0);
function world(seed = 42) {
  const e = new Engine(80, 60, seed);
  e.spawn(40, 30, 10, 400);
  e.addFood({ x: 10, y: 10, r: 3, amount: 1, max: 1, consumable: true });
  e.addFood({ x: 70, y: 50, r: 3, amount: 1, max: 1, consumable: false });
  return e;
}

test("same seed, same run: agents and fields match exactly", () => {
  const a = world(), b = world();
  for (let i = 0; i < 40; i++) { a.step(); b.step(); }
  assert.equal(a.n, b.n);
  assert.deepEqual(a.ax.slice(0, a.n), b.ax.slice(0, b.n));
  assert.deepEqual(a.C, b.C);
  assert.equal(a.rng, b.rng);
  const c = world(7); for (let i = 0; i < 40; i++) c.step();
  assert.notDeepEqual(a.ax.slice(0, a.n), c.ax.slice(0, c.n), "different seed differs");
});

test("checkpoint and restore continue identically (including RNG)", () => {
  const a = world();
  for (let i = 0; i < 25; i++) a.step();
  const b = Engine.restore(a.checkpoint());
  for (let i = 0; i < 25; i++) { a.step(); b.step(); }
  assert.deepEqual(b.ax.slice(0, b.n), a.ax.slice(0, a.n));
  assert.deepEqual(b.C, a.C);
  assert.deepEqual(b.food, a.food);
  assert.throws(() => Engine.restore({ ...a.checkpoint(), version: 2 as 1 }), /version 1/);
  assert.throws(() => Engine.restore({ ...a.checkpoint(), C: new Float32Array(3) }), /wrong size/);
});

test("diffusion conserves mass with no sources, no decay and walls (no-flux)", () => {
  const e = new Engine(40, 30, 1, { persistence: 1, diffusion: 1, deposit: 0 });
  e.paint(20, 15, 4, CELL.WALL);
  e.C[5 * 40 + 5] = 10; e.C[25 * 40 + 30] = 5;
  const m0 = sum(e.C);
  for (let i = 0; i < 200; i++) e.step();
  assert.ok(Math.abs(sum(e.C) - m0) < 1e-3, `mass ${sum(e.C)} vs ${m0}`);
  assert.ok(e.C.every(v => v >= 0 && Number.isFinite(v)), "positive and finite");
});

test("no leakage of trail or chemicals through a wall", () => {
  const e = new Engine(40, 20, 1, { persistence: 1, diffusion: 1 });
  for (let y = 0; y < 20; y++) e.env[y * 40 + 20] = CELL.WALL;
  e.C[10 * 40 + 5] = 100; e.addFood({ x: 5, y: 5, r: 2, amount: 1, max: 1, consumable: false });
  for (let i = 0; i < 300; i++) e.step();
  for (let y = 0; y < 20; y++) for (let x = 20; x < 40; x++) { assert.equal(e.C[y * 40 + x], 0); assert.equal(e.A[y * 40 + x], 0); }
});

test("fast agents never tunnel through a one-cell wall", () => {
  const e = new Engine(60, 40, 3, { speed: 3.9, noise: 1.5 });
  for (let y = 0; y < 40; y++) e.env[y * 60 + 30] = CELL.WALL;
  e.spawn(12, 20, 8, 800);
  for (let i = 0; i < 300; i++) { e.step(); for (let k = 0; k < e.n; k++) assert.ok(e.ax[k] < 30, "crossed the wall"); }
  assert.ok(e.n > 0);
});

test("consumable food depletes and never goes negative; permanent food does not", () => {
  const e = new Engine(40, 40, 5, { consumeRate: 0.05 });
  e.addFood({ x: 20, y: 20, r: 4, amount: 1, max: 1, consumable: true });
  e.addFood({ x: 6, y: 6, r: 3, amount: 1, max: 1, consumable: false });
  e.spawn(20, 20, 4, 300);
  for (let i = 0; i < 200; i++) e.step();
  assert.equal(e.food[0].amount, 0);
  assert.equal(e.food[1].amount, 1);
});

test("damage removes agents and trail inside the disc only", () => {
  const e = world();
  for (let i = 0; i < 30; i++) e.step();
  e.damage(40, 30, 6);
  for (let k = 0; k < e.n; k++) assert.ok((e.ax[k] - 40) ** 2 + (e.ay[k] - 30) ** 2 > 36);
  assert.equal(e.C[30 * 80 + 40], 0);
});
