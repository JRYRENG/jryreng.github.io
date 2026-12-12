import { defineConfig } from "vite";
// base "./" keeps the build working from any folder or sub-path on a static host.
// Two pages: the JRYRENG hub and the slime application at apps/slime/.
export default defineConfig({
  base: "./",
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 900, rollupOptions: { input: { main: "index.html", slime: "apps/slime/index.html" } } },
});
