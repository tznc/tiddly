/** Which page the browser pane shows. The shell reads this file too, so it holds no page code. */
declare const $tw: {
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    addTiddler(fields: Record<string, string>): void;
    deleteTiddler(title: string): void;
  };
  /** The last page asked for in this session. On `$tw`, which the shell's copy of this file shares. */
  tiddlyBrowserAsked?: BrowserState;
};

export const BROWSER_PANE_TITLE = "$:/plugins/tiddly-app-browser/ui/Pane";
export const BROWSER_STATE_TITLE = "$:/state/tiddly-browser/pane";

export type BrowserState = {
  /** The page to open, or a reference to a place on it. "" shows an empty pane. */
  href: string;
  /** Changes each time a page is asked for, also when it is the same one again. */
  asked: string;
};

/**
 * Null while the pane is closed. The tiddler only says that the pane is open: a file in the wiki folder can
 * have its title, so no address is read from it.
 */
export const readBrowser = (): BrowserState | null =>
  $tw.wiki.getTiddler(BROWSER_STATE_TITLE) ? ($tw.tiddlyBrowserAsked ?? { href: "", asked: "" }) : null;

/** Opens the pane at `href`. Without one, it opens the pane or leaves it as it is. */
export const openBrowser = (href = ""): void => {
  const now = readBrowser();
  if (now && !href) return;
  const next = { href, asked: String(Number(now?.asked ?? 0) + 1) };
  $tw.tiddlyBrowserAsked = next;
  $tw.wiki.addTiddler({ title: BROWSER_STATE_TITLE, text: next.href, asked: next.asked });
};

export const closeBrowser = (): void => {
  delete $tw.tiddlyBrowserAsked;
  $tw.wiki.deleteTiddler(BROWSER_STATE_TITLE);
};
