// Maps: presets, procedural terrain, maze, Tokyo-inspired schematic, synthetic city, imports, versioned save/load.
import { CELL, type Food } from "../sim/engine.ts";

export interface MapFood extends Food { terminal?: boolean; label?: string }
export interface MapData {
  format: "jryreng-slime-map"; version: 1; name: string; w: number; h: number;
  env: Uint8Array; food: MapFood[]; colonies: { x: number; y: number; r: number; n: number }[];
  note?: string; attribution?: string;
}

const rng = (seed: number) => { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; };
const food = (x: number, y: number, label?: string, r = 4): MapFood => ({ x, y, r, amount: 1, max: 1, consumable: false, label });
export const W = 400, H = 280;
function blank(name: string): MapData { return { format: "jryreng-slime-map", version: 1, name, w: W, h: H, env: new Uint8Array(W * H), food: [], colonies: [] }; }
function disc(env: Uint8Array, w: number, h: number, x: number, y: number, r: number, cell: number) {
  for (let yy = Math.max(0, Math.floor(y - r)); yy <= Math.min(h - 1, y + r); yy++) for (let xx = Math.max(0, Math.floor(x - r)); xx <= Math.min(w - 1, x + r); xx++)
    if ((xx - x) ** 2 + (yy - y) ** 2 <= r * r) env[yy * w + xx] = cell;
}

export function openMap(): MapData {
  const m = blank("Open dish");
  m.food = [food(90, 70), food(310, 62), food(345, 200), food(200, 238), food(62, 196), food(215, 120)];
  m.colonies = [{ x: 200, y: 145, r: 25, n: 5000 }];
  return m;
}

/** Value-noise terrain: favourable valleys, difficult ridges, a few lakes and light (hazard) patches. Seeded. */
export function terrainMap(seed = 7): MapData {
  const m = blank(`Procedural terrain · seed ${seed}`), r = rng(seed), G = 9, gw = Math.ceil(W / 40) + 2, gh = Math.ceil(H / 40) + 2;
  const grid = Array.from({ length: G }, () => Float32Array.from({ length: gw * gh }, r));
  const sm = (t: number) => t * t * (3 - 2 * t);
  const noise = (x: number, y: number, o: number) => {
    const s = 40 / 2 ** o, gx = x / s, gy = y / s, ix = Math.floor(gx) % (gw - 1), iy = Math.floor(gy) % (gh - 1), fx = sm(gx % 1), fy = sm(gy % 1), g = grid[o];
    const a = g[iy * gw + ix], b = g[iy * gw + ix + 1], c = g[(iy + 1) * gw + ix], d = g[(iy + 1) * gw + ix + 1];
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = noise(x, y, 0) * 0.6 + noise(x, y, 1) * 0.3 + noise(x, y, 2) * 0.1;
    m.env[y * W + x] = v < 0.22 ? CELL.WATER : v < 0.34 ? CELL.FAST : v > 0.8 ? CELL.HAZARD : v > 0.68 ? CELL.ROUGH : CELL.OPEN;
  }
  for (let k = 0; k < 7; k++) {
    for (let t = 0; t < 50; t++) {
      const x = 20 + r() * (W - 40), y = 20 + r() * (H - 40);
      if (m.env[Math.floor(y) * W + Math.floor(x)] === CELL.OPEN || m.env[Math.floor(y) * W + Math.floor(x)] === CELL.FAST) { m.food.push(food(Math.floor(x) + 0.5, Math.floor(y) + 0.5)); break; }
    }
  }
  const c = m.food[0]; m.colonies = [{ x: c.x, y: c.y, r: 14, n: 5000 }];
  return m;
}

/** Seeded recursive-backtracker maze; food in four far corridors, colony at the entrance. */
export function mazeMap(seed = 3): MapData {
  const m = blank(`Maze · seed ${seed}`), r = rng(seed), cs = 28, cw = Math.floor(W / cs), ch = Math.floor(H / cs), seen = new Uint8Array(cw * ch);
  m.env.fill(CELL.WALL);
  const carve = (x0: number, y0: number, x1: number, y1: number) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m.env[y * W + x] = CELL.OPEN; };
  const wall = 5, st: number[] = [0]; seen[0] = 1;
  carve(wall, wall, cs, cs);
  while (st.length) {
    const c = st[st.length - 1], cx = c % cw, cy = (c / cw) | 0;
    const nb = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => [cx + dx, cy + dy]).filter(([x, y]) => x >= 0 && y >= 0 && x < cw && y < ch && !seen[y * cw + x]);
    if (!nb.length) { st.pop(); continue; }
    const [nx, ny] = nb[Math.floor(r() * nb.length)];
    seen[ny * cw + nx] = 1; st.push(ny * cw + nx);
    carve(Math.min(cx, nx) * cs + wall, Math.min(cy, ny) * cs + wall, Math.max(cx, nx) * cs + cs, Math.max(cy, ny) * cs + cs);
  }
  const mid = (cx: number, cy: number) => food(cx * cs + (cs + wall) / 2, cy * cs + (cs + wall) / 2);
  m.food = [mid(0, 0), mid(cw - 1, 0), mid(cw - 1, ch - 1), mid(0, ch - 1), mid(Math.floor(cw / 2), Math.floor(ch / 2))];
  m.colonies = [{ x: W / 2, y: H / 2, r: 600, n: 9000 }];   // distributed start: the maze begins fully covered (as in Nakagaki 2000)
  return m;
}

