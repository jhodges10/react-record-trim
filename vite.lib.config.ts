import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import dts from "vite-plugin-dts";

// Library build: emits dist/index.js (ESM), dist/index.cjs (CJS), and
// dist/index.d.ts (types). All bare imports (react + runtime deps) are kept
// external so consumers dedupe them from their own node_modules.
export default defineConfig({
  plugins: [react(), dts({ include: ["src"], rollupTypes: true })],
  build: {
    sourcemap: true,
    emptyOutDir: true,
    lib: {
      entry: fileURLToPath(new URL("./src/index.ts", import.meta.url)),
      name: "ReactRecordTrim",
      formats: ["es", "cjs"],
      fileName: (format) => (format === "es" ? "index.js" : "index.cjs"),
    },
    rollupOptions: {
      // Externalize anything that isn't a relative or absolute path import.
      external: (id) => !id.startsWith(".") && !id.startsWith("/"),
      output: {
        globals: {
          react: "React",
          "react/jsx-runtime": "jsxRuntime",
        },
      },
    },
  },
});
