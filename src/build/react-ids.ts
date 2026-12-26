import type { Plugin } from "esbuild";

const NAMESPACE = "unique-react-ids";

/**
 * Gives every React root of one bundle its own `useId` prefix. The wiki's plugin
 * bundles each carry a React of their own, so without it they hand out the same
 * ids, and a dialog takes its name from another plugin's button.
 */
export const uniqueReactIds = (prefix: string): Plugin => ({
  name: NAMESPACE,
  setup(build) {
    build.onResolve({ filter: /^react-dom\/client$/ }, ({ path, namespace, resolveDir }) =>
      namespace === NAMESPACE ? undefined : { path, namespace: NAMESPACE, pluginData: resolveDir },
    );
    build.onLoad({ filter: /.*/, namespace: NAMESPACE }, ({ pluginData }) => ({
      resolveDir: pluginData,
      contents: `
        import { createRoot as create } from "react-dom/client";
        export const createRoot = (container, options) =>
          create(container, { identifierPrefix: ${JSON.stringify(prefix)}, ...options });
      `,
    }));
  },
});
