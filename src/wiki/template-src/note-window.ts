/* Notes in windows of their own, on desktop. TiddlyWiki opens an empty browser window for this,
 * which the app cannot show, so Rust opens one that starts with a single note (note_window.rs). */

const STORY_TITLE = "$:/StoryList";
/** Its list names the toolbar buttons that do nothing here. */
const HIDDEN_BUTTONS_TITLE = "$:/state/tiddly-shell/hidden-buttons";
/** Exists in a window for one note, where the page template leaves out all but the note. */
const NOTE_WINDOW_TITLE = "$:/state/tiddly-shell/note-window";

/** It downloads a file, which the wiki's frame may not do. The Export dialog of tiddly-docs has its formats. */
const CORE_EXPORT_BUTTON = "$:/core/ui/Buttons/export-tiddler";
const OPEN_WINDOW_BUTTON = "$:/core/ui/Buttons/open-window";
/** These use a part of the page that a window for one note leaves out. */
const NOT_IN_NOTE_WINDOW = [
  "$:/core/ui/Buttons/close-others",
  "$:/core/ui/Buttons/fold-others",
  "$:/plugins/tiddly-app-ai/ui/ButtonAiActions",
  "$:/plugins/tiddly-app-canvas/ui/ButtonLocate",
  "$:/plugins/tiddly-app-pdf/ui/ButtonOpenBeside",
  "$:/plugins/tiddly-app-shell/ui/ButtonDetails",
  OPEN_WINDOW_BUTTON,
];

type OpenWindowEvent = { param?: string; tiddlerTitle?: string };

interface Tw {
  hooks: { addHook(name: string, callback: () => void): void };
  rootWidget: { eventListeners: Record<string, ((event: OpenWindowEvent) => void)[]> };
  wiki: {
    addTiddler(fields: { title: string; text: string; list?: string[] }): void;
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerList(title: string): string[];
    addEventListener(type: "change", listener: (changes: Record<string, unknown>) => void): void;
  };
}

interface Shell {
  /** The note that this window is for. */
  note?: string;
  canOpenWindows: boolean;
  openWindow(title: string): void;
  closeWindow(): void;
}

export const installNoteWindow = (tw: Tw, shell: Shell) => {
  const { wiki } = tw;
  // TiddlyWiki adds its own listener after this runs.
  tw.hooks.addHook("th-page-refreshed", () => {
    tw.rootWidget.eventListeners["tm-open-window"] = [
      ({ param, tiddlerTitle }) => {
        const title = param || tiddlerTitle;
        if (title && shell.canOpenWindows) shell.openWindow(title);
      },
    ];
  });
  const isNoteWindow = shell.note !== undefined;
  const hidden = isNoteWindow ? NOT_IN_NOTE_WINDOW : shell.canOpenWindows ? [] : [OPEN_WINDOW_BUTTON];
  wiki.addTiddler({ title: HIDDEN_BUTTONS_TITLE, text: "", list: [CORE_EXPORT_BUTTON, ...hidden] });
  if (isNoteWindow) {
    wiki.addTiddler({ title: NOTE_WINDOW_TITLE, text: "yes" });
    keepOneNote(wiki, shell);
  }
};

const keepOneNote = (wiki: Tw["wiki"], shell: Shell) => {
  // The first change can already hold a linked note.
  let shown = [shell.note!];
  const isDraft = (title: string) => Boolean(wiki.getTiddler(title)?.fields["draft.of"]);
  wiki.addEventListener("change", (changes) => {
    if (!(STORY_TITLE in changes)) return;
    const story = wiki.getTiddlerList(STORY_TITLE);
    if (story.length === 0) return shell.closeWindow();
    // Edit and Done swap the note for its draft and back. A link adds a note, which gets its own window.
    const added = story.length > shown.length ? story.filter((title) => !shown.includes(title) && !isDraft(title)) : [];
    if (added.length === 0) {
      shown = story;
      return;
    }
    shown = story.filter((title) => !added.includes(title));
    wiki.addTiddler({ title: STORY_TITLE, text: "", list: shown });
    for (const title of added) shell.openWindow(title);
  });
};
