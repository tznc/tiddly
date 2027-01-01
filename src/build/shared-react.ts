import type { Plugin } from "esbuild";

/**
 * React and react-dom for every plugin bundle: one library module, which TiddlyWiki
 * evaluates once. It is a tauri-shim tiddler, outside the plugin packs, so no plugin
 * setting turns it off.
 */
export const SHARED_REACT_TITLE = "$:/plugins/tauri-shim/react.js";

const SHARED = [
  "react",
  "react/jsx-runtime",
  "react-dom",
  "react-dom/client",
  // Each keeps a stack of the open layers. With one React, a dialog that a menu of another
  // bundle opens draws at once, and two stacks then take the focus from each other forever.
  "@radix-ui/react-dismissable-layer",
  "@radix-ui/react-focus-guards",
  "@radix-ui/react-focus-scope",
];
const NAMESPACE = "shared-react";

/** The source of the library module. */
export const sharedReactEntry = SHARED.map(
  (name) => `exports[${JSON.stringify(name)}] = require(${JSON.stringify(name)});`,
).join("\n");

/** Makes a CommonJS bundle require React from the library module. */
export const sharedReact: Plugin = {
  name: NAMESPACE,
  setup(build) {
    const filter = /^(react(-dom)?(\/|$)|@radix-ui\/react-(dismissable-layer|focus-guards|focus-scope)$)/;
    build.onResolve({ filter }, ({ path, resolveDir }) => {
      // Excalidraw brings older Radix versions of its own.
      if (path.startsWith("@radix-ui/") && resolveDir.includes("@excalidraw")) return;
      // A second React cannot share hooks or context with the first, so fail the build instead.
      if (!SHARED.includes(path)) return { errors: [{ text: `add "${path}" to the shared React module` }] };
      return { path, namespace: NAMESPACE };
    });
    build.onResolve({ filter: /^\$:\/plugins\/tauri-shim\/react\.js$/ }, ({ path }) => ({ path, external: true }));
    build.onLoad({ filter: /.*/, namespace: NAMESPACE }, ({ path }) => ({
      contents: `module.exports = require(${JSON.stringify(SHARED_REACT_TITLE)})[${JSON.stringify(path)}];`,
    }));
  },
};
