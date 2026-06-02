import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Default config = the demo app (root index.html -> demo/main.tsx).
// `vite` (dev) and `vite build` operate on the demo. The library is built
// separately via `vite build --config vite.lib.config.ts`.
//
// On `build` we use the GitHub Pages project base path so assets resolve at
// https://jhodges10.github.io/react-record-trim/. Dev keeps base "/".
export default defineConfig(({ command }) => ({
  base: command === "build" ? "/react-record-trim/" : "/",
  plugins: [react()],
  build: {
    outDir: "demo-dist",
  },
}));
