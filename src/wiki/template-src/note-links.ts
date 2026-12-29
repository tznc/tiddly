import { placeInStory, wikiStyle } from "../plugins/lib/note-view";
import { GRAPH_VIEW_TITLE } from "../plugins/tiddly-graph/shared";

/* Permalinks and permaviews. TiddlyWiki makes them from the address of its own page, which is an
 * iframe here, so the shell gives the address to copy and hands over the links that it receives. */

const STORY_TITLE = "$:/StoryList";

type Message = { type?: unknown } & Record<string, unknown>;

interface Tw {
  syncer?: { tiddlerInfo?: Record<string, unknown> };
  utils: {
    getLocationPath(): string;
    decodeURIComponentSafe(text: string): string;
    parseStringArray(text: string): string[] | null;
  };
  wiki: {
    addTiddler(fields: { title: string; text: string; list: string[] }): void;
    addToHistory(title: string): void;
    getTiddlerList(title: string): string[];
    getTiddlerText(title: string, defaultText?: string): string;
    addEventListener(type: "change", listener: () => void): void;
    removeEventListener(type: "change", listener: () => void): void;
  };
}

interface Shell {
  /** Where the wiki opens: a tiddly:// link on desktop, a page of tiddly.app on the web. */
  address(): string | undefined;
  onMessage(handler: (message: Message) => void): void;
  post(message: Message): void;
}

export const installNoteLinks = (tw: Tw, shell: Shell) => {
  const { utils, wiki } = tw;
  const pagePath = utils.getLocationPath;
  utils.getLocationPath = () => shell.address() ?? pagePath();

  // TiddlyWiki opens its default notes at start, which would replace the notes of a link.
  // The syncer, which TiddlyWiki makes after this runs, knows the story once that is done.
  const isStoryLoaded = () => Boolean(tw.syncer?.tiddlerInfo?.[STORY_TITLE]);
  const request = () => shell.post({ type: "tiddly:request-notes" });
  const onChange = () => {
    if (!isStoryLoaded()) return;
    wiki.removeEventListener("change", onChange);
    request();
  };
  wiki.addEventListener("change", onChange);

  /** `hash` is `#<note>` or `#<note>:<list of notes>`. It comes from a link, so it is never run as a filter. */
  const open = (hash: string) => {
    const [target = "", list] = hash.replace(/^#/, "").split(":").map(utils.decodeURIComponentSafe);
    if (!target) return;
    const notes = list === undefined ? wiki.getTiddlerList(STORY_TITLE) : (utils.parseStringArray(list) ?? []);
    const story = notes.filter((title) => title !== GRAPH_VIEW_TITLE || title === target);
    const style = wikiStyle(wiki);
    // A list of notes keeps its order, unless only its first one shows.
    const keep = list !== undefined && style !== "focused" && story.includes(target);
    wiki.addTiddler({ title: STORY_TITLE, text: "", list: keep ? story : placeInStory(story, target, style) });
    wiki.addToHistory(target);
  };

  shell.onMessage((message) => {
    if (message.type === "tiddly:notes-waiting" && isStoryLoaded()) request();
    if (message.type === "tiddly:open-notes" && typeof message.hash === "string") open(message.hash);
  });
};