/** Tokyo-inspired reconstruction. Schematic: city centres are public coordinates rounded to 0.01°, projected
 * equirectangularly; the coastline is a hand-drawn approximation. Not surveyed, not the original experiment's layout. */
export const TOKYO_CITIES: [string, number, number][] = [
  ["Tokyo", 139.77, 35.68], ["Yokohama", 139.64, 35.44], ["Kawasaki", 139.70, 35.53], ["Chiba", 140.12, 35.61], ["Saitama", 139.65, 35.86],
  ["Hachioji", 139.32, 35.66], ["Tachikawa", 139.41, 35.70], ["Kawagoe", 139.49, 35.93], ["Narita", 140.32, 35.78], ["Kashiwa", 139.97, 35.87],
  ["Funabashi", 139.98, 35.69], ["Kisarazu", 139.92, 35.38], ["Yokosuka", 139.67, 35.28], ["Fujisawa", 139.49, 35.34], ["Machida", 139.45, 35.55],
  ["Tsukuba", 140.11, 36.08], ["Kumagaya", 139.39, 36.15], ["Ichihara", 140.12, 35.50],
];
const BAY: [number, number][] = [[139.78, 35.64], [139.86, 35.66], [139.98, 35.67], [140.07, 35.62], [140.08, 35.53], [140.00, 35.45], [139.90, 35.36], [139.84, 35.27],
  [139.80, 35.18], [140.40, 35.10], [140.40, 35.0], [139.0, 35.0], [139.0, 35.24], [139.55, 35.29], [139.65, 35.25], [139.70, 35.31], [139.68, 35.42], [139.72, 35.52], [139.76, 35.58]];
export function tokyoMap(): MapData {
  const m = blank("Tokyo-inspired reconstruction (schematic)"), lon0 = 139.15, lon1 = 140.45, lat0 = 35.12, lat1 = 36.22;
  const px = (lon: number) => ((lon - lon0) / (lon1 - lon0)) * (W - 20) + 10, py = (lat: number) => ((lat1 - lat) / (lat1 - lat0)) * (H - 20) + 10;
  const poly = BAY.map(([lo, la]) => [px(lo), py(la)]);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inPoly(x + 0.5, y + 0.5, poly)) m.env[y * W + x] = CELL.WATER;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x < px(139.27) && m.env[y * W + x] === CELL.OPEN) m.env[y * W + x] = CELL.HAZARD;   // western mountains as illuminated (avoided) ground
  m.food = TOKYO_CITIES.map(([n, lo, la]) => food(Math.floor(px(lo)) + 0.5, Math.floor(py(la)) + 0.5, n, 3));
  m.colonies = [{ x: m.food[0].x, y: m.food[0].y, r: 12, n: 5000 }];
  m.note = "Schematic reconstruction inspired by the Tokyo rail experiment. City centres are public coordinates rounded to 0.01°; the coastline is hand-drawn. Not surveyed.";
  return m;
}

/** A clearly synthetic city: street grid (favourable), dense blocks (difficult), a river with bridges, plazas as food. */
export function syntheticCity(seed = 11): MapData {
  const m = blank("Sample city (synthetic)"), r = rng(seed);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) m.env[y * W + x] = x % 32 < 4 || y % 28 < 4 ? CELL.FAST : CELL.ROUGH;
  for (let x = 0; x < W; x++) { const yc = 150 + Math.sin(x / 50) * 25; for (let y = Math.floor(yc - 7); y < yc + 7; y++) if (y >= 0 && y < H && x % 96 > 8) m.env[y * W + x] = CELL.WATER; }
  for (let k = 0; k < 9; k++) {
    const bx = 1 + Math.floor(r() * 11), by = 1 + Math.floor(r() * 9), x = bx * 32 + 18, y = by * 28 + 16;
    if (m.env[y * W + x] === CELL.WATER) continue;
    disc(m.env, W, H, x, y, 9, CELL.OPEN); m.food.push(food(x + 0.5, y + 0.5, `Plaza ${m.food.length + 1}`));
  }
  m.colonies = [{ x: W / 2, y: H / 2, r: 600, n: 9000 }];   // distributed start across the city
  m.note = "Synthetic fixture generated in code. Not a real place."; m.attribution = "Synthetic data, JRYRENG";
  return m;
}

