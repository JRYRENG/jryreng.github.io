// Visual settings only. Nothing here reaches the simulation: changing a colour, an opacity or a layer
// toggle never changes agent behaviour. Physics lives in sim/engine.ts Params.

export interface Palette { name: string; stops: string[] }  // shadow, main, highlight (Spectrum has five)
export const PALETTES: Palette[] = [
  { name: "Mint", stops: ["#91C6A9", "#BCE3CD", "#D5EDCE"] },
  { name: "Rose", stops: ["#B87E9B", "#E8BACB", "#F3D5DF"] },
  { name: "Lavender", stops: ["#8F7CB4", "#C4B5E5", "#E0D7F5"] },
  { name: "Blue", stops: ["#819CC7", "#B5C7E8", "#D5DFF2"] },
  { name: "Buttercream", stops: ["#BCA56C", "#E9D5A6", "#F0DFB9"] },
  { name: "Biological Yellow", stops: ["#A68717", "#EAC42E", "#F8E687"] },
  { name: "Monochrome", stops: ["#797D80", "#BFC5C9", "#E8E6DE"] },
  { name: "Spectrum", stops: ["#BCE3CD", "#C4B5E5", "#E8BACB", "#B5C7E8", "#E9D5A6"] },
];
export const ROLE = { human: "#B5C7E8", food: "#E9D5A6", hazard: "#E8BACB", wall: "#2A2B2E", water: "#6F86A8", background: "#030407" };

export interface Look {
  palette: string;
  // per-layer colours (null = from palette)
  chemColor: string | null; foodChemColor: string | null; biomassColor: string | null; veinColor: string | null; particleColor: string | null; coreColor: string | null;
  background: string;
  chemOn: boolean; chemOpacity: number;      // translucent chemical concentration clouds
  foodChemOn: boolean; foodChemOpacity: number;
  biomassOn: boolean; biomassOpacity: number;
  veinsOn: boolean; veinContrast: number; trailThickness: number;
  particlesOn: boolean; particleSize: number; particleOpacity: number; particleHistory: number;
  edgeSoftness: number;  // blur radius of the field sampling (cells)
  bloom: number; grain: number; vignette: number; exposure: number;
  mapOn: boolean; markersOn: boolean;        // terrain tint and food markers
}

export const DEFAULT_LOOK: Look = {
  palette: "Mint", chemColor: null, foodChemColor: null, biomassColor: null, veinColor: null, particleColor: null, coreColor: null,
  background: ROLE.background,
  chemOn: false, chemOpacity: 0.55, foodChemOn: false, foodChemOpacity: 0.25,   // clouds off: the slime grows over a flat, still background
  biomassOn: true, biomassOpacity: 0.8, veinsOn: true, veinContrast: 1.6, trailThickness: 1,
  particlesOn: true, particleSize: 1.2, particleOpacity: 0.35, particleHistory: 3,
  edgeSoftness: 1.5, bloom: 0.18, grain: 0, vignette: 0.35, exposure: 1,
  mapOn: true, markersOn: true,
};

/** Visualization presets: which layers are shown. Organism (no chemical clouds) is the Living Canvas default. */
export const VIEW_PRESETS: Record<string, Partial<Look>> = {
  Organism: { chemOn: false, foodChemOn: false, biomassOn: true, veinsOn: true, particlesOn: true },
  Combined: { chemOn: true, foodChemOn: true, biomassOn: true, veinsOn: true, particlesOn: true },
  "Chemical only": { chemOn: true, foodChemOn: true, biomassOn: false, veinsOn: false, particlesOn: false },
  "Biomass only": { chemOn: false, foodChemOn: false, biomassOn: true, veinsOn: false, particlesOn: false },
  "Particles only": { chemOn: false, foodChemOn: false, biomassOn: false, veinsOn: false, particlesOn: true },
  "Transport network only": { chemOn: false, foodChemOn: false, biomassOn: false, veinsOn: true, particlesOn: false },
};

/** Art presets from ART.md: aesthetic starting points (visual + a few named physics suggestions kept separate). */
export const ART_PRESETS: Record<string, Partial<Look>> = {
  "Botanical Ink": { palette: "Mint", chemOpacity: 0.6, biomassOpacity: 0.75, veinContrast: 2.2, particleOpacity: 0.25, bloom: 0.2, edgeSoftness: 1.8, },
  "Soft Nebula": { palette: "Lavender", chemOpacity: 0.85, foodChemOpacity: 0.4, biomassOpacity: 0.55, veinContrast: 1.2, particleOpacity: 0.45, bloom: 0.6, edgeSoftness: 3 },
  "Petri Gold": { palette: "Biological Yellow", chemOpacity: 0.45, biomassOpacity: 0.9, veinContrast: 2, particleOpacity: 0.35, bloom: 0.3, edgeSoftness: 1.2, background: "#0B0904" },
  "Midnight Rose": { palette: "Rose", chemOpacity: 0.6, biomassOpacity: 0.7, veinContrast: 1.8, particleOpacity: 0.55, bloom: 0.45, edgeSoftness: 2, background: "#07040A" },
  "Monochrome Lace": { palette: "Monochrome", chemOpacity: 0.3, biomassOpacity: 0.6, veinContrast: 2.8, particleOpacity: 0.7, particleSize: 0.9, bloom: 0.15, edgeSoftness: 0.8, },
};

export function hexToLinear(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", ""), 16), c = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return c.map(v => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }) as [number, number, number];
}

/** Resolves each layer's colour: explicit choice, else a palette stop (shadow → chemical, main → biomass, highlight → veins). */
export function layerColors(look: Look) {
  const p = PALETTES.find(x => x.name === look.palette) ?? PALETTES[0], s = p.stops, last = s[s.length - 1];
  return {
    chem: look.chemColor ?? s[0], foodChem: look.foodChemColor ?? ROLE.food, biomass: look.biomassColor ?? s[Math.floor(s.length / 2)],
    vein: look.veinColor ?? last, particle: look.particleColor ?? last, core: look.coreColor ?? last, stops: s,
  };
}
