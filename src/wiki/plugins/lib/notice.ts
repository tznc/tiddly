export interface Notice {
  /** What happened, such as `Marked done`. */
  text: string;
  action?: { label: string; run: () => void };
  cancel?: () => void;
  /** Px from the window's bottom, for a notice that must clear a bar there. */
  bottom?: number;
}

export const NOTICE_EVENT = "tiddly:notice";
export const NOTICE_MS = 8000;

/**
 * Says for 8 seconds what just happened, with one button such as Undo or Open. A new notice
 * replaces the one that shows. The shell draws it (`installNotice`), so a plugin needs no React.
 */
export const showNotice = (notice: Notice) => {
  window.dispatchEvent(new CustomEvent<Notice>(NOTICE_EVENT, { detail: notice }));
};

/** The syncadaptor, which cannot import this, sends it after each save: the notes not on disk, and why. */
export const UNSAVED_EVENT = "tiddly:unsaved";
export type Unsaved = [title: string, reason: string][];

/** The notice about leaving the wiki, which shows before any other until the next event. Null when it is over. */
export const LEAVING_EVENT = "tiddly:leaving";

export const notSaved = (reason: string) =>
  `Not saved: ${reason
    .replace(/^Error: /, "")
    .replace(/ \(os error \d+\)/, "")
    .replace(/\.$/, "")}.`;
