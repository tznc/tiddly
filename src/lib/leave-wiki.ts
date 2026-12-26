import type { LeaveOptions, LeaveWiki } from "../wiki/template-src/leave-wiki";

export { choseToStay } from "../wiki/template-src/leave-wiki";

/** Runs `change`, which opens another wiki, after the wiki in `iframe` has saved everything. */
export const leaveWiki = <T>(
  iframe: HTMLIFrameElement | null,
  change: () => Promise<T>,
  options?: LeaveOptions,
): Promise<T> => {
  const frame = iframe?.contentWindow as (Window & { __TIDDLY_LEAVE_WIKI__?: LeaveWiki }) | null | undefined;
  return frame?.__TIDDLY_LEAVE_WIKI__ ? frame.__TIDDLY_LEAVE_WIKI__(change, options) : change();
};
