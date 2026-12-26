/**
 * Extension point for the Cmd+K palette. Other plugin bundles register
 * commands on the shared `$tw` object (each bundle has its own copy of this
 * module, so state cannot live here). Commands act on the current tiddler, or on
 * the app with `scope: "app"`; app commands are offered with no tiddler open too.
 * `scope: "goto"` commands open a page of the app.
 */
export type PaletteOption = { label: string; value: string };

export type PaletteCommand = {
  id: string;
  label: string;
  scope?: "app" | "goto";
  /** Listed only once the user types, so the unfiltered menu stays short. */
  searchOnly?: boolean;
  /** Leaves the command out of the palette. */
  disabled?: boolean;
  /** If set, the palette asks for one of these (re-run as the user types) before `run`. */
  options?: (title: string, query: string) => PaletteOption[];
  /** Input placeholder while `options` are shown. */
  placeholder?: string;
  run: (title: string, value?: string) => void;
};

const KEY = "tiddlyCmdkCommands";

export const registerPaletteCommands = (host: Record<string, unknown>, commands: PaletteCommand[]): void => {
  const ids = new Set(commands.map((c) => c.id));
  host[KEY] = [...listPaletteCommands(host).filter((c) => !ids.has(c.id)), ...commands];
};

export const listPaletteCommands = (host: Record<string, unknown>): PaletteCommand[] =>
  (host[KEY] as PaletteCommand[] | undefined) ?? [];
