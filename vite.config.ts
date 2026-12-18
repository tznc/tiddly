import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

import { tiddlyBuildPlugin } from "./src/build/vite-plugin-tiddlywiki";
import { APP_BASE } from "./src/web/routes";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// https://vitejs.dev/config/
export default defineConfig(async ({ mode }) => ({
  plugins: [react(), tiddlyBuildPlugin()],

  // `vite build --mode web` builds the tiddly.app web app: it is served under
  // /_app/ beside the Docusaurus site (scripts/merge-pages.mjs). The desktop
  // build is unchanged.
  ...(mode === "web" && { base: APP_BASE, build: { outDir: "dist-web" } }),

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1421,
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
