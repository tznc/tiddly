// The UI kit's live examples (src/components/KitPlayground). The docs page
// edits an example; an iframe of the preview page (src/components/KitPreview)
// renders it with the app's stylesheet, which the docs pages do not load.
// The first example travels in the iframe's URL hash; edits follow as show
// messages. Changing the hash instead would be a navigation inside the frame,
// which takes focus from the editor.
// Runs in Node.js tests as well as the browser: no browser APIs here.

/** The preview page's route (plugins/app-shell.ts). */
export const KIT_PREVIEW_PATH = "/ui-kit-preview/";

export type Preview = { code: string; dark: boolean };

export const encodePreview = ({ code, dark }: Preview): string =>
  `#${new URLSearchParams({ code, theme: dark ? "dark" : "light" })}`;

export const decodePreview = (hash: string): Preview => {
  const raw = hash.replace(/^#/, "");
  try {
    decodeURIComponent(raw); // URLSearchParams accepts broken escapes; this throws on them.
    const params = new URLSearchParams(raw);
    return { code: params.get("code") ?? "", dark: params.get("theme") === "dark" };
  } catch {
    return { code: "", dark: false };
  }
};

/** An example that defines components ends with `render(<Example />)`;
 * a plain one is a single element. */
export const rendersItself = (code: string): boolean => /^\s*render\(/m.test(code);

/** The preview page posts its height so the iframe fits the example. */
export type HeightMessage = { type: "tiddly-ui-preview:height"; height: number };

export const isHeightMessage = (data: unknown): data is HeightMessage =>
  typeof data === "object" &&
  data !== null &&
  (data as HeightMessage).type === "tiddly-ui-preview:height" &&
  typeof (data as HeightMessage).height === "number";

/** The playground sends each edit, and a colour-mode change, to the preview. */
export type ShowMessage = Preview & { type: "tiddly-ui-preview:show" };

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
