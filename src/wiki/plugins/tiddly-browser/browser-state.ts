/** Which page the browser pane shows. The shell reads this file too, so it holds no page code. */
declare const $tw: {
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    addTiddler(fields: Record<string, string>): void;
    deleteTiddler(title: string): void;
  };
};

export const BROWSER_PANE_TITLE = "$:/plugins/tiddly-app-browser/ui/Pane";
export const BROWSER_STATE_TITLE = "$:/state/tiddly-browser/pane";

export type BrowserState = {
  /** The page to open, or a reference to a place on it. "" shows an empty pane. */
  href: string;
  /** Changes each time a page is asked for, also when it is the same one again. */
  asked: string;
};

/** Null while the pane is closed. */
export const readBrowser = (): BrowserState | null => {
  const fields = $tw.wiki.getTiddler(BROWSER_STATE_TITLE)?.fields;
  return fields ? { href: String(fields.text ?? ""), asked: String(fields.asked ?? "") } : null;
};

/** Opens the pane at `href`. Without one, it opens the pane or leaves it as it is. */
export const openBrowser = (href = ""): void => {
  const now = readBrowser();
  if (now && !href) return;
  $tw.wiki.addTiddler({ title: BROWSER_STATE_TITLE, text: href, asked: String(Number(now?.asked ?? 0) + 1) });
};

export const closeBrowser = (): void => $tw.wiki.deleteTiddler(BROWSER_STATE_TITLE);
