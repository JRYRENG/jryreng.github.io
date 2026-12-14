import { test } from "node:test";
import assert from "node:assert/strict";
import { generateParticles, placeProjects, minPairGap, spiralTheta, GALAXY } from "../../src/simulation/layout.ts";
import { projects, type Project } from "../../src/config/projects.ts";
import { readFileSync, existsSync } from "node:fs";

test("particle data is deterministic and fills a square texture", () => {
  const a = generateParticles(5000, 7), b = generateParticles(5000, 7);
  assert.equal(a.size * a.size, a.count);
  assert.ok(a.count >= 5000);
  assert.deepEqual(a.galaxy.slice(0, 64), b.galaxy.slice(0, 64));
  for (const arr of [a.sphere, a.axis, a.galaxy, a.color]) assert.ok(arr.every(Number.isFinite));
});

test("galaxy has structure: most particles in arms that follow r = a·e^(bθ)", () => {
  const d = generateParticles(20000, 7);
  let arms = 0, near = 0;
  for (let i = 0; i < d.count; i++) {
    const [r, th, , kind] = d.galaxy.slice(i * 4, i * 4 + 4);
    if (kind !== 1) continue;
    arms++;
    // angular distance to the nearest arm centre line at this radius
    const off = ((th - spiralTheta(r)) % Math.PI + Math.PI) % Math.PI;
    if (Math.min(off, Math.PI - off) < 0.6) near++;
  }
  assert.ok(arms / d.count > 0.5, `arm share ${arms / d.count}`);
  assert.ok(near / arms > 0.85, `on-arm share ${near / arms}`);
  assert.ok(GALAXY.arms === 2);
});

const stub = (i: number, orbit?: Project["orbit"]): Project => ({
  id: `p${i}`, title: `P${i}`, slug: `p${i}`, category: "", summary: "", description: "", status: "in-development",
  palette: { primary: "#fff", highlight: "#fff", secondary: "#fff" }, icon: "x", motion: "still", orbit, tags: [], featured: false, available: false, visible: true,
});

test("explicit orbits are kept; new projects are placed without overlapping", () => {
  const list = [stub(0, { radius: 5, angle: 1, speed: 0.02, y: 0.5 }), ...Array.from({ length: 24 }, (_, i) => stub(i + 1))];
  const placed = placeProjects(list);
  assert.equal(placed.length, 25);
  assert.deepEqual({ ...placed[0], project: undefined }, { project: undefined, radius: 5, angle: 1, speed: 0.02, y: 0.5 });
  assert.ok(minPairGap(placed) >= 2.2 - 1e-9, `min gap ${minPairGap(placed)}`);
  assert.ok(placed.every(p => p.speed === 0.02), "all co-rotate, so spacing holds over time");
});

test("hidden projects are not placed", () => {
  const p = stub(1); p.visible = false;
  assert.equal(placeProjects([p, stub(2)]).length, 1);
});

test("registry: slime and CloudSynth launchable, other two placeholders, no Ford Math, real icons, safe spacing", () => {
  assert.deepEqual(projects.map(p => p.slug), ["cloudsynth", "triviature", "this-slime-has-no-brain", "freerange"]);
  assert.ok(!JSON.stringify(projects).toLowerCase().includes("ford"));
  for (const p of projects) {
    const LIVE: Record<string, string> = { slime: "./apps/slime/", cloudsynth: "./apps/cloudsynth/" }; // projects built in this repo
    const live = p.id in LIVE;
    assert.equal(p.status, live ? "available" : "in-development");
    assert.equal(p.available, live);
    assert.equal(p.url, live ? LIVE[p.id] : undefined, `${p.id} has no fabricated links`);
    if (live) assert.ok(existsSync(new URL(`../../${LIVE[p.id].slice(2)}index.html`, import.meta.url)), `${p.id} app exists`);
    assert.ok(!p.sourceUrl);
    assert.match(readFileSync(new URL(`../../src/design/icons/${p.icon}.svg`, import.meta.url), "utf8"), /<svg[^>]*viewBox/);
    assert.match(p.palette.primary, /^#[0-9A-F]{6}$/i);
  }
  const placed = placeProjects(projects);
  assert.ok(minPairGap(placed) >= 2.2, `min gap ${minPairGap(placed)}`);
  assert.ok(placed.every(p => p.radius > 3 && p.speed === 0.02), "clear of the black hole and co-rotating");
});
