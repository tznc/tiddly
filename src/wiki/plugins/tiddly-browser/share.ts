/** Share to Tiddly, the wiki's half: `ShareDialog.tsx` in the shell asked what to do with the page. */
import { onShellMessage } from "../lib/messages";
import { placeInStory, wikiStyle } from "../lib/note-view";
import { openBrowser } from "./browser-state";
import { linkMarkup, quoteMarkup } from "./note-markup";
import { addToNote } from "./notes";
import { buildRef, pageUrl, parseRef } from "./page-ref";

declare const $tw: {
  syncer?: { tiddlerInfo?: Record<string, unknown> };
  wiki: {
    addTiddler(fields: { title: string; text: string; list: string[] }): void;
    addToHistory(title: string): void;
    getTiddlerList(title: string): string[];
    getTiddlerText(title: string, defaultText?: string): string;
    addEventListener(type: "change", listener: () => void): void;
    removeEventListener(type: "change", listener: () => void): void;
  };
};

const STORY = "$:/StoryList";

/** TiddlyWiki opens its default notes at start, which would replace a note opened before that. */
const isStoryLoaded = () => Boolean($tw.syncer?.tiddlerInfo?.[STORY]);

const show = (title: string): void => {
  const story = $tw.wiki.getTiddlerList(STORY);
  const next = placeInStory(story, title, wikiStyle($tw.wiki));
  $tw.wiki.addTiddler({ title: STORY, text: "", list: next });
  $tw.wiki.addToHistory(title);
};

export const installShare = (): void => {
  const post = (type: string) => window.parent.postMessage({ type }, "*");
  onShellMessage(({ type, action, url, title, text }) => {
    if (type !== "tiddly:share" || !isStoryLoaded()) return;
    post("tiddly:share-taken");
    if (typeof url !== "string" || !pageUrl(url)) return;
    if (action === "open") return openBrowser(url);
    const name = String(title || new URL(url).hostname);
    // The address comes from outside: encoded, it cannot end the link and go on as markup.
    // A shared address with no place in it stays as it was, without the empty directive.
    const ref = buildRef({ url, ...parseRef(url) }).replace(/#?:~:$/, "");
    const markup = (format: string) =>
      text ? quoteMarkup(format, String(text), name, ref) : linkMarkup(format, name, ref);
    show(addToNote("", name, markup));
  });
  const onChange = () => {
    if (!isStoryLoaded()) return;
    $tw.wiki.removeEventListener("change", onChange);
    post("tiddly:request-share");
  };
  $tw.wiki.addEventListener("change", onChange);
};
