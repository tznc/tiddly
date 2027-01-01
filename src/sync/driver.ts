import { syncErrorCode, type SyncErrorCode, type SyncReport, type SyncStatus } from "../lib/api";

/**
 * Decides when to run a sync round for the open wiki: at start, on an
 * interval, soon after local changes (debounced) and on demand (window
 * focus, the Sync now button). One round at a time; a request during a round
 * runs one more round after it. Errors that only the user can fix (no
 * subscription, signed out, missing keys) pause the interval until the next
 * explicit request.
 */

export interface SyncDriverState {
  status: SyncStatus | null;
  syncing: boolean;
  lastError: SyncErrorCode | null;
  lastReport: SyncReport | null;
  lastSyncedAt: number | null;
}

export interface SyncDriverDeps {
  syncNow: () => Promise<SyncReport>;
  syncStatus: () => Promise<SyncStatus>;
  /** Called after a round wrote remote changes or saved copies to disk. */
  onPulled: () => void;
}

export interface SyncDriverOptions {
  intervalMs: number;
  debounceMs: number;
}

const BLOCKING_ERRORS = new Set<SyncErrorCode>([
  "payment_required",
  "wiki_limit",
  "quota_exceeded",
  "unauthorized",
  "keys_missing",
  "not_linked",
  "update_required",
]);

export class SyncDriver {
  state: SyncDriverState = {
    status: null,
    syncing: false,
    lastError: null,
    lastReport: null,
    lastSyncedAt: null,
  };

  private listeners = new Set<(state: SyncDriverState) => void>();
  private interval: ReturnType<typeof setInterval> | undefined;
  private debounce: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private runAgain = false;
  private stopped = true;

  constructor(
    private readonly deps: SyncDriverDeps,
    private readonly options: SyncDriverOptions = {
      intervalMs: 30_000,
      debounceMs: 1_500,
    },
  ) {}

  start = () => {
    this.stopped = false;
    this.interval = setInterval(this.onInterval, this.options.intervalMs);
    void this.run();
  };

  stop = () => {
    this.stopped = true;
    clearInterval(this.interval);
    clearTimeout(this.debounce);
  };

  /** After a local change: waits for typing to settle. */
  requestSoon = () => {
    clearTimeout(this.debounce);
    this.debounce = setTimeout(() => void this.run(), this.options.debounceMs);
  };

  /** Explicit request: runs now, even after a blocking error. */
  requestNow = () => {
    void this.run();
  };

  /** Records an error from a command run outside a round (e.g. enabling sync). */
  noteError = (code: SyncErrorCode) => {
    this.set({ lastError: code });
  };

  subscribe = (listener: (state: SyncDriverState) => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private onInterval = () => {
    if (this.state.lastError && BLOCKING_ERRORS.has(this.state.lastError)) return;
    void this.run();
  };

  private set(partial: Partial<SyncDriverState>) {
    this.state = { ...this.state, ...partial };
    this.listeners.forEach((listener) => listener(this.state));
  }

  private async run() {
    if (this.stopped) return;
    if (this.running) {
      this.runAgain = true;
      return;
    }
    this.running = true;
    try {
      do {
        this.runAgain = false;
        await this.round();
      } while (this.runAgain && !this.stopped);
    } finally {
      this.running = false;
    }
  }

  private async round() {
    try {
      const status = await this.deps.syncStatus();
      this.set({ status });
      if (!status.signedIn || !status.keysReady || !status.linkedWikiId || status.unreadableFile) return;
      this.set({ syncing: true });
      const report = await this.deps.syncNow();
      this.set({
        // Re-read: the round changed the pending count.
        status: await this.deps.syncStatus(),
        lastReport: report,
        lastError: report.windowClosed ? "rate_limited" : null,
        lastSyncedAt: report.windowClosed ? this.state.lastSyncedAt : Date.now(),
      });
      if (report.pulled > 0 || report.copied > 0) this.deps.onPulled();
    } catch (error) {
      const code = syncErrorCode(error) ?? "local";
      // A free-plan wait changes the next round and queue position.
      const status =
        code === "rate_limited" ? await this.deps.syncStatus().catch(() => this.state.status) : this.state.status;
      this.set({ lastError: code, status });
    } finally {
      if (this.state.syncing) this.set({ syncing: false });
    }
  }
}
