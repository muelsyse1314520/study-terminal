import { defineConfig } from "vite";
import { cpSync, mkdirSync } from "node:fs";
export default defineConfig({
  base: "./",
  build: { target: "es2022" },
  plugins: [
    {
      name: "offline-pdf-assets",
      closeBundle() {
        for (const folder of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
          mkdirSync("dist/pdf/" + folder, { recursive: true });
          cpSync("node_modules/pdfjs-dist/" + folder, "dist/pdf/" + folder, {
            recursive: true,
          });
        }
      },
    },
  ],
});
