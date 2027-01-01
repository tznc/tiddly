import type { Plugin } from "esbuild";

const NAMESPACE = "unique-react-ids";

/**
 * Gives every React root of one bundle its own `useId` prefix, so no two plugins
 * hand out the same ids, whether or not their bundles share a React.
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
