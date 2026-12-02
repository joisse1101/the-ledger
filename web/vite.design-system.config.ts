import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { mediaAliases } from "./build/mediaAliases.ts";
import { MEDIA_ALIASES } from "./src/lib/breakpoints.ts";

// Bundles the app's own components for the design system: one classic script that reads
// window.React / window.ReactDOM and assigns window.Ledger, plus the CSS-module stylesheet.
// `npm run design-system` runs this, then build/design-system/assemble.mjs.
export default defineConfig({
  css: {
    postcss: { plugins: [mediaAliases(MEDIA_ALIASES)] },
    modules: { generateScopedName: "lg-[name]-[local]-[hash:base64:4]" },
  },
  // The JSX runtime is swapped for a shim over window.React's createElement.
  resolve: { alias: { "react/jsx-runtime": fileURLToPath(new URL("./build/design-system/jsx-runtime-shim.ts", import.meta.url)) } },
  build: {
    outDir: "dist-design-system/raw",
    emptyOutDir: true,
    minify: true,
    cssCodeSplit: false,
    lib: { entry: "build/design-system/entry.tsx", name: "Ledger", formats: ["iife"], fileName: () => "bundle.js", cssFileName: "bundle" },
    rollupOptions: {
      external: ["react", "react-dom"],
      output: { globals: { react: "React", "react-dom": "ReactDOM" } },
    },
  },
});
