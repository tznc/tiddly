// One tab per wiki. A tab saves its whole copy of the wiki, so two tabs on one
// wiki would overwrite each other's notes. The tab that has the wiki open holds
// a Web Lock named after it; another tab can ask for it with "Use it here".
import { showProblem } from "./StartProblem";

type Hooks = {
  /** Saves what is left before another tab opens the wiki. */
  finish: () => Promise<void>;
  /** Stops this tab's copy: another tab has the wiki now. */
  lost: () => void;
};

type Browser = {
  locks: { request: (name: string, options: LockOptions, body: () => Promise<void>) => Promise<void> };
  others: { postMessage: (message: string) => void; addEventListener: (type: "message", listen: () => void) => void };
  /** How long a reloaded page may still hold its lock, in ms. */
  wait: number;
  /** How long the other tab may take to save, in ms. A phone can pause a tab that is not in view. */
  patience: number;
};

export const wikiLock = (wiki: string, { finish, lost }: Hooks, browser: Partial<Browser> = {}) => {
  const name = `tiddly-wiki:${wiki}`;
  const { locks = navigator.locks, others = new BroadcastChannel(name), wait = 500, patience = 6000 } = browser;
  /** Releases the lock; set while this tab has the wiki. */
  let letGo: (() => void) | undefined;

  others.addEventListener("message", async () => {
    const release = letGo;
    if (!release) return;
    await finish();
    if (letGo !== release) return;
    letGo = undefined;
    lost();
    release();
  });

  const request = (options: LockOptions) =>
    new Promise<boolean>((resolve) => {
      let held = false;
      locks
        .request(name, options, () => {
          held = true;
          resolve(true);
          return new Promise<void>((release) => {
            letGo = release;
          });
        })
        .catch(() => {
          if (!held) return resolve(false);
          letGo = undefined;
          lost();
        });
    });

  return {
    /** Whether this tab now has the wiki; false when another tab does. */
    hold: () => request({ signal: AbortSignal.timeout(wait) }),
    /** Takes the wiki from the tab that has it, once that tab has saved. */
    take: async () => {
      others.postMessage("use it here");
      if (!(await request({ signal: AbortSignal.timeout(patience) }))) await request({ steal: true });
    },
  };
};

type WikiWindow = { $tw?: { syncer?: { isDirty: () => boolean } } };

/** Waits until TiddlyWiki has saved every note, for at most 4 seconds. */
const allSaved = async () => {
  const frame = document.querySelector<HTMLIFrameElement>('iframe[aria-label="TiddlyWiki"]');
  const syncer = (frame?.contentWindow as WikiWindow | null | undefined)?.$tw?.syncer;
  for (let i = 0; i < 40 && syncer?.isDirty(); i++) await new Promise((resolve) => setTimeout(resolve, 100));
};

/** Resolves once this tab has `wiki`. `stop` must end every write from this tab. */
export const openInThisTab = async (wiki: string, stop: () => void) => {
  const openElsewhere = (then: () => void) =>
    showProblem({
      title: "This wiki is open in another tab",
      text: "Tiddly opens a wiki in one tab at a time, so two tabs cannot overwrite each other's notes. If you use it here, the other tab saves its notes first and then closes the wiki.",
      action: { label: "Use it here", run: () => lock.take().then(then) },
    });
  const lock = wikiLock(wiki, {
    finish: allSaved,
    lost: () => {
      stop();
      openElsewhere(() => window.location.reload());
    },
  });
  if (await lock.hold()) return;
  await new Promise<void>((resolve) => openElsewhere(resolve));
  showProblem(null);
};
