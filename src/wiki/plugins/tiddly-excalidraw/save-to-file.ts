interface Syncer {
  tiddlerInfo: Record<string, { changeCount: number; timestampLastSaved?: unknown } | undefined>;
  processTaskQueue(): void;
  syncadaptor?: { flush?(): Promise<void> };
}

const RETRY_MS = 50;
const TRIES = 40;

/**
 * Has the syncer write `title` now. On its own it takes a second or more, and until then
 * a file that changed outside the app is written over.
 */
export const saveToFile = async (
  syncer: Syncer | undefined,
  wiki: { getChangeCount(title: string): number },
  title: string,
): Promise<void> => {
  const adaptor = syncer?.syncadaptor;
  if (!syncer || !adaptor?.flush) return;
  // The syncer leaves a second between two saves of one tiddler.
  delete syncer.tiddlerInfo[title]?.timestampLastSaved;
  // More than once: another save or a sync may be ahead of this one.
  for (let tries = 0; tries < TRIES; tries++) {
    syncer.processTaskQueue();
    try {
      await adaptor.flush();
    } catch {
      return; // The syncer reports a failed save, and tries it again.
    }
    if (wiki.getChangeCount(title) <= (syncer.tiddlerInfo[title]?.changeCount ?? -1)) return;
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
  }
};