export const PRESETS: Record<string, () => MapData> = { "Empty dish": () => ({ ...blank("Empty dish"), note: "Nothing here yet. Place a spore and some food." }), "Open dish": openMap, "Procedural terrain": () => terrainMap(7), Maze: () => mazeMap(3), "Tokyo-inspired (schematic)": tokyoMap, "Sample city (synthetic)": () => syntheticCity(11) };

export function inPoly(x: number, y: number, poly: number[][]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// ---------------- imports ----------------
/** RGBA image (already resampled to w×h) → walls where dark (or light when invert). */
export function imageToMap(rgba: Uint8ClampedArray, w: number, h: number, threshold: number, invert: boolean, name = "Imported image"): MapData {
  if (rgba.length !== w * h * 4) throw new Error("Image data does not match the requested size");
  const m: MapData = { format: "jryreng-slime-map", version: 1, name, w, h, env: new Uint8Array(w * h), food: [], colonies: [] };
  for (let i = 0; i < w * h; i++) {
    const l = (0.2126 * rgba[4 * i] + 0.7152 * rgba[4 * i + 1] + 0.0722 * rgba[4 * i + 2]) / 255, a = rgba[4 * i + 3] / 255;
    const dark = l * a + (1 - a) < threshold;
    m.env[i] = dark !== invert ? CELL.WALL : CELL.OPEN;
  }
  m.note = "Imported image. Place food (terminals) and a colony with the editor tools.";
  return m;
}

/** GeoJSON: polygons → walls (water polygons → water), lines → favourable corridors, points → food. Attribution required. */
export function geojsonToMap(text: string, attribution: string, w = W, h = H): MapData {
  if (!attribution.trim()) throw new Error("GeoJSON import needs an attribution (data source and licence)");
  let gj: { type?: string; features?: { geometry?: { type: string; coordinates: unknown }; properties?: Record<string, unknown> }[] };
  try { gj = JSON.parse(text); } catch { throw new Error("Not valid JSON"); }
  if (gj.type !== "FeatureCollection" || !Array.isArray(gj.features)) throw new Error("Expected a GeoJSON FeatureCollection");
  const pts: number[][] = [];
  const walk = (c: unknown): void => { if (Array.isArray(c) && typeof c[0] === "number") pts.push(c as number[]); else if (Array.isArray(c)) c.forEach(walk); };
  for (const f of gj.features) if (f.geometry) walk(f.geometry.coordinates);
  if (!pts.length) throw new Error("No coordinates found");
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (!isFinite(x) || !isFinite(y)) throw new Error("Invalid coordinate"); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const s = Math.min((w - 20) / (x1 - x0 || 1), (h - 20) / (y1 - y0 || 1)), ox = (w - (x1 - x0) * s) / 2, oy = (h - (y1 - y0) * s) / 2;
  const P = ([x, y]: number[]) => [ox + (x - x0) * s, oy + (y1 - y) * s];
  const m: MapData = { format: "jryreng-slime-map", version: 1, name: "Imported GeoJSON", w, h, env: new Uint8Array(w * h), food: [], colonies: [], attribution };
  const line = (a: number[], b: number[]) => { const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2) + 1; for (let k = 0; k <= n; k++) disc(m.env, w, h, a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, 1, CELL.FAST); };
  for (const f of gj.features) {
    const g = f.geometry; if (!g) continue;
    const water = /water|river|lake|sea/i.test(JSON.stringify(f.properties ?? {}));
    const polys = g.type === "Polygon" ? [g.coordinates as number[][][]] : g.type === "MultiPolygon" ? (g.coordinates as number[][][][]) : [];
    for (const poly of polys) {
      const ring = poly[0].map(P);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inPoly(x + 0.5, y + 0.5, ring)) m.env[y * w + x] = water ? CELL.WATER : CELL.WALL;
    }
    const lines = g.type === "LineString" ? [g.coordinates as number[][]] : g.type === "MultiLineString" ? (g.coordinates as number[][][]) : [];
    for (const l of lines) for (let k = 1; k < l.length; k++) line(P(l[k - 1]), P(l[k]));
    if (g.type === "Point") { const [x, y] = P(g.coordinates as number[]); m.food.push(food(Math.floor(x) + 0.5, Math.floor(y) + 0.5, String(f.properties?.name ?? ""))); }
  }
  for (const f of m.food) disc(m.env, w, h, f.x, f.y, f.r, CELL.OPEN);
  if (m.food.length) m.colonies = [{ x: m.food[0].x, y: m.food[0].y, r: 12, n: 5000 }];
  return m;
}

