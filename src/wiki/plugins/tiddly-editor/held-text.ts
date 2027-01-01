// Typed text that waits to be written, for the rich editor and the plain source editor.
import { showNotice } from "../lib/notice";
import { SAVE_NOW_EVENT } from "../lib/save-now";
import { readUnwrittenNote, type UnwrittenNoteTw } from "../unwritten-note";

declare const $tw: UnwrittenNoteTw & {
  syncer?: { syncadaptor?: { sendNow?(title: string): boolean } };
  wiki: { generateNewTitle(base: string): string };
};

/** The pause in typing after which the note is written, and the longest a typed key waits to be written. */
const SAVE_DELAY_MS = 1000;
const SAVE_MAX_WAIT_MS = 2000;

/**
 * `take` holds the text back no longer, and returns it. The maximum wait still counts from the oldest key in it,
 * until it is saved, or `settle` finds nothing left to save. A `save` that returns "later" keeps it.
 */
function createDebouncedSaver(save: (text: string) => void | "later") {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingText = "";
  let since = 0;
  const take = (): string | undefined => {
    if (!timer) return undefined;
    clearTimeout(timer);
    timer = null;
    return pendingText;
  };
  const flush = () => {
    const text = take();
    if (text === undefined) return;
    const from = since;
    since = 0;
    if (save(text) !== "later") return;
    since = from;
    pendingText = text;
    timer = setTimeout(flush, SAVE_DELAY_MS);
  };
  return {
    flush,
    take,
    settle() {
      if (!timer) since = 0;
    },
    schedule(text: string) {
      pendingText = text;
      if (timer) clearTimeout(timer);
      since ||= Date.now();
      // Not at once: a text that a merge holds back would be written before the merge ends.
      timer = setTimeout(flush, Math.max(50, Math.min(SAVE_DELAY_MS, since + SAVE_MAX_WAIT_MS - Date.now())));
    },
  };
}

export function holdText(note: {
  title: string;
  /** The type of a copy. */
  type: string;
  /** The fields of a note that did not exist when the editor opened. */
  unwritten?: Record<string, unknown>;
  /** The note's text in the wiki when the editor opened. */
  initial: string | undefined;
  write(text: string): void;
}) {
  const { title: noteTitle, unwritten } = note;
  // The copy last written, and whether this editor has written the note.
  let copy: { title: string; text: string } | undefined;
  let wrote = false;

  const wikiText = () => {
    // A note that did not exist at the start waits under `$:/temp/` until it has text, and again once that goes.
    const fields = $tw.wiki.getTiddler(noteTitle)?.fields ?? (unwritten && readUnwrittenNote($tw.wiki, noteTitle));
    return fields && String(fields.text ?? "");
  };

  /** For typing that has no note to go to without writing over a newer text, or bringing a deleted one back. */
  const keepCopy = (text: string) => {
    // A copy that someone has changed since is theirs now: the typing goes to another.
    const kept = copy && $tw.wiki.getTiddler(copy.title)?.fields?.text === copy.text;
    const title = kept ? copy!.title : $tw.wiki.generateNewTitle(`${noteTitle} (unsaved copy)`);
    copy = { title, text };
    const now = new Date();
    $tw.wiki.addTiddler(new $tw.Tiddler({ title, text, type: note.type, created: now, modified: now }));
    showNotice({ text: `“${noteTitle}” changed or was deleted. Your text is in “${title}”.` });
  };

  const saver = createDebouncedSaver((text) => {
    const now = wikiText();
    // Changed outside before the editor was told: the editor deals with that first.
    if (now !== undefined && now !== held.seen) return "later";
    // Deleted under the editor, which may stay on screen.
    if (now === undefined) return keepCopy(text);
    wrote = true;
    note.write(text);
    held.seen = wikiText();
  });

  const held = {
    saver,
    /** The note's text in the wiki, as the editor last saw it. */
    seen: note.initial,
    wikiText,
    keepCopy,
    /** Writes what is held back when something acts on the note, or the page goes. Returns how to stop. */
    listen(inText: (element: Element) => boolean): () => void {
      // Whatever acts on the note must find the text saved: a press outside the text or on a button in it (a
      // button takes no focus in Safari), a shortcut and printing.
      const onPress = ({ target }: Event) => {
        if (!inText(target as Element)) saver.flush();
      };
      const onShortcut = ({ ctrlKey, metaKey, altKey }: KeyboardEvent) => {
        if ((ctrlKey || metaKey) && !altKey) saver.flush();
      };
      // The page may be going. Chromium has run TiddlyWiki's own unload check by now, which saw nothing to save,
      // and the syncer does not get another turn. So the note is sent from here, and the browser asked to stay.
      const onLeave = (event: Event) => {
        saver.flush();
        const adaptor = $tw.syncer?.syncadaptor;
        const titles = [wrote && noteTitle, copy?.title];
        const sent = titles.filter((title) => title && adaptor?.sendNow?.(title));
        if (sent.length && event.type === "beforeunload") event.preventDefault();
      };
      const onHidden = () => document.visibilityState === "hidden" && saver.flush();
      const asked = [SAVE_NOW_EVENT, "beforeprint"];
      const leaving = ["beforeunload", "pagehide"];
      for (const name of asked) window.addEventListener(name, saver.flush);
      for (const name of leaving) window.addEventListener(name, onLeave);
      window.addEventListener("pointerdown", onPress, true);
      window.addEventListener("keydown", onShortcut, true);
      document.addEventListener("visibilitychange", onHidden);
      return () => {
        for (const name of asked) window.removeEventListener(name, saver.flush);
        for (const name of leaving) window.removeEventListener(name, onLeave);
        window.removeEventListener("pointerdown", onPress, true);
        window.removeEventListener("keydown", onShortcut, true);
        document.removeEventListener("visibilitychange", onHidden);
      };
    },
    /** A closed note, or one that needs a new editor: what is held back is written now, or kept in a copy. */
    close() {
      const text = saver.take();
      if (text === undefined) return;
      if (wikiText() === held.seen) {
        saver.schedule(text);
        saver.flush();
      } else if (text !== wikiText()) keepCopy(text);
    },
  };
  return held;
}
