/* Makes the story river follow the note viewing style (plugins/lib/note-view.ts). */
import { lastVisited, placeBehind, placeInStory, wikiStyle } from "../plugins/lib/note-view";

const STORY_TITLE = "$:/StoryList";
const HISTORY_TITLE = "$:/HistoryList";
const FOCUSED_CLASS = "tiddly-focused-note";

interface ItemWidget {
  parseTreeNode: { itemTitle: string };
  domNodes: ChildNode[];
  children: ItemWidget[];
}

interface ListWidget {
  historyTitle?: string;
  storyview?: unknown;
  children: ItemWidget[];
  wiki: Wiki;
  getTiddlerList(): string[];
  removeListItem(index: number): void;
  handleListChanges(changes: unknown): boolean;
  handleHistoryChanges(): void;
}

interface Wiki {
  getTiddlerText(title: string, defaultText?: string): string;
  getTiddlerList(title: string): string[];
  getTiddlerData(title: string, fallback: unknown[]): { title: string }[];
  setTiddlerData(title: string, data: unknown[]): void;
  addTiddler(fields: { title: string; text: string; list: string[] }): void;
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  addEventListener(type: "change", listener: (changes: Record<string, unknown>) => void): void;
}

interface Navigator {
  handleNavigateEvent(event: { navigateSuppressNavigation?: boolean }): unknown;
}

interface Tw {
  Story: {
    prototype: {
      wiki: Wiki;
      getStoryList(): string[];
      saveStoryList(story: string[]): void;
      addToStory(title: string, from?: string, options?: unknown): void;
    };
  };
  hooks: { addHook(name: string, hook: (event: { navigateFromTitle?: string }) => unknown): void };
  modules: {
    execute(title: "$:/core/modules/widgets/list.js"): { list: { prototype: ListWidget } };
    execute(title: "$:/core/modules/widgets/navigator.js"): { navigator: { prototype: Navigator } };
  };
  utils: { getAnimationDuration(): number };
  wiki: Wiki;
}

const reducedMotion = () => Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

/** A widget's outermost DOM nodes, as `removeChildDomNodes` finds them. */
const domNodesOf = (widget: ItemWidget): ChildNode[] =>
  widget.domNodes.length > 0 ? widget.domNodes : widget.children.flatMap(domNodesOf);

/** Indexes of the heaviest rising run of `positions`: the cards that can stay where they are. */
const stationary = (positions: number[], weights: number[]): Set<number> => {
  const total = [...weights];
  const previous = positions.map(() => -1);
  let end = 0;
  positions.forEach((position, i) => {
    for (let j = 0; j < i; j++) {
      if (positions[j]! < position && total[j]! + weights[i]! > total[i]!) {
        total[i] = total[j]! + weights[i]!;
        previous[i] = j;
      }
    }
    if (total[i]! > total[end]!) end = i;
  });
  const stay = new Set<number>();
  for (let i = end; i >= 0; i = previous[i]!) stay.add(i);
  return stay;
};

/**
 * Puts the open cards in their new order before TiddlyWiki reads the story. It renders a moved card
 * anew, and the cards it passes over too, which loses their editors' text, caret and undo.
 */
