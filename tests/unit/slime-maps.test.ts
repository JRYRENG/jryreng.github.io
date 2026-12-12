import test from "node:test";
import assert from "node:assert/strict";
import { PRESETS, mapToJSON, mapFromJSON, imageToMap, geojsonToMap, terrainMap, mazeMap, tokyoMap } from "../../apps/slime/src/maps/maps.ts";
import { costRaster, reference } from "../../apps/slime/src/graph/network.ts";

test("every preset round-trips through the versioned JSON format and has connectable terminals", () => {
  for (const [name, make] of Object.entries(PRESETS)) {
    const m = make(), back = mapFromJSON(mapToJSON(m));
    assert.deepEqual(back.env, m.env, name); assert.equal(back.food.length, m.food.length);
    const terms = m.food.map(f => ({ x: f.x, y: f.y })), ref = reference(terms, costRaster(m.env, true), m.w, m.h);
    assert.equal(ref.unreachable.length, 0, `${name} has unreachable terminals`);
    assert.ok(name === "Empty dish" ? !m.colonies.length && !m.food.length : m.colonies.length >= 1, name);   // the Build starting point is empty on purpose
  }
});
test("generators are seeded", () => {
  assert.deepEqual(terrainMap(5).env, terrainMap(5).env); assert.notDeepEqual(terrainMap(5).env, terrainMap(6).env);
  assert.deepEqual(mazeMap(2).env, mazeMap(2).env);
});
test("Tokyo map is labelled as a schematic reconstruction", () => {
  const m = tokyoMap(); assert.match(m.name, /schematic/i); assert.match(m.note ?? "", /not surveyed/i);
});
test("invalid imports are rejected with a reason", () => {
  assert.throws(() => mapFromJSON("{"), /valid JSON/);
  assert.throws(() => mapFromJSON(JSON.stringify({ format: "x" })), /Not a slime map/);
  assert.throws(() => mapFromJSON(JSON.stringify({ format: "jryreng-slime-map", version: 9 })), /version/);
  const m = JSON.parse(mapToJSON(PRESETS["Open dish"]())); m.env[1] += 5;
  assert.throws(() => mapFromJSON(JSON.stringify(m)), /size|Corrupt/);
  m.env[1] -= 5; m.food.push({ x: 9999, y: 1, r: 3 });
  assert.throws(() => mapFromJSON(JSON.stringify(m)), /outside/);
  assert.throws(() => geojsonToMap('{"type":"FeatureCollection","features":[]}', ""), /attribution/);
  assert.throws(() => geojsonToMap('{"type":"Feature"}', "me"), /FeatureCollection/);
});
test("image import thresholds dark pixels into walls; GeoJSON points become food", () => {
  const w = 4, h = 4, px = new Uint8ClampedArray(w * h * 4).fill(255); px.fill(0, 0, 4 * 4); for (let i = 3; i < px.length; i += 4) px[i] = 255;
  const m = imageToMap(px, w, h, 0.5, false); assert.deepEqual([...m.env.slice(0, 4)], [1, 1, 1, 1]); assert.equal(m.env[5], 0);
  const g = geojsonToMap(JSON.stringify({ type: "FeatureCollection", features: [{ type: "Feature", properties: { name: "A" }, geometry: { type: "Point", coordinates: [0, 0] } }, { type: "Feature", geometry: { type: "Point", coordinates: [1, 1] } }] }), "Test data, CC0");
  assert.equal(g.food.length, 2); assert.equal(g.attribution, "Test data, CC0");
});
