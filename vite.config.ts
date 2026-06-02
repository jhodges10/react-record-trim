import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Default config = the demo app (root index.html -> demo/main.tsx).
// `vite` (dev) and `vite build` operate on the demo. The library is built
// separately via `vite build --config vite.lib.config.ts`.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "demo-dist",
  },
});
