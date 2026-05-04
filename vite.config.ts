import path from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

import { tiddlyWikiBuildPlugin } from "./src/wiki/build/vite-plugin-tiddlywiki";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;
const rootDir = path.dirname(fileURLToPath(import.meta.url));

// https://vitejs.dev/config/
export default defineConfig(async () => ({
  plugins: [
    react(),
    tiddlyWikiBuildPlugin({
      rootDir,
      outputDir: path.join(rootDir, "public", "wiki"),
      templateDir: path.join(rootDir, "src", "wiki", "template"),
      generatedTemplateDir: path.join(rootDir, "src", "wiki", ".generated", "template"),
      adaptorSourceFile: path.join(
        rootDir,
        "src",
        "wiki",
        "template-src",
        "tauri-syncadaptor.ts",
      ),
    }),
  ],

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**", "**/public/wiki/**"],
    },
  },
}));
