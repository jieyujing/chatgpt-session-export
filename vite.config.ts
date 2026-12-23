import { defineConfig } from "vite";
import { readFileSync } from "node:fs";
const metadata = readFileSync(
  new URL("./metadata.txt", import.meta.url),
  "utf8",
).trimEnd();
export default defineConfig({
  build: {
    target: "es2022",
    minify: false,
    lib: {
      entry: "src/main.ts",
      name: "ChatSessionExport",
      formats: ["iife"],
      fileName: () => "ChatGPT-Session-Export.user.js",
    },
    rollupOptions: { output: { banner: metadata } },
  },
});
