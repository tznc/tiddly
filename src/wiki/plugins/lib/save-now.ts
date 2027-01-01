/** Asks open editors to write what they still hold back, before the wiki under them changes. */
export const SAVE_NOW_EVENT = "tiddly:save-now";

declare const $tw: { syncer?: { syncadaptor?: { sendNow?(title: string): boolean } } };

/**
 * For `beforeunload` and `pagehide`: the syncer gets no other turn, so what it has not saved of `titles`
 * is sent from here, and the browser asked to stay.
 */
export function sendOnLeave(event: Event, titles: Iterable<string>): void {
  const sent = [...titles].filter((title) => $tw.syncer?.syncadaptor?.sendNow?.(title));
  if (sent.length && event.type === "beforeunload") event.preventDefault();
}
