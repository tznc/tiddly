const RETRY_MS = 50;
const TRIES = 60;

const selectors = {
  title: ".tc-title[contenteditable=true]",
  text: ".ProseMirror[contenteditable=true], .cm-content[contenteditable=true]",
};

const isTyping = (element: Element | null): boolean =>
  element instanceof HTMLElement && element.matches("input, textarea, [contenteditable=true]");

/**
 * Puts the cursor in an open note once its editor has rendered. A title is selected, so
 * typing replaces "Untitled". Gives up when the user starts to type somewhere else.
 */
export const focusNote = (doc: Document, title: string, part: "title" | "text"): void => {
  const startedIn = doc.activeElement;
  let tries = 0;
  const attempt = (): void => {
    const active = doc.activeElement;
    if (active !== startedIn && isTyping(active)) return;
    const frame = [...doc.querySelectorAll<HTMLElement>(".tc-tiddler-frame")].find(
      (element) => element.dataset.tiddlerTitle === title,
    );
    const target = frame?.querySelector<HTMLElement>(selectors[part]);
    if (target) {
      target.focus();
      if (part === "title") doc.getSelection()?.selectAllChildren(target);
      return;
    }
    if (++tries < TRIES) setTimeout(attempt, RETRY_MS);
  };
  attempt();
};
