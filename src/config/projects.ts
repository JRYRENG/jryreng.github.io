// Central project registry. Add an entry here (and an icon in src/design/icons/<icon>.svg) and the galaxy,
// the index, routing and the info panel pick it up. Colours come from src/design/palette.json.
// Leave `orbit` out to let the layout place the project automatically (spaced away from existing ones).
import palette from "../design/palette.json" with { type: "json" };

export type ProjectStatus = "in-development" | "prototype" | "available" | "archived";
/** How the icon moves: each project's icon acts out a small version of its idea. */
export type IconMotion = "billow" | "float" | "morph" | "cells" | "still";
export interface ProjectPalette { primary: string; highlight: string; secondary: string; accent?: string }

export interface Project {
  id: string;
  title: string;
  slug: string;
  category: string;
  /** tagline */
  summary: string;
  description: string;
  status: ProjectStatus;
  palette: ProjectPalette;
  /** file name (without .svg) in src/design/icons/ */
  icon: string;
  motion: IconMotion;
  /** radius in galaxy units (disk spans ~0.8–9), angle in radians at t=0, y offset above the disk.
   *  speed: rad/s. Keep it equal to PATTERN_SPEED (0.02) so projects co-rotate with the arms and never drift into each other. */
  orbit?: { radius: number; angle: number; speed: number; y: number };
  url?: string;
  sourceUrl?: string;
  preview?: string;
  tags: string[];
  featured: boolean;
  available: boolean;
  visible: boolean;
}

const P = palette.projects;

export const projects: Project[] = [
  {
    id: "cloudsynth",
    title: "CloudSynth",
    slug: "cloudsynth",
    category: "Music / Synthesis / Atmospheric simulation",
    summary: "Sculpt living skies to sculpt sound.",
    description:
      "A synthesizer that lives inside a simulated atmosphere. Clouds, wind, rain, sun, moon, birds, lightning and auroras are real fields and objects that play the synth: cloud over the sun closes the filter, the time of day morphs the waveform, wind drives the LFOs, rain becomes droplets and grains, birds play arpeggios and stars become a sequencer. The music pushes back: every note sends a pressure wave through the clouds. Let the sky compose on its own, freeze what it played into editable clips, write your own in the piano roll, play it from a keyboard or MIDI controller, or let any music move the sky in the visualizer. Exports WAV, stems, MIDI and video, and everything runs locally in your browser.",
    status: "available",
    palette: P.cloudsynth,
    icon: "cloudsynth",
    motion: "billow",
    orbit: { radius: 5.2, angle: 2.4, speed: 0.02, y: 0.55 },
    url: "./apps/cloudsynth/",
    tags: ["music", "synthesis", "simulation", "generative"],
    featured: true,
    available: true,
    visible: true,
  },
  {
    id: "triviature",
    title: "Triviature",
    slug: "triviature",
    category: "AI / Games / Education",
    summary: "Put your curiosity to the test.",
    description:
      "AI-assisted competitive trivia. Choose your topics and let AI generate the questions in different formats. Planned: customizable opponents and bots, hand-picked questions, adjustable difficulty, elimination modes and possibly multiplayer.",
    status: "in-development",
    palette: P.triviature,
    icon: "triviature",
    motion: "float",
    orbit: { radius: 6.6, angle: 4.75, speed: 0.02, y: 0.75 },
    tags: ["AI", "games", "education"],
    featured: true,
    available: false,
    visible: true,
  },
  {
    id: "slime",
    title: "This Slime Has No Brain",
    slug: "this-slime-has-no-brain",
    category: "Biology / Network optimization / Simulation",
    summary: "Can you outsmart something without a brain?",
    description:
      "Generate a map with obstacles and food sources, build your own network, and compete against a simulated slime mold. Compare network length, travel distance, efficiency, resource use, connectivity and resilience. Real slime molds find good networks, not always the mathematically optimal one, and the simulation does not pretend otherwise.",
    status: "available",
    palette: P["this-slime-has-no-brain"],
    icon: "this-slime-has-no-brain",
    motion: "morph",
    orbit: { radius: 4.1, angle: 0.55, speed: 0.02, y: 0.45 },
    url: "./apps/slime/",
    tags: ["biology", "network optimization", "simulation"],
    featured: true,
    available: true,
    visible: true,
  },
  {
    id: "freerange",
    title: "FreeRange",
    slug: "freerange",
    category: "Artificial life / Evolution / Complex systems",
    summary: "Create the conditions. Let life do the rest.",
    description:
      "Inspired by Conway's Game of Life, but its creatures can assemble themselves, evolve, develop structures and interact in persistent ecosystems. You set the initial conditions, environment, behaviours and development rules, then let the simulation run. Planned systems include modular cellular bodies, inheritance, mutation and recombination, metabolism and energy, growth and reproduction, selection, species, predation and cooperation, colonies, lineage trees, time controls and saved worlds. The aim is emergent rather than scripted complexity, with no promise that arbitrary rules produce intelligence or a bustling ecosystem.",
    status: "in-development",
    palette: P.freerange,
    icon: "freerange",
    motion: "cells",
    orbit: { radius: 6.8, angle: 3.6, speed: 0.02, y: 0.65 },
    tags: ["artificial life", "evolution", "complex systems"],
    featured: true,
    available: false,
    visible: true,
  },
];
export const statusLabel: Record<ProjectStatus, string> = {
  "in-development": "In development",
  prototype: "Prototype",
  available: "Available",
  archived: "Archived",
};