const reorderCards = (list: ListWidget) => {
  const next = list.getTiddlerList();
  if (next.length === 0 || list.children.length === 0) return;
  const byTitle = new Map(list.children.map((card) => [card.parseTreeNode.itemTitle, card]));
  const kept = next.flatMap((title) => byTitle.get(title) ?? []);
  const positions = kept.map((card) => list.children.indexOf(card));
  if (positions.every((position, i) => i === 0 || positions[i - 1]! < position)) return;

  for (let i = list.children.length - 1; i >= 0; i--) {
    if (!kept.includes(list.children[i]!)) list.removeListItem(i);
  }
  const nodes = kept.map(domNodesOf);
  const focused = document.activeElement as HTMLElement | null;
  const hasFocus = (i: number) => nodes[i]!.some((node) => node.contains(focused));
  const stay = stationary(
    kept.map((card) => list.children.indexOf(card)),
    kept.map((_, i) => (hasFocus(i) ? kept.length + 1 : 1)),
  );
  let before: ChildNode | null = domNodesOf(list.children.at(-1)!).at(-1)?.nextSibling ?? null;
  for (let i = kept.length - 1; i >= 0; i--) {
    const [first] = nodes[i]!;
    if (!first) continue;
    if (!stay.has(i)) {
      const parent = first.parentNode as ParentNode & { moveBefore?: (node: Node, child: Node | null) => void };
      const refocus = hasFocus(i);
      // moveBefore keeps the focus and loaded frames. WebKit lacks it.
      for (const node of nodes[i]!) {
        if (parent.moveBefore) parent.moveBefore(node, before);
        else (parent as Node).insertBefore(node, before);
      }
      if (refocus && !parent.moveBefore) focused?.focus({ preventScroll: true });
    }
    before = first;
  }
  list.children = kept;
};

/** One card shows at a time when focused, and nothing moves for a reader who asks for less motion. */
const still = <T>(list: ListWidget, run: () => T): T => {
  const view = list.storyview;
  // zoomin places its cards itself, so it cannot be left out.
  const skip = list.wiki.getTiddlerText("$:/view") !== "zoomin";
  if (skip && (reducedMotion() || wikiStyle(list.wiki) === "focused")) list.storyview = undefined;
  try {
    return run();
  } finally {
    list.storyview = view;
  }
};

const cardOf = (title: string) =>
  [...document.querySelectorAll<HTMLElement>(".tc-tiddler-frame")].find((card) => card.dataset.tiddlerTitle === title);

/** A card that hides drops the focus to the page, so it goes on to the card that shows. */
const keepFocus = (title: string) => {
  const card = cardOf(title);
  const active = document.activeElement;
  const held = active?.closest(".tc-tiddler-frame");
  // Focus in the app around the wiki stays there, as in the Settings dialog.
  if (!card || !document.hasFocus() || (active !== document.body && (!held || held === card))) return;
  card.tabIndex = -1;
  card.setAttribute("aria-label", title);
  const drop = () => {
    card.removeAttribute("tabindex");
    card.removeAttribute("aria-label");
  };
  card.addEventListener("blur", drop, { once: true });
  card.focus({ preventScroll: true });
};

