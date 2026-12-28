const RETRY_MS = 50;
const TRIES = 60;

const TEXT = ".ProseMirror[contenteditable=true], .cm-content[contenteditable=true]";

const isTyping = (element: Element | null): boolean =>
  element instanceof HTMLElement &&
  element.matches("input, textarea, [contenteditable=true], [contenteditable=plaintext-only]");

/**
 * Puts the cursor in an open note's text once its editor has rendered. Gives up when the
 * user starts to type somewhere else.
 */
export const focusNoteText = (doc: Document, title: string): void => {
  const startedIn = doc.activeElement;
  let tries = 0;
  const attempt = (): void => {
    const active = doc.activeElement;
    if (active !== startedIn && isTyping(active)) return;
    const frame = [...doc.querySelectorAll<HTMLElement>(".tc-tiddler-frame")].find(
      (element) => element.dataset.tiddlerTitle === title,
    );
    const target = frame?.querySelector<HTMLElement>(TEXT);
    if (target) {
      target.focus();
      return;
    }
    if (++tries < TRIES) setTimeout(attempt, RETRY_MS);
  };
  attempt();
};
