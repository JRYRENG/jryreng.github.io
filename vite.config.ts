import { defineConfig } from "vite";
// base "./" keeps the build working from any folder or sub-path on a static host.
// Three pages: the JRYRENG hub, the slime application at apps/slime/ and CloudSynth at apps/cloudsynth/.
export default defineConfig({
  base: "./",
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 900, rollupOptions: { input: { main: "index.html", slime: "apps/slime/index.html", cloudsynth: "apps/cloudsynth/index.html" } } },
});
