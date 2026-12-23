// The UI kit's live examples (src/components/KitPlayground). The docs page
// edits an example; an iframe of the preview page (src/components/KitPreview)
// renders it with the app's stylesheet, which the docs pages do not load.
// The preview runs an example's code, so it takes code only as a message from
// the docs page that frames it, never from its link. The sandbox gives it an
// opaque origin, where code cannot reach the signed-in site's storage.
// Runs in Node.js tests as well as the browser: no browser APIs here.

/** The preview page's route (plugins/app-shell.ts). */
export const KIT_PREVIEW_PATH = "/ui-kit-preview/";

/** Never add allow-same-origin. allow-forms lets an example's onSubmit run. */
export const KIT_PREVIEW_SANDBOX = "allow-scripts allow-forms";

/** Cloudflare Pages `_headers` for the preview page: sandboxed even when it is opened by
 * itself, framed by this site only and, like the app pages, without analytics. */
export const kitPreviewHeaders = (scriptHashes: readonly string[]): string => {
  const scripts = ["script-src 'self' 'unsafe-eval'", ...scriptHashes].join(" ");
  const csp = `sandbox ${KIT_PREVIEW_SANDBOX}; ${scripts}; frame-ancestors 'self'`;
  return `${KIT_PREVIEW_PATH}\n  Content-Security-Policy: ${csp}\n  X-Robots-Tag: noindex\n`;
};

/** An example that defines components ends with `render(<Example />)`;
 * a plain one is a single element. */
export const rendersItself = (code: string): boolean => /^\s*render\(/m.test(code);

/** The preview page posts its height so the iframe fits the example. A height
 * of 0 says that it listens and has no example yet. */
export type HeightMessage = { type: "tiddly-ui-preview:height"; height: number };

export const isHeightMessage = (data: unknown): data is HeightMessage =>
  typeof data === "object" &&
  data !== null &&
  (data as HeightMessage).type === "tiddly-ui-preview:height" &&
  typeof (data as HeightMessage).height === "number";

/** The playground sends the example, then each edit and colour-mode change. */
export type ShowMessage = { type: "tiddly-ui-preview:show"; code: string; dark: boolean };

export const isShowMessage = (data: unknown): data is ShowMessage =>
  typeof data === "object" &&
  data !== null &&
  (data as ShowMessage).type === "tiddly-ui-preview:show" &&
  typeof (data as ShowMessage).code === "string" &&
  typeof (data as ShowMessage).dark === "boolean";

/** The part of `$tw.wiki` the examples use, kept in memory. In a plugin, pass
 * the widget's `this.wiki`, which saves to disk. */
export const createMemoryWiki = (texts: Record<string, string> = {}) => ({
  getTiddlerText: (title: string, fallback?: string) => texts[title] ?? fallback,
  setText: (title: string, _field: string, _index: undefined, value: string) => {
    texts[title] = value;
  },
});
