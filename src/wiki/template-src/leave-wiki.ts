import { confirmInWiki } from "../plugins/lib/confirm";
import { SAVE_NOW_EVENT } from "../plugins/lib/save-now";
import { historyMoved } from "./history-rename";

const SAVE_TIMEOUT_MS = 10_000;
const RELOAD_DELAY_MS = 500;

export interface LeavingAdaptor {
  /** False once Rust has another wiki open than the one this frame loaded. */
  holdsOpenWiki?(): Promise<boolean>;
  hasStatus: boolean;
  /** Writes the queued saves at once. Rejects when one fails. */
  flush(): Promise<void>;
  /** Goes up with each write or delete. */
  written: number;
}

interface LeavingSyncer {
  wiki: {
    filterTiddlers(filter: string): string[];
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  };
  syncadaptor: LeavingAdaptor;
  throttleInterval: number;
  isDirty(): boolean;
  processTaskQueue(): void;
}

export interface LeaveOptions {
  /** The wiki stays open, as when a note opens in its own window. */
  keepsFrame?: boolean;
  /** Runs before the question about unsaved Org source. */
  beforeAsk?: () => void;
}

export type LeaveWiki = <T>(change: () => Promise<T>, options?: LeaveOptions) => Promise<T>;

/** True for the rejection that means the user chose to keep the wiki open: there is nothing to report. */
export const choseToStay = (reason: unknown): boolean => (reason as Error | undefined)?.name === "AbortError";

/** The Org source editor changes only a draft, and drafts are never saved. */
const unsavedOrgSource = ({ wiki }: LeavingSyncer): [note: string, text: unknown][] =>
  wiki.filterTiddlers("[has[draft.of]field:type[text/x-org]]").flatMap((title) => {
    const { "draft.of": note, text = "" } = wiki.getTiddler(title)!.fields;
    const saved = wiki.getTiddler(String(note))?.fields.text ?? "";
    return text === saved ? [] : [[String(note), text]];
  });

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const saveAll = async (win: Window, syncer: LeavingSyncer): Promise<void> => {
  const { throttleInterval } = syncer;
  const { syncadaptor } = syncer;
  let { written } = syncadaptor;
  let deadline = Date.now() + SAVE_TIMEOUT_MS;
  // The syncer otherwise waits a second between two saves of the same note.
  syncer.throttleInterval = -1;
  try {
    // Once all is saved, the editors hand over what was typed meanwhile.
    while (syncer.isDirty() || (win.dispatchEvent(new Event(SAVE_NOW_EVENT)), syncer.isDirty())) {
      // Many notes can take longer than the limit. Give up only when nothing gets saved.
      if (syncadaptor.written !== written) {
        written = syncadaptor.written;
        deadline = Date.now() + SAVE_TIMEOUT_MS;
      }
      if (Date.now() > deadline) throw new Error("Saving takes too long.");
      syncer.processTaskQueue();
      await Promise.race([syncadaptor.flush(), sleep(1000)]);
      await sleep(10);
    }
  } finally {
    syncer.throttleInterval = throttleInterval;
  }
};

/**
 * Lets the app shell and the header change the wiki under this frame. Rust writes a note into
 * whichever wiki is open when the save arrives, so the waiting saves go first, and none starts
 * during the change. When a save fails, the change does not happen. While typed Org source is
 * unsaved, the user is asked first.
 */
export const installLeaveWiki = (win: Window, getSyncer: () => LeavingSyncer | undefined): LeaveWiki => {
  // The drafts that the user chose to drop, so the unload that follows does not ask again.
  let dropped = "";
  win.addEventListener("beforeunload", (event) => {
    const syncer = getSyncer();
    const drafts = syncer ? unsavedOrgSource(syncer) : [];
    const deleted = (win as Window & { __TIDDLY_WIKI_DELETED__?: boolean }).__TIDDLY_WIKI_DELETED__;
    if (drafts.length && !deleted && JSON.stringify(drafts) !== dropped) event.preventDefault();
  });
  const leaveWiki: LeaveWiki = async (change, { keepsFrame, beforeAsk } = {}) => {
    const syncer = getSyncer();
    if (!syncer) return change();
    const drafts = keepsFrame ? [] : unsavedOrgSource(syncer);
    if (drafts.length) {
      beforeAsk?.();
      const what = drafts.length === 1 ? `“${drafts[0][0]}”` : `${drafts.length} notes`;
      const confirmed = await confirmInWiki({
        title: `Close without saving ${what}?`,
        text: "The Org source you edited is not saved. To keep it, press Cancel and save the note.",
        action: "Close anyway",
      });
      if (!confirmed) throw new DOMException("The wiki stays open.", "AbortError");
      dropped = JSON.stringify(drafts);
    }
    await saveAll(win, syncer).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Your last changes are not saved, so this wiki stays open. ${reason}`);
    });
    // A renamed note's versions move in the wiki that is open now.
    await historyMoved();
    // The syncer starts no task while its adaptor is not ready.
    syncer.syncadaptor.hasStatus = false;
    try {
      return await change();
    } catch (error) {
      dropped = "";
      throw error;
    } finally {
      // Rust writes a note into whichever wiki is open, so a frame whose wiki was left writes nothing more.
      const held = (await syncer.syncadaptor.holdsOpenWiki?.()) ?? true;
      syncer.syncadaptor.hasStatus = held;
      // The shell keeps this frame when a switch fails halfway, or when a sub wiki's main folder opens again.
      // It must then load the wiki that is open. A frame that goes takes the timer with it.
      if (!held)
        setTimeout(() => (win as Window & { $tw?: { reloadWiki(): void } }).$tw?.reloadWiki(), RELOAD_DELAY_MS);
    }
  };
  (win as Window & { __TIDDLY_LEAVE_WIKI__?: LeaveWiki }).__TIDDLY_LEAVE_WIKI__ = leaveWiki;
  return leaveWiki;
};
