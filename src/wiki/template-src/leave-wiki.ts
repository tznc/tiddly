import { confirmInWiki } from "../plugins/lib/confirm";
import { LEAVING_EVENT, type Notice, notSaved } from "../plugins/lib/notice";
import { SAVE_NOW_EVENT } from "../plugins/lib/save-now";
import { historyMoved, movesLeft } from "./history-rename";

const SAVE_TIMEOUT_MS = 10_000;
const RELOAD_DELAY_MS = 500;
/** A quick save shows nothing. Rust's limit on a leaving window is 5 s (`leaving.rs`). */
const REPORT_EVERY_MS = 1000;

export interface LeavingAdaptor {
  /** False once Rust has another wiki open than the one this frame loaded. */
  holdsOpenWiki?(): Promise<boolean>;
  hasStatus: boolean;
  /** Writes the queued saves at once. Rejects when one fails. */
  flush(): Promise<void>;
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
  /** Runs before the question about unsaved Org source, or whether to leave without saving. */
  beforeAsk?: () => void;
  /** Runs about once a second while a save takes long. */
  whileSaving?: () => void;
  /** Leaves without saving. With it, a failed save is asked about here, and `choseToStay` is true of the rejection. */
  anyway?: Notice["action"];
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

interface Counted {
  wiki: { tiddlerExists(title: string): boolean; getChangeCount(title: string): number };
  tiddlerInfo: Record<string, { changeCount: number }>;
  getSyncedTiddlers(): string[];
}

/** What is still to be written or deleted, as `syncer.isDirty` finds it. `notes` leaves out system tiddlers. */
const toSave = (syncer: Counted): { left: number; notes: number } => {
  const { wiki, tiddlerInfo } = syncer;
  const changed = syncer
    .getSyncedTiddlers()
    .filter((title) => !tiddlerInfo[title] || wiki.getChangeCount(title) > tiddlerInfo[title].changeCount);
  const deleted = Object.keys(tiddlerInfo).filter((title) => !wiki.tiddlerExists(title));
  const all = [...changed, ...deleted];
  return { left: all.length, notes: all.filter((title) => !title.startsWith("$:/")).length };
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * For a wait that may be long: call the result often. About once a second it counts what is left and says
 * how many notes that is. It throws once the count has reached no new low for `SAVE_TIMEOUT_MS`, so that a note
 * that changes faster than it is written does not hold the window for ever.
 */
const watch = (say: (notes: number) => void, tooLong: string) => {
  let lowest = Number.POSITIVE_INFINITY;
  let deadline = Date.now() + SAVE_TIMEOUT_MS;
  let reportAt = Date.now() + REPORT_EVERY_MS;
  return (count: () => { left: number; notes: number }) => {
    if (Date.now() >= reportAt) {
      reportAt = Date.now() + REPORT_EVERY_MS;
      const { left, notes } = count();
      if (left < lowest) {
        lowest = left;
        deadline = Date.now() + SAVE_TIMEOUT_MS;
      }
      say(notes);
    }
    if (Date.now() > deadline) throw new Error(tooLong);
  };
};

const saveAll = async (syncer: LeavingSyncer, win: Window, say: (notes: number) => void): Promise<void> => {
  const { throttleInterval, syncadaptor } = syncer;
  const tick = watch(say, "Saving takes too long.");
  // The syncer otherwise waits a second between two saves of the same note.
  syncer.throttleInterval = -1;
  try {
    // Once all is saved, the editors hand over what was typed meanwhile.
    while (syncer.isDirty() || (win.dispatchEvent(new Event(SAVE_NOW_EVENT)), syncer.isDirty())) {
      // Many notes can take longer than the limit. Rust hears a report only between two writes, because
      // `tw_put_tiddler` is a sync command: one write that alone takes longer than its limit is not covered.
      tick(() => toSave(syncer as LeavingSyncer & Counted));
      syncer.processTaskQueue();
      await Promise.race([syncadaptor.flush(), sleep(1000)]);
      await sleep(10);
    }
  } finally {
    syncer.throttleInterval = throttleInterval;
  }
};

/** Waits for the saved versions of renamed notes to move, which takes long after a large rename. */
const movesDone = async (say: (notes: number) => void): Promise<void> => {
  const tick = watch(say, "Moving the versions of renamed notes takes too long, so this wiki stays open.");
  while (movesLeft()) {
    tick(() => ({ left: movesLeft(), notes: 0 }));
    await Promise.race([historyMoved(), sleep(100)]);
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
  let untilSaved: ReturnType<typeof setInterval> | undefined;
  win.addEventListener("beforeunload", (event) => {
    const syncer = getSyncer();
    const drafts = syncer ? unsavedOrgSource(syncer) : [];
    const deleted = (win as Window & { __TIDDLY_WIKI_DELETED__?: boolean }).__TIDDLY_WIKI_DELETED__;
    if (drafts.length && !deleted && JSON.stringify(drafts) !== dropped) event.preventDefault();
  });
  const leaveWiki: LeaveWiki = async (change, { keepsFrame, beforeAsk, whileSaving, anyway } = {}) => {
    const syncer = getSyncer();
    if (!syncer) return change();
    clearInterval(untilSaved);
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
    const show = (notice: Notice | null) => win.dispatchEvent(new CustomEvent(LEAVING_EVENT, { detail: notice }));
    const say = (notes: number) => {
      whileSaving?.();
      const left = notes ? ` ${notes} ${notes === 1 ? "note" : "notes"} left` : "";
      show({ text: `Saving…${left}`, action: anyway });
    };
    const failed = (text: string, error: string) => {
      show(null);
      if (!anyway) return new Error(error);
      beforeAsk?.();
      const close = () => {
        clearInterval(untilSaved);
        show(null);
      };
      show({ text, action: anyway, cancel: close });
      // A later try can still save everything. The question is then out of date.
      untilSaved = setInterval(() => !syncer.isDirty() && !movesLeft() && close(), 1000);
      return new DOMException(error, "AbortError");
    };
    const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
    await saveAll(syncer, win, say).catch((error: unknown) => {
      const reason = message(error);
      throw failed(notSaved(reason), `Your last changes are not saved, so this wiki stays open. ${reason}`);
    });
    // A renamed note's versions move in the wiki that is open now.
    await movesDone(say).catch((error: unknown) => {
      throw failed("Versions of renamed notes are still moving.", message(error));
    });
    show(null);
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
