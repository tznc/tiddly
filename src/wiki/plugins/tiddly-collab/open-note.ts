import { GRAPH_VIEW_TITLE } from "../tiddly-graph/shared";

declare const $tw: {
  Story: new () => { navigateTiddler: (title: string) => void };
  hooks: { invokeHook: (name: "th-navigating", event: { navigateTo: string }) => { navigateTo?: string } };
  wiki: { getTiddlerList: (title: string) => string[] };
  utils: { nextTick: (run: () => void) => void };
};

/** Opens a note from outside the story, as a link would, and scrolls to it. */
export const openNote = (title: string): void => {
  let opened: string | undefined = title;
  if ($tw.wiki.getTiddlerList("$:/StoryList").includes(GRAPH_VIEW_TITLE)) {
    // The shell sends other navigation back to the graph while it is open.
    window.dispatchEvent(new CustomEvent("tiddly-shell:navigate-open-solo", { detail: { title } }));
  } else {
    // The hooks close the full-page views.
    opened = $tw.hooks.invokeHook("th-navigating", { navigateTo: title }).navigateTo;
    if (!opened) return;
    new $tw.Story().navigateTiddler(opened);
  }
  // Queued behind the story's redraw. The river scrolls in its own box, which TiddlyWiki's scroller leaves alone.
  $tw.utils.nextTick(() => {
    const frames = document.querySelectorAll<HTMLElement>(".tc-tiddler-frame");
    [...frames].find((frame) => frame.dataset.tiddlerTitle === opened)?.scrollIntoView({ block: "start" });
  });
};