// ---------------- serialization ----------------
function rle(a: Uint8Array) { const out: number[] = []; for (let i = 0; i < a.length;) { let j = i; while (j < a.length && a[j] === a[i] && j - i < 65535) j++; out.push(a[i], j - i); i = j; } return out; }
function unrle(r: number[], n: number) {
  const a = new Uint8Array(n); let p = 0;
  for (let i = 0; i < r.length; i += 2) { if (r[i] > 7 || p + r[i + 1] > n) throw new Error("Corrupt terrain data"); a.fill(r[i], p, p + r[i + 1]); p += r[i + 1]; }
  if (p !== n) throw new Error("Terrain data has the wrong size");
  return a;
}
export function mapToJSON(m: MapData) { return JSON.stringify({ ...m, env: rle(m.env) }); }
export function mapFromJSON(text: string): MapData {
  let o: Record<string, unknown>;
  try { o = JSON.parse(text); } catch { throw new Error("Not valid JSON"); }
  if (o.format !== "jryreng-slime-map") throw new Error("Not a slime map file");
  if (o.version !== 1) throw new Error(`Unsupported map version ${String(o.version)}`);
  const w = Number(o.w), h = Number(o.h);
  if (!(w >= 16 && h >= 16 && w <= 1024 && h <= 1024)) throw new Error("Map size must be 16–1024 cells");
  if (!Array.isArray(o.food) || !Array.isArray(o.colonies) || !Array.isArray(o.env)) throw new Error("Map is missing food, colonies or terrain");
  const ok = (v: unknown, max: number) => typeof v === "number" && v >= 0 && v <= max;
  for (const f of o.food as MapFood[]) if (!ok(f.x, w) || !ok(f.y, h) || !ok(f.r, 50)) throw new Error("Food outside the map");
  for (const c of o.colonies as MapData["colonies"]) if (!ok(c.x, w) || !ok(c.y, h) || !ok(c.r, 2048) || !ok(c.n, 120000)) throw new Error("Colony outside the map");
  return { ...(o as unknown as MapData), w, h, env: unrle(o.env as number[], w * h) };
}

export const SHARE_LIMIT = 8000;   // characters in the URL hash
async function pipe(data: Uint8Array, t: CompressionStream | DecompressionStream) {
  return new Uint8Array(await new Response(new Blob([data as BlobPart]).stream().pipeThrough(t)).arrayBuffer());
}
export async function mapToHash(m: MapData) {
  const z = await pipe(new TextEncoder().encode(mapToJSON(m)), new CompressionStream("gzip"));
  let s = ""; for (const b of z) s += String.fromCharCode(b);
  const out = btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  if (out.length > SHARE_LIMIT) throw new Error(`This map is too detailed for a link (${out.length} characters, limit ${SHARE_LIMIT}). Save it as a file instead.`);
  return out;
}
export async function mapFromHash(h: string) {
  const b = atob(h.replace(/-/g, "+").replace(/_/g, "/")), z = Uint8Array.from(b, c => c.charCodeAt(0));
  return mapFromJSON(new TextDecoder().decode(await pipe(z, new DecompressionStream("gzip"))));
}

/** The competition's single compact spore: the map's first colony, radius at most 15, centred on the nearest open cell
 *  (maps like Maze seed the whole world, which would leave nothing to race for). Both players grow from it. */
export function raceSpore(m: MapData) {
  const c = m.colonies[0], r = Math.min(c.r, 15), x0 = Math.round(c.x), y0 = Math.round(c.y);
  const open = (x: number, y: number) => x >= 0 && y >= 0 && x < m.w && y < m.h && m.env[y * m.w + x] !== CELL.WALL && m.env[y * m.w + x] !== CELL.WATER;
  for (let d = 0; d < Math.max(m.w, m.h); d++) for (let dy = -d; dy <= d; dy++) for (let dx = -d; dx <= d; dx++)
    if (Math.max(Math.abs(dx), Math.abs(dy)) === d && open(x0 + dx, y0 + dy)) return { x: x0 + dx + 0.5, y: y0 + dy + 0.5, r, n: Math.min(c.n, 5000) };
  return { ...c, r };
}

/** Random terrain for Build: the procedural landscape (lakes, favourable valleys, difficult ground) with its highest ridges
 *  as rock walls, leaving a clear ring around every spore and food already placed. */
export function randomTerrain(m: MapData, seed: number) {
  const t = terrainMap(seed).env, keep = [...m.food.map(f => ({ x: f.x, y: f.y, r: f.r + 6 })), ...m.colonies.map(c => ({ x: c.x, y: c.y, r: Math.min(c.r, 40) + 6 }))];
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
    const i = y * m.w + x, v = y < H && x < W ? t[y * W + x] : CELL.OPEN;
    m.env[i] = keep.some(k => (x - k.x) ** 2 + (y - k.y) ** 2 <= k.r * k.r) ? CELL.OPEN : v === CELL.HAZARD ? CELL.WALL : v;
  }
}
