import { SAVE_NOW_EVENT } from "../plugins/lib/save-now";
import { historyMoved } from "./history-rename";

const SAVE_TIMEOUT_MS = 10_000;

export interface LeavingAdaptor {
  hasStatus: boolean;
  /** Writes the queued saves at once. Rejects when one fails. */
  flush(): Promise<void>;
}

interface LeavingSyncer {
  syncadaptor: LeavingAdaptor;
  throttleInterval: number;
  isDirty(): boolean;
  processTaskQueue(): void;
}

export type LeaveWiki = <T>(change: () => Promise<T>) => Promise<T>;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const saveAll = async (syncer: LeavingSyncer): Promise<void> => {
  const { throttleInterval } = syncer;
  const deadline = Date.now() + SAVE_TIMEOUT_MS;
  // The syncer otherwise waits a second between two saves of the same note.
  syncer.throttleInterval = -1;
  try {
    while (syncer.isDirty()) {
      if (Date.now() > deadline) throw new Error("Saving takes too long.");
      syncer.processTaskQueue();
      await Promise.race([syncer.syncadaptor.flush(), sleep(1000)]);
      await sleep(10);
    }
  } finally {
    syncer.throttleInterval = throttleInterval;
  }
};

/**
 * Lets the app shell and the header change the wiki under this frame. Rust writes a note into
 * whichever wiki is open when the save arrives, so the waiting saves go first, and none starts
 * during the change. When a save fails, the change does not happen.
 */
export const installLeaveWiki = (win: Window, getSyncer: () => LeavingSyncer | undefined): LeaveWiki => {
  const leaveWiki: LeaveWiki = async (change) => {
    const syncer = getSyncer();
    if (!syncer) return change();
    win.dispatchEvent(new Event(SAVE_NOW_EVENT));
    await saveAll(syncer).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Your last changes are not saved, so this wiki stays open. ${reason}`);
    });
    // A renamed note's versions move in the wiki that is open now.
    await historyMoved();
    // The syncer starts no task while its adaptor is not ready.
    syncer.syncadaptor.hasStatus = false;
    try {
      return await change();
    } finally {
      syncer.syncadaptor.hasStatus = true;
    }
  };
  (win as Window & { __TIDDLY_LEAVE_WIKI__?: LeaveWiki }).__TIDDLY_LEAVE_WIKI__ = leaveWiki;
  return leaveWiki;
};
