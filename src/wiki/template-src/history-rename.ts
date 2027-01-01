/** Saved versions are kept by title, so the versions of a renamed note move to its new title. */

type Tiddler = { fields: Record<string, unknown> };

interface Tw {
  hooks: { addHook(name: string, hook: (next: Tiddler, old: Tiddler) => unknown): void };
  wiki: { tiddlerExists(title: string): boolean };
  syncer?: { numTasksInProgress: number; tiddlerInfo: Record<string, unknown> };
}

type Bridged = Window & { __TW_TAURI_BRIDGE__?: { history_rename?(from: string, to: string): Promise<void> } };

const POLL_MS = 100;
const GIVE_UP_MS = 30_000;

/** One move after another, so a note that is renamed twice takes its versions both times. */
let moves: Promise<void> = Promise.resolve();
export const historyMoved = (): Promise<void> => moves;
let unmoved = 0;
/** The moves that `historyMoved` still waits for. */
export const movesLeft = (): number => unmoved;

export const installHistoryRename = (win: Window, $tw: Tw): void => {
  const move = (from: unknown, to: unknown) => {
    if (typeof from !== "string" || typeof to !== "string" || from === to || !$tw.wiki.tiddlerExists(from)) return;
    unmoved++;
    moves = moves
      .then(async () => {
        // Deleting the old title writes one more version of it, so the move comes after.
        const waiting = () =>
          !!$tw.syncer &&
          ($tw.syncer.numTasksInProgress > 0 ||
            (!$tw.wiki.tiddlerExists(from) && Object.hasOwn($tw.syncer.tiddlerInfo, from)));
        const deadline = Date.now() + GIVE_UP_MS;
        while (waiting()) {
          if (Date.now() > deadline) return;
          await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        }
        await (win as Bridged).__TW_TAURI_BRIDGE__?.history_rename?.(from, to);
      })
      // The web app keeps no history, and answers that it has no such command.
      .catch((error) => console.warn("[tiddly] history_rename failed", { from, to, error }))
      .finally(() => unmoved--);
  };
  $tw.hooks.addHook("th-renaming-tiddler", (next, old) => {
    move(old.fields.title, next.fields.title);
    return next;
  });
  // The full editor renames by saving a draft under another title.
  $tw.hooks.addHook("th-saving-tiddler", (next, draft) => {
    move(draft.fields["draft.of"], next.fields.title);
    return next;
  });
};
