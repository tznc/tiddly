import type { LeaveWiki } from "../wiki/template-src/leave-wiki";

/** Runs `change`, which opens another wiki, after the open wiki has saved everything. */
export const leaveWiki: LeaveWiki = (change) => {
  const frame = document.querySelector<HTMLIFrameElement>('iframe[title="TiddlyWiki"]')?.contentWindow as
    | (Window & { __TIDDLY_LEAVE_WIKI__?: LeaveWiki })
    | null
    | undefined;
  return frame?.__TIDDLY_LEAVE_WIKI__ ? frame.__TIDDLY_LEAVE_WIKI__(change) : change();
};