/** Scrolls the river to the note that was opened. TiddlyWiki scrolls the window, which here never moves. */
const followStory = (tw: Tw) => {
  const { wiki } = tw;
  const visits = () => wiki.getTiddlerData(HISTORY_TITLE, []).length;
  let before = wiki.getTiddlerList(STORY_TITLE);
  let visited = visits();
  let chosen = wikiStyle(wiki);

  wiki.addEventListener("change", (changes) => {
    const style = wikiStyle(wiki);
    document.body.classList.toggle(FOCUSED_CLASS, style === "focused");
    // Bottom leaves the reader anywhere in the river. The other styles show the first note, so theirs goes first.
    if (style !== "custom" && style !== chosen) {
      const open = wiki.getTiddlerList(STORY_TITLE);
      const read = chosen === "bottom" ? lastVisited(wiki, open) : undefined;
      chosen = style;
      if (read && read !== open[0]) {
        const list = [read, ...open.filter((title) => title !== read)];
        wiki.addTiddler({ title: STORY_TITLE, text: "", list });
      }
    }
    if (!changes[STORY_TITLE] && !changes[HISTORY_TITLE]) return;
    const story = wiki.getTiddlerList(STORY_TITLE);
    const previous = before;
    const count = visits();
    const hasVisit = count > visited;
    before = story;
    visited = count;

    // Edit, Done and a rename swap a title where the card is. They open nothing.
    const swapped = (old: string, i: number) =>
      story[i] === old || !wiki.getTiddler(old) || wiki.getTiddler(story[i]!)?.fields["draft.of"] === old;
    const changed = story.join("\n") !== previous.join("\n");
    if (changed && story.length === previous.length && previous.every(swapped)) return;

    const top = story[0];
    const newTop = top !== undefined && top !== previous[0];
    const visit = hasVisit ? wiki.getTiddlerData(HISTORY_TITLE, []).at(-1)?.title : undefined;
    const opened = visit ?? (newTop && !previous.includes(top) ? top : undefined);
    const toTop = () => {
      const river = document.querySelector("main");
      if (river) river.scrollTop = 0;
    };
    if (style === "focused" && newTop) {
      return void setTimeout(() => {
        toTop();
        // Not at start, when the page has no focus to keep.
        if (previous.length > 0) keepFocus(top);
      });
    }
    if (!opened || !story.includes(opened)) return;
    if (style !== "bottom" && opened === top) {
      // A first note that shows its start stays as the reader left it.
      setTimeout(() => {
        const river = document.querySelector("main");
        const card = cardOf(opened);
        const above =
          style !== "custom" && river && card && card.getBoundingClientRect().top < river.getBoundingClientRect().top;
        if (newTop || above) toTop();
      });
      return;
    }
    if (style === "custom") return;
    // After the card has grown to its height: its editor comes a moment after it.
    setTimeout(
      () => {
        const card = cardOf(opened);
        // All and Inbox go back to the line that the reader left.
        const kept = card?.querySelector("[data-kept-place]");
        if (kept) return kept.removeAttribute("data-kept-place");
        card?.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" });
      },
      Math.max(tw.utils.getAnimationDuration(), 200),
    );
  });
};

export const installNoteView = (tw: Tw) => {
  // The bundler test evaluates the shell without a booted TiddlyWiki.
  if (!tw.Story) return;
  // A Ctrl or Cmd click opens a note without going to it.
  let quiet = false;
  const navigator = tw.modules.execute("$:/core/modules/widgets/navigator.js").navigator.prototype;
  const { handleNavigateEvent } = navigator;
  navigator.handleNavigateEvent = function (event) {
    quiet = Boolean(event.navigateSuppressNavigation);
    try {
      return handleNavigateEvent.call(this, event);
    } finally {
      quiet = false;
    }
  };
  const story = tw.Story.prototype;
  const addToStory = story.addToStory;
  story.addToStory = function (title, from, options) {
    const style = wikiStyle(this.wiki);
    const open = this.getStoryList();
    // An earlier visit would make it the current note, and the reader does not go to it.
    if (quiet && !open.includes(title)) {
      const visits = this.wiki.getTiddlerData(HISTORY_TITLE, []);
      const others = visits.filter((visit) => visit.title !== title);
      if (others.length < visits.length) this.wiki.setTiddlerData(HISTORY_TITLE, others);
    }
    if (style === "custom") return addToStory.call(this, title, from, options);
    const next = quiet && style !== "bottom" ? placeBehind(open, title, from) : placeInStory(open, title, style);
    if (next.join("\n") !== open.join("\n")) this.saveStoryList(next);
  };
  // A new note otherwise goes under the note that it was made from.
  tw.hooks.addHook("th-new-tiddler", (event) => {
    if (wikiStyle(tw.wiki) !== "custom") event.navigateFromTitle = undefined;
    return event;
  });

  const list = tw.modules.execute("$:/core/modules/widgets/list.js").list.prototype;
  const { handleListChanges, handleHistoryChanges } = list;
  list.handleListChanges = function (changes) {
    return still(this, () => {
      // Only the story river has a history.
      if (this.historyTitle === HISTORY_TITLE) reorderCards(this);
      return handleListChanges.call(this, changes);
    });
  };
  list.handleHistoryChanges = function () {
    still(this, () => handleHistoryChanges.call(this));
  };
  followStory(tw);
};
