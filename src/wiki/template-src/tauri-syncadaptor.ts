declare const $tw: {
  browser: boolean;
  utils: {
    each<T>(
      collection: Record<string, T> | T[] | null | undefined,
      callback: (value: T, key: string | number) => void,
    ): void;
    isDate(value: unknown): value is Date;
    stringifyDate(value: Date): string;
    stringifyList(values: string[]): string;
    parseStringArray(value: string): string[] | null;
    Logger: new (
      name: string,
      options?: Record<string, unknown>,
    ) => {
      setSaveBuffer(buffer: unknown): void;
      log(message: string, ...args: unknown[]): void;
    };
  };
  modules?: {
    forEachModuleOfType(
      moduleType: string,
      callback: (title: string, module: { adaptorClass?: unknown; transform?: SaveTransform }) => void,
    ): void;
  };
  Tiddler: new (...fields: unknown[]) => Tiddler;
  hooks?: {
    addHook(name: string, hook: (tiddler: Tiddler, other: Tiddler) => Tiddler): void;
  };
  syncer?: {
    tiddlerInfo: Record<string, TiddlerInfoForSync>;
    storeTiddler(fields: Record<string, unknown>): void;
    syncadaptor?: {
      name?: string;
      isReady?(): boolean;
    };
  };
};

type SaveTransform = (title: string, fields: Record<string, string>, wiki: unknown) => Record<string, string> | null;

interface Tiddler {
  fields: Record<string, unknown>;
}

interface Wiki {
  getTiddler(title: string): Tiddler | undefined;
  /** False for a shadow tiddler that nothing overrides. */
  tiddlerExists(title: string): boolean;
  each(callback: (tiddler: Tiddler, title: string) => void): void;
  /** Goes up each time the tiddler is changed or deleted in this window. */
  getChangeCount(title: string): number;
  getTiddlerList(title: string): string[];
  addTiddler(tiddler: Tiddler): void;
  addEventListener(type: "change", listener: (changes: Record<string, { deleted?: boolean }>) => void): void;
}

interface SyncAdaptorOptions {
  wiki: Wiki;
}

interface TwStatus {
  username: string;
  anonymous: boolean;
  readOnly: boolean;
  space: {
    recipe: string;
  };
  wikiRootPath?: string | null;
}

interface TwPutTiddlerResult {
  bag: string;
  revision: string;
  savedPath: string;
  /** The note as saved, when its file differs from what was sent. */
  fields?: TwFields;
  modified: string;
  /** The copy that kept what was sent, when the note's file had changed on disk. */
  conflict?: { file: string; text: string };
}

type TwFields = Record<string, string>;

interface TauriBridge {
  tw_get_status(): Promise<TwStatus>;
  tw_get_skinny_tiddlers(): Promise<TwFields[]>;
  tw_reload_wiki_store(): Promise<void>;
  tw_get_tiddler(title: string): Promise<TwFields>;
  tw_put_tiddler(title: string, fields: TwFields): Promise<TwPutTiddlerResult>;
  tw_delete_tiddler(title: string): Promise<void>;
  report_unsaved?(unsaved: [title: string, reason: string][]): void;
}

type StatusCallback = (
  error: Error | null,
  isLoggedIn?: boolean,
  username?: string,
  isReadOnly?: boolean,
  isAnonymous?: boolean,
) => void;

type SkinnyTiddlersCallback = (error: Error | null, tiddlers?: TwFields[]) => void;
type SaveTiddlerCallback = (error: Error | null, adaptorInfo?: { bag: string }, revision?: string | null) => void;
type LoadTiddlerCallback = (error: Error | null, tiddler?: TwFields) => void;
type DeleteTiddlerCallback = (error: Error | null, ignored?: null) => void;

type TiddlerInfoForSync = {
  timestampLastSaved?: Date;
  revision?: string | number | null;
  changeCount?: number;
  adaptorInfo?: { bag?: string };
};

/** Minimal syncer surface for `getUpdatedTiddlers` (see TiddlyWiki5 syncer.js). */
type SyncerForUpdatedTiddlers = {
  tiddlerInfo: Record<string, TiddlerInfoForSync>;
  forceSyncFromServer?: boolean;
  syncFromServer?(): void;
  storeTiddler(fields: TwFields): void;
};

type GetUpdatedTiddlersCallback = (
  error: Error | null,
  updates?: { modifications: string[]; deletions: string[] },
) => void;

/** Optional third argument from SaveTiddlerTask / DeleteTiddlerTask. */
interface SaveTiddlerOptions {
  tiddlerInfo?: TiddlerInfoForSync;
}

interface DeleteTiddlerOptions {
  tiddlerInfo?: TiddlerInfoForSync;
}

interface SyncAdaptor {
  name: string;
  supportsLazyLoading: boolean;
  hasStatus: boolean;
  recipe: string;
  isLoggedIn: boolean;
  isReadOnly: boolean;
  isAnonymous: boolean;
  wikiRootPath?: string | null;
  wiki: Wiki;
  isReady(): boolean;
  getTiddlerInfo(tiddler: Tiddler): { bag: string };
  getTiddlerRevision(title: string): string | null;
  getStatus(callback: StatusCallback): void;
  getSkinnyTiddlers(callback: SkinnyTiddlersCallback): void;
  getUpdatedTiddlers?(syncer: SyncerForUpdatedTiddlers, callback: GetUpdatedTiddlersCallback): void;
  setLoggerSaveBuffer?(loggerForSaving: unknown): void;
  login?(username: string, password: string, callback: (error: Error | null) => void): void;
  logout?(callback: (error: Error | null) => void): void;
  saveTiddler(tiddler: Tiddler, callback: SaveTiddlerCallback, options?: SaveTiddlerOptions): void;
  loadTiddler(title: string, callback: LoadTiddlerCallback): void;
  deleteTiddler(title: string, callback: DeleteTiddlerCallback, options?: DeleteTiddlerOptions): void;
  flush(): Promise<void>;
  /** Sends a note that the syncer has not saved, without a wait: the page is going. False when there is none. */
  sendNow(title: string): boolean;
  /** False once Rust has another wiki open than the one this window loaded. */
  holdsOpenWiki(): Promise<boolean>;
  isLoading(): boolean;
}

interface SyncAdaptorConstructor {
  new (options: SyncAdaptorOptions): SyncAdaptor;
  prototype: SyncAdaptor;
}

type TauriWindow = Window & {
  __TW_TAURI_BRIDGE__?: TauriBridge;
  parent: Window & {
    __TW_TAURI_BRIDGE__?: TauriBridge;
  };
};

type TauriLogger = {
  setSaveBuffer(buffer: unknown): void;
  log(message: string, ...args: unknown[]): void;
};

type LocalAdaptorInstance = SyncAdaptor & {
  logger: TauriLogger;
  pendingSaveQueue: Record<string, PendingSaveEntry>;
  flushTimer: ReturnType<typeof setTimeout> | null;
  flushInProgress: Promise<void> | null;
  /** True while a saved note calls back: a save that arrives then was already waiting in the syncer. */
  inSaveCallback: boolean;
  /** Writes and deletes that reached the disk, so that leaving the wiki sees them go on. */
  written: number;
  saveError: Error | null;
  hasPendingEdits: boolean;
  /** Fetched by `getUpdatedTiddlers` but changed here since, so `loadTiddler` answers for them. */
  prefetched: Map<string, PrefetchedTiddler>;
  hasPrefetched: boolean;
  /** The window's own notes are in the wiki, so they can be shown while the rest is on its way. */
  openNotesLoaded: boolean;
  /** Until the wiki's saved tiddlers are here. A preloaded plugin is, but its unsaved work may not be. */
  loading: boolean;
  /** The last status or list request failed. */
  loadFailed: boolean;
};

type PrefetchedTiddler = {
  fields: TwFields;
  /** The window's change count for the copy this one replaces. */
  changeCount: number;
};

type PendingSaveEntry = {
  fields: TwFields;
  /** The window's change count for `fields`. */
  changeCount: number;
  callbacks: SaveTiddlerCallback[];
  bag: string;
  /** The write of this entry has been answered. */
  settled?: boolean;
};

(() => {
  "use strict";

  console.log("[tiddly:adaptor] module IIFE running", { browser: typeof $tw !== "undefined" && $tw.browser });

  const DEFAULT_BAG = "default";
  /** The open notes. A window for one note keeps its own, so it leaves those of the wiki alone. */
  const OPEN_NOTES_TITLES = ["$:/StoryList", "$:/HistoryList"];
  const START_TITLE = "$:/DefaultTiddlers";
  const TRASH_TITLE = "$:/TiddlyTrash";
  const windowNote = () => (window.parent as { __TIDDLY_NOTE__?: string }).__TIDDLY_NOTE__;
  const isOwnState = (title: string) => windowNote() !== undefined && OPEN_NOTES_TITLES.includes(title);
  const SAVE_DEBOUNCE_MS = 800;

  function toError(error: unknown): Error {
    return error instanceof Error ? error : new Error(String(error));
  }

  function getBridge(): TauriBridge {
    const tauriWindow = window as TauriWindow;
    const bridge = tauriWindow.__TW_TAURI_BRIDGE__ ?? tauriWindow.parent.__TW_TAURI_BRIDGE__;
    if (!bridge) {
      throw new Error("Missing Tauri bridge in host application");
    }
    return bridge;
  }

  /**
   * Fetches `titles` and stores them in one pass, so TiddlyWiki sends one change event and runs no
   * task for each. Returns the titles left to `loadTiddler`: a failed fetch, which it retries, and a
   * note edited or deleted here since. The first load stores the window's own notes ahead of the rest.
   * Edits made in this window belong to the wiki that was open, so after a switch the copy wins.
   */
  async function prefetchTiddlers(
    instance: LocalAdaptorInstance,
    syncer: SyncerForUpdatedTiddlers,
    titles: string[],
    sameWiki: boolean,
  ): Promise<string[]> {
    const bridge = getBridge();
    const changeCounts = new Map(
      titles.map((title) => [
        title,
        sameWiki ? (syncer.tiddlerInfo[title]?.changeCount ?? instance.wiki.getChangeCount(title)) : Infinity,
      ]),
    );
    // Swapped in when complete. A sync can come during a load, and an emptied map would read as loaded.
    const prefetched = new Map<string, PrefetchedTiddler>();
    const stored = new Set<string>();
    const fetchAll = (batch: string[]) =>
      Promise.all(
        batch.map((title) =>
          bridge.tw_get_tiddler(title).then(
            (fields) => {
              prefetched.set(title, { fields, changeCount: changeCounts.get(title)! });
            },
            () => undefined,
          ),
        ),
      );
    const store = (batch: Iterable<string>) => {
      for (const title of batch) {
        const entry = prefetched.get(title);
        if (!entry || instance.wiki.getChangeCount(title) > entry.changeCount) continue;
        // Written here, so the syncer saves it before it loads the disk copy. Not so for the lists TiddlyWiki builds.
        const unknown = !syncer.tiddlerInfo[title] && !OPEN_NOTES_TITLES.includes(title);
        if (sameWiki && unknown && instance.wiki.tiddlerExists(title)) continue;
        prefetched.delete(title);
        stored.add(title);
        syncer.storeTiddler(entry.fields);
      }
    };

    if (!instance.hasPrefetched) {
      const note = windowNote();
      const shown = note === undefined ? instance.wiki.getTiddlerList(OPEN_NOTES_TITLES[0]) : [note];
      let open = shown;
      if (note === undefined && changeCounts.has(START_TITLE)) {
        await fetchAll([START_TITLE]);
        const named = $tw.utils.parseStringArray(prefetched.get(START_TITLE)?.fields.text ?? "") ?? [];
        // A filter only gives the right start page on the whole wiki, so then nothing goes ahead.
        open = named.every((title) => changeCounts.has(title)) ? [...open, ...named, START_TITLE] : [];
      }
      open = [...new Set(open)].filter((title) => changeCounts.has(title));
      await fetchAll(open.filter((title) => !prefetched.has(title)));
      store(open);
      instance.openNotesLoaded = shown.some((title) => stored.has(title));
    }
    await fetchAll(titles.filter((title) => !stored.has(title) && !prefetched.has(title)));
    store(prefetched.keys());
    instance.prefetched = prefetched;
    instance.hasPrefetched = true;
    return titles.filter((title) => !stored.has(title));
  }

  function normalizeFieldValue(value: unknown): string {
    if (value === null || value === undefined) {
      return "";
    }
    if ($tw.utils.isDate(value)) {
      return $tw.utils.stringifyDate(value);
    }
    if (Array.isArray(value)) {
      return $tw.utils.stringifyList(value.map((item) => String(item)));
    }
    return String(value);
  }

  function normalizeFields(fields: Record<string, unknown>): TwFields {
    const result: TwFields = Object.create(null) as TwFields;
    $tw.utils.each(fields, (value, name) => {
      if (typeof name === "string" && value !== undefined) {
        result[name] = normalizeFieldValue(value);
      }
    });
    return result;
  }

  /** Applies each `tiddly-save-transform` module (e.g. Markdown storage) to the fields sent to disk. */
  function applySaveTransforms(title: string, fields: TwFields, wiki: Wiki): TwFields {
    let result = fields;
    $tw.modules?.forEachModuleOfType("tiddly-save-transform", (moduleTitle, mod) => {
      // A transform that throws must not leave the note unsaved, which also stops every later save.
      try {
        result = mod.transform?.(title, result, wiki) ?? result;
      } catch (error) {
        console.warn(`[tiddly:adaptor] ${moduleTitle} failed, so "${title}" is saved as it is`, error);
      }
    });
    return result;
  }

  /** Titles whose last write or delete failed, with the reason. */
  const unsaved = new Map<string, string>();

  /** Saving must go on when the shell cannot show it. */
  function tellShell(): void {
    try {
      getBridge().report_unsaved?.([...unsaved]);
    } catch (error) {
      console.warn(error);
    }
  }

  /**
   * Tells the shell. A state tiddler counts too: the syncer retries the first one that fails before
   * it sends any other, so while `$:/StoryList` fails the notes behind it are not saved either.
   */
  function noteSave(wiki: Wiki, title: string, error?: unknown): void {
    // A note deleted before it ever reached the disk leaves nothing to lose.
    if (error === undefined || (!wiki.tiddlerExists(title) && !$tw.syncer?.tiddlerInfo[title])) unsaved.delete(title);
    else unsaved.set(title, toError(error).message);
    tellShell();
  }

  /** New title to old title, for renames not yet saved. */
  const renames = new Map<string, string>();
  /** What was last sent for each title. A save that fails after a newer one was sent is not tried again. */
  const lastSent = new Map<string, PendingSaveEntry>();

  function noteRename(from: unknown, to: unknown): void {
    const old = String(from ?? "");
    const title = String(to ?? "");
    // A note renamed twice before a save still has its file under the first title.
    if (old && title && old !== title) renames.set(title, renames.get(old) ?? old);
  }

  // Saving a draft, and `wiki.renameTiddler`.
  $tw.hooks?.addHook("th-saving-tiddler", (tiddler: Tiddler, draft: Tiddler) => {
    noteRename(draft.fields["draft.of"], tiddler.fields.title);
    return tiddler;
  });
  $tw.hooks?.addHook("th-renaming-tiddler", (tiddler: Tiddler, old: Tiddler) => {
    noteRename(old.fields.title, tiddler.fields.title);
    return tiddler;
  });

  /**
   * `org-path` puts a restored note's file back. A copy of a note that is still here has it
   * too, and must get a file of its own.
   */
  function dropCopiedOrgPath(title: string, fields: TwFields, wiki: Wiki): void {
    const path = fields["org-path"];
    if (!path) return;
    wiki.each((other, otherTitle) => {
      if (otherTitle !== title && !other.fields["draft.of"] && other.fields["org-path"] === path) {
        delete fields["org-path"];
      }
    });
  }

  function isDraftTiddler(fields: Record<string, unknown>): boolean {
    return Boolean(fields["draft.of"]);
  }

  /**
   * The window is saving a note that it never loaded over one on disk: New, Journal or rename under
   * its title before it arrived. The one on disk is first saved under another title, so both stay.
   */
  async function keepSavedCopy(instance: LocalAdaptorInstance, title: string, newText = ""): Promise<void> {
    const bridge = getBridge();
    const read = async (name: string) =>
      instance.prefetched.get(name)?.fields ?? (await bridge.tw_get_tiddler(name).catch(() => undefined));
    const saved = await read(title);
    // The load that is still to come must not put the old copy back over the new one.
    const waiting = instance.prefetched.get(title);
    if (waiting) waiting.changeCount = -1;
    if (!saved || (saved.text ?? "") === newText) return;
    let copy = `${title} (saved copy)`;
    for (let n = 2; instance.wiki.getTiddler(copy) || (await read(copy)); n++) copy = `${title} (saved copy ${n})`;
    const { bag, revision: _revision, ...fields } = saved;
    const result = await bridge.tw_put_tiddler(copy, { ...fields, title: copy });
    $tw.syncer?.storeTiddler({ ...fields, title: copy, bag: bag ?? DEFAULT_BAG, revision: result.revision });
  }

  /** Gives the window what was saved, except where it changed the note since it sent it. */
  function takeSaved(instance: LocalAdaptorInstance, title: string, entry: PendingSaveEntry, saved: TwFields): void {
    const current = instance.wiki.getTiddler(title);
    if (!current) return;
    const now = normalizeFields(current.fields);
    const fields = { ...current.fields };
    // A text changed since it was sent lacks the lines the save patched in. Its old revision tells the store so.
    const behind = now.text !== entry.fields.text && saved.text !== entry.fields.text;
    for (const name of new Set([...Object.keys(entry.fields), ...Object.keys(saved)])) {
      if (name === "title" || name === "bag" || now[name] !== entry.fields[name]) continue;
      if (name === "revision" && behind) continue;
      if (saved[name] === undefined) delete fields[name];
      else fields[name] = saved[name];
    }
    // `storeTiddler` marks the note as saved. With a newer change in the window, it must be saved again.
    if (instance.wiki.getChangeCount(title) === entry.changeCount) $tw.syncer?.storeTiddler(fields);
    else instance.wiki.addTiddler(new $tw.Tiddler(fields));
  }

  function clearFlushTimer(instance: LocalAdaptorInstance): void {
    if (instance.flushTimer) {
      clearTimeout(instance.flushTimer);
      instance.flushTimer = null;
    }
  }

  function queuePendingSave(
    instance: LocalAdaptorInstance,
    title: string,
    fields: TwFields,
    bag: string,
    changeCount: number,
    callback: SaveTiddlerCallback,
  ): void {
    const existing = instance.pendingSaveQueue[title];
    if (existing) {
      existing.fields = fields;
      existing.changeCount = changeCount;
      existing.bag = bag;
      existing.callbacks.push(callback);
    } else {
      instance.pendingSaveQueue[title] = {
        fields,
        changeCount,
        callbacks: [callback],
        bag,
      };
    }
    instance.hasPendingEdits = true;
  }

  function flushPendingSaves(instance: LocalAdaptorInstance, reason: string): Promise<void> {
    // A page that is going cannot wait for the save under way.
    if (instance.flushInProgress && reason !== "unload") {
      return instance.flushInProgress;
    }
    clearFlushTimer(instance);
    // Tells the store which Trash this window changed. The field names the one it loaded, before its own saves.
    const trash = instance.pendingSaveQueue[TRASH_TITLE];
    const trashRevision = trash && $tw.syncer?.tiddlerInfo[TRASH_TITLE]?.revision;
    if (trashRevision) trash.fields = { ...trash.fields, revision: String(trashRevision) };
    const entries = Object.entries(instance.pendingSaveQueue);
    if (entries.length === 0) {
      instance.hasPendingEdits = false;
      return Promise.resolve();
    }
    instance.logger.log("flushPendingSaves: start", { reason, pending: entries.length });
    instance.pendingSaveQueue = Object.create(null) as Record<string, PendingSaveEntry>;
    instance.saveError = null;
    const bridge = getBridge();
    const failed: Record<string, PendingSaveEntry> = Object.create(null) as Record<string, PendingSaveEntry>;
    for (const [title, entry] of entries) lastSent.set(title, entry);
    instance.flushInProgress = Promise.all(
      entries.map(([title, entry]) =>
        bridge
          .tw_put_tiddler(title, entry.fields)
          .then((result) => {
            instance.logger.log("flushPendingSaves: saved", title, {
              revision: result.revision,
              savedPath: result.savedPath,
            });
            instance.written += 1;
            noteSave(instance.wiki, title);
            // The syncer starts its next task inside these calls.
            instance.inSaveCallback = !title.startsWith("$:/");
            try {
              for (const cb of entry.callbacks) {
                cb(null, { bag: result.bag || entry.bag }, result.revision);
              }
            } finally {
              instance.inSaveCallback = false;
            }
            // After the callbacks, which record what the syncer saved. The saved fields carry the date too.
            if (result.fields) takeSaved(instance, title, entry, result.fields);
            else showSavedDate(instance.wiki, title, result.modified);
            // ORG_CONFLICT_EVENT; the shell draws the notice.
            if (result.conflict) {
              const detail = { title, ...result.conflict };
              window.dispatchEvent(new CustomEvent("tiddly:org-conflict", { detail }));
            }
          })
          .catch((error) => {
            // A newer text of this note has been sent: an older one must not land after it.
            const outdated = lastSent.get(title) !== entry;
            if (!outdated) {
              failed[title] = {
                fields: entry.fields,
                changeCount: entry.changeCount,
                bag: entry.bag,
                callbacks: [],
              };
              noteSave(instance.wiki, title, error);
            }
            for (const cb of entry.callbacks) {
              cb(toError(error));
            }
            if (!outdated) throw { title, error };
          })
          .finally(() => (entry.settled = true)),
      ),
    )
      .then(() => {
        instance.hasPendingEdits = Object.keys(instance.pendingSaveQueue).length > 0;
        instance.logger.log("flushPendingSaves: ok", { reason, count: entries.length });
      })
      .catch((payload: unknown) => {
        const details = payload as { title?: string; error?: unknown };
        const err = toError(details?.error ?? payload);
        instance.saveError = err;
        instance.logger.log("flushPendingSaves: error", {
          reason,
          failedTitle: details?.title ?? "unknown",
          message: err.message,
        });
        instance.pendingSaveQueue = { ...failed, ...instance.pendingSaveQueue };
        instance.hasPendingEdits = Object.keys(instance.pendingSaveQueue).length > 0;
      })
      .finally(() => {
        instance.flushInProgress = null;
        // A save that arrived during this flush can have spent its timer on it.
        if (!instance.flushTimer && Object.values(instance.pendingSaveQueue).some((entry) => entry.callbacks.length)) {
          scheduleFlush(instance, 0);
        }
      });
    return instance.flushInProgress;
  }

  /**
   * Gives the wiki the date the file now has, so lists sorted by date follow without a reload. The syncer is
   * told that this change is saved. A note changed during the save gets its date from the next one.
   */
  function showSavedDate(wiki: Wiki, title: string, modified: string): void {
    const { syncer, Tiddler } = $tw;
    const info = syncer?.tiddlerInfo[title];
    const tiddler = wiki.getTiddler(title);
    if (title.startsWith("$:/") || !modified || !info || !tiddler || wiki.getChangeCount(title) !== info.changeCount)
      return;
    wiki.addTiddler(new Tiddler(tiddler, { modified }));
    info.changeCount = wiki.getChangeCount(title);
  }

  function scheduleFlush(instance: LocalAdaptorInstance, delayMs: number): void {
    clearFlushTimer(instance);
    instance.flushTimer = setTimeout(() => {
      instance.flushTimer = null;
      void flushPendingSaves(instance, "debounce");
    }, delayMs);
    instance.logger.log("saveTiddler: queued flush", {
      delayMs,
      pending: Object.keys(instance.pendingSaveQueue).length,
    });
  }

  const LocalTauriAdaptor = function (this: LocalAdaptorInstance, options: SyncAdaptorOptions) {
    console.log("[tiddly:adaptor] LocalTauriAdaptor constructed");
    this.wiki = options.wiki;
    this.hasStatus = false;
    this.recipe = "default";
    this.isLoggedIn = true;
    this.isReadOnly = false;
    this.isAnonymous = false;
    this.logger = new $tw.utils.Logger("TiddlyLocalTauriAdaptor", {
      colour: "cyan",
      enable: true,
    }) as TauriLogger;
    this.pendingSaveQueue = Object.create(null) as Record<string, PendingSaveEntry>;
    this.flushTimer = null;
    this.flushInProgress = null;
    this.inSaveCallback = false;
    this.written = 0;
    this.saveError = null;
    this.hasPendingEdits = false;
    this.prefetched = new Map();
    this.hasPrefetched = false;
    this.openNotesLoaded = false;
    this.loadFailed = false;
    try {
      this.loading = Boolean(getBridge());
    } catch {
      this.loading = false;
    }
    this.logger.log("constructed LocalTauriAdaptor");
    // A note that never reached the disk gets no delete from the syncer.
    this.wiki.addEventListener("change", (changes) => {
      for (const title of unsaved.keys()) if (changes[title]?.deleted) noteSave(this.wiki, title);
    });
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      const flushOnUnload = () => {
        if (!this.hasPendingEdits) {
          return;
        }
        void flushPendingSaves(this, "unload");
      };
      window.addEventListener("beforeunload", flushOnUnload);
      window.addEventListener("pagehide", flushOnUnload);
      window.addEventListener("unload", flushOnUnload);
    }
  } as unknown as SyncAdaptorConstructor;

  LocalTauriAdaptor.prototype.name = "tauri";
  LocalTauriAdaptor.prototype.supportsLazyLoading = true;

  LocalTauriAdaptor.prototype.setLoggerSaveBuffer = function (this: LocalAdaptorInstance, loggerForSaving: unknown) {
    this.logger.setSaveBuffer(loggerForSaving);
    this.logger.log("setLoggerSaveBuffer: attached to syncer log buffer");
  };

  LocalTauriAdaptor.prototype.isReady = function (this: SyncAdaptor) {
    return this.hasStatus;
  };

  LocalTauriAdaptor.prototype.getTiddlerInfo = function (tiddler: Tiddler) {
    return {
      bag: String(tiddler.fields.bag ?? DEFAULT_BAG),
    };
  };

  LocalTauriAdaptor.prototype.getTiddlerRevision = function (this: SyncAdaptor, title: string) {
    const tiddler = this.wiki.getTiddler(title);
    return tiddler ? String(tiddler.fields.revision ?? "") || null : null;
  };

  LocalTauriAdaptor.prototype.getStatus = function (this: LocalAdaptorInstance, callback: StatusCallback) {
    this.logger.log("getStatus: tw_get_status");
    let b: TauriBridge | undefined;
    try {
      b = getBridge();
    } catch (_e) {
      // Bridge not yet installed — this happens when TW boots before the parent
      // React shell's onLoad handler has had a chance to inject __TW_TAURI_BRIDGE__
      // onto this window. Retry shortly; the bridge will be present once onLoad fires.
      this.logger.log("getStatus: bridge not ready, retrying in 200ms");
      console.warn("[tiddly:adaptor] getStatus: bridge not ready, will retry");
      setTimeout(() => {
        this.getStatus(callback);
      }, 200);
      return;
    }
    b.tw_get_status()
      .then((status) => {
        this.hasStatus = true;
        // A reloaded frame has nothing unsaved, so an older notice goes.
        tellShell();
        // The bridge can come after the constructor ran.
        this.loading = !this.hasPrefetched;
        this.wikiRootPath = status.wikiRootPath;
        this.recipe = status.space.recipe;
        this.isLoggedIn = status.username !== "GUEST";
        this.isReadOnly = Boolean(status.readOnly);
        this.isAnonymous = Boolean(status.anonymous);
        this.logger.log("getStatus: ok", {
          recipe: this.recipe,
          username: status.username,
          isLoggedIn: this.isLoggedIn,
          readOnly: this.isReadOnly,
          anonymous: this.isAnonymous,
          wikiRootPath: status.wikiRootPath,
        });
        callback(null, this.isLoggedIn, status.username, this.isReadOnly, this.isAnonymous);
      })
      .catch((error) => {
        const err = toError(error);
        this.logger.log("getStatus: error", err);
        this.loadFailed = true;
        callback(err);
      });
  };

  LocalTauriAdaptor.prototype.getSkinnyTiddlers = function (
    this: LocalAdaptorInstance,
    callback: SkinnyTiddlersCallback,
  ) {
    this.logger.log("getSkinnyTiddlers: tw_get_skinny_tiddlers");
    getBridge()
      .tw_get_skinny_tiddlers()
      .then((tiddlers) => {
        this.logger.log("getSkinnyTiddlers: ok, count " + tiddlers.length);
        callback(null, tiddlers);
      })
      .catch((error) => {
        const err = toError(error);
        this.logger.log("getSkinnyTiddlers: error", err);
        callback(err);
      });
  };

  /**
   * Preferred path for SyncFromServerTask when present (syncer.js).
   * `tw_get_skinny_tiddlers` rescans `tiddlers/` on disk before returning; we diff that list
   * against the syncer's last-known state for modifications and deletions.
   * Drafts are never on disk, so a missing draft is not a deletion. After a switch to a sub wiki
   * it is one: this frame stays, and saving the draft would write it into the other wiki.
   */
  LocalTauriAdaptor.prototype.getUpdatedTiddlers = function (
    this: LocalAdaptorInstance,
    syncer: SyncerForUpdatedTiddlers,
    callback: GetUpdatedTiddlersCallback,
  ) {
    const tracked = Object.keys(syncer.tiddlerInfo).length;
    this.logger.log("getUpdatedTiddlers: start, syncer tiddlerInfo count", tracked);
    const bridge = getBridge();
    syncer.forceSyncFromServer = false;
    bridge
      .tw_get_skinny_tiddlers()
      .then(async (tiddlers) => {
        const { wikiRootPath } = await bridge.tw_get_status();
        const sameWiki = wikiRootPath === this.wikiRootPath;
        this.wikiRootPath = wikiRootPath;
        const incomingByTitle: Record<string, TwFields> = Object.create(null) as Record<string, TwFields>;
        const modifications: string[] = [];
        $tw.utils.each(tiddlers, (fields) => {
          const title = fields.title;
          if (!title || isOwnState(title)) {
            return;
          }
          incomingByTitle[title] = fields;
          const incomingRevision = String(fields.revision ?? "");
          const info = syncer.tiddlerInfo[title];
          const currRevision =
            info != null && info.revision != null && info.revision !== undefined ? String(info.revision) : null;
          if (currRevision !== incomingRevision) {
            modifications.push(title);
          }
        });
        const deletions: string[] = [];
        $tw.utils.each(Object.keys(syncer.tiddlerInfo), (title) => {
          if (incomingByTitle[title] || isOwnState(title)) return;
          const fields = this.wiki.getTiddler(title)?.fields;
          if (sameWiki && fields && isDraftTiddler(fields)) return;
          deletions.push(title);
        });
        this.logger.log("getUpdatedTiddlers: ok", {
          onDiskSkinny: tiddlers.length,
          modifications: modifications.length,
          deletions: deletions.length,
          modificationTitles: modifications,
          deletionTitles: deletions,
        });
        // The syncer loads each modification as its own task, and each task looks at every
        // tiddler, so start-up time grows with the square of the note count. Store them here.
        return prefetchTiddlers(this, syncer, modifications, sameWiki).then((unstored) => {
          this.loadFailed = false;
          // At the end of a sync the syncer forgets a request made during it, such as a window
          // focus after an outside edit. The fetch makes that likely, so ask again.
          const askedAgain = syncer.forceSyncFromServer;
          callback(null, { modifications: unstored, deletions });
          if (askedAgain) syncer.syncFromServer?.();
        });
      })
      .catch((error) => {
        const err = toError(error);
        this.logger.log("getUpdatedTiddlers: error", err);
        this.loadFailed = true;
        syncer.forceSyncFromServer = true;
        callback(err);
      });
  };

  LocalTauriAdaptor.prototype.login = function (
    this: LocalAdaptorInstance,
    username: string,
    _password: string,
    callback: (error: Error | null) => void,
  ) {
    this.logger.log("login: no-op (local)", { username });
    callback(null);
  };

  LocalTauriAdaptor.prototype.logout = function (this: LocalAdaptorInstance, callback: (error: Error | null) => void) {
    this.logger.log("logout: no-op (local)");
    callback(null);
  };

  LocalTauriAdaptor.prototype.saveTiddler = function (
    this: LocalAdaptorInstance,
    tiddler: Tiddler,
    callback: SaveTiddlerCallback,
    options?: SaveTiddlerOptions,
  ) {
    const title = String(tiddler.fields.title ?? "");
    if (this.isReadOnly) {
      this.logger.log("saveTiddler: skipped (read-only)", title);
      callback(null);
      return;
    }
    const fields = normalizeFields(tiddler.fields);
    if (isDraftTiddler(fields) || isOwnState(title)) {
      this.logger.log("saveTiddler: skipped (not kept on disk)", title);
      callback(null, { bag: String(options?.tiddlerInfo?.adaptorInfo?.bag ?? DEFAULT_BAG) }, null);
      return;
    }
    dropCopiedOrgPath(title, fields, this.wiki);
    // Only this window may name a rename, so a note's own field of that name is dropped.
    delete fields["org-renamed-from"];
    const renamedFrom = renames.get(title);
    if (renamedFrom) fields["org-renamed-from"] = renamedFrom;
    const done: SaveTiddlerCallback = (error, ...saved) => {
      if (!error) renames.delete(title);
      callback(error, ...saved);
    };
    const bag = String(fields.bag ?? options?.tiddlerInfo?.adaptorInfo?.bag ?? DEFAULT_BAG);
    const outgoing = applySaveTransforms(title, fields, this.wiki);
    // Taken now: an edit made while the copy is saved is not part of `outgoing`.
    const changeCount = this.wiki.getChangeCount(title);
    // Already on its way, as after `sendNow`: that write answers for this save too.
    const sending = lastSent.get(title);
    if (sending && !sending.settled && sending.changeCount === changeCount) {
      sending.callbacks.push(done);
      return;
    }
    const queue = () => {
      queuePendingSave(this, title, outgoing, bag, changeCount, done);
      // The pause is for the first save after quiet. With more notes waiting it would be paid for
      // each one. State tiddlers such as $:/StoryList always wait.
      scheduleFlush(this, this.inSaveCallback && !title.startsWith("$:/") ? 0 : SAVE_DEBOUNCE_MS);
      this.logger.log("saveTiddler: queued", title, {
        pending: Object.keys(this.pendingSaveQueue).length,
      });
    };
    // The syncer has no info for a note that this window never loaded or saved.
    const isUnloaded = this.prefetched.has(title) || (this.loadFailed && !this.hasPrefetched);
    if (options?.tiddlerInfo || !isUnloaded || OPEN_NOTES_TITLES.includes(title)) {
      queue();
      return;
    }
    keepSavedCopy(this, title, outgoing.text).then(queue, (error) => {
      noteSave(this.wiki, title, error);
      done(toError(error));
    });
  };

  LocalTauriAdaptor.prototype.loadTiddler = function (
    this: LocalAdaptorInstance,
    title: string,
    callback: LoadTiddlerCallback,
  ) {
    const prefetched = this.prefetched.get(title);
    if (prefetched) {
      // A microtask, not a direct call: the syncer chains the next load from this callback,
      // and a direct call would recurse once per tiddler.
      queueMicrotask(() => {
        // Only now, so that `isLoading` stays true until the last note is in the wiki.
        this.prefetched.delete(title);
        // An edit or delete made here since the last sync is newer than the prefetched copy.
        callback(null, this.wiki.getChangeCount(title) > prefetched.changeCount ? undefined : prefetched.fields);
      });
      return;
    }
    this.logger.log("loadTiddler: tw_get_tiddler", title);
    getBridge()
      .tw_get_tiddler(title)
      .then((tiddler) => {
        this.logger.log("loadTiddler: ok", title);
        callback(null, tiddler);
      })
      .catch((error) => {
        const err = toError(error);
        this.logger.log("loadTiddler: error", title, err);
        callback(err);
      });
  };

  LocalTauriAdaptor.prototype.isLoading = function (this: LocalAdaptorInstance) {
    if (this.hasPrefetched && this.prefetched.size === 0) this.loading = false;
    return this.loading && !this.loadFailed;
  };

  LocalTauriAdaptor.prototype.flush = async function (this: LocalAdaptorInstance) {
    await flushPendingSaves(this, "leave-wiki");
    if (this.saveError) throw this.saveError;
  };

  LocalTauriAdaptor.prototype.holdsOpenWiki = function (this: LocalAdaptorInstance) {
    return getBridge()
      .tw_get_status()
      .then(
        ({ wikiRootPath }) => wikiRootPath === this.wikiRootPath,
        () => true,
      );
  };

  LocalTauriAdaptor.prototype.sendNow = function (this: LocalAdaptorInstance, title: string) {
    const tiddler = this.wiki.getTiddler(title);
    const info = $tw.syncer?.tiddlerInfo[title];
    // Not while the wiki under this window changes, or once it is deleted: the save would go elsewhere.
    const gone = (window as Window & { __TIDDLY_WIKI_DELETED__?: boolean }).__TIDDLY_WIKI_DELETED__;
    // The syncer never saves a $:/temp/ note, so it must not record this one as saved.
    if (!tiddler || !this.hasStatus || this.isReadOnly || gone || title.startsWith("$:/temp/")) return false;
    if (info && this.wiki.getChangeCount(title) <= (info.changeCount ?? 0)) return false;
    const changeCount = this.wiki.getChangeCount(title);
    // Recorded as the syncer's own task does, so a page that stays does not save the note again.
    const saved: SaveTiddlerCallback = (error, adaptorInfo, revision) => {
      if (error) return;
      $tw.syncer!.tiddlerInfo[title] = { changeCount, adaptorInfo, revision, timestampLastSaved: new Date() };
    };
    this.saveTiddler(tiddler, saved, { tiddlerInfo: info });
    void flushPendingSaves(this, "unload");
    return true;
  };

  /**
   * Matches TiddlyWeb adaptor semantics: if we never had a bag on the server, skip remote delete.
   * For on-disk wiki, `tw_delete_tiddler` is still safe if the file is absent.
   */
  LocalTauriAdaptor.prototype.deleteTiddler = function (
    this: LocalAdaptorInstance,
    title: string,
    callback: DeleteTiddlerCallback,
    options?: DeleteTiddlerOptions,
  ) {
    if (this.isReadOnly) {
      this.logger.log("deleteTiddler: skipped (read-only)", title);
      callback(null, null);
      return;
    }
    const bag = options?.tiddlerInfo?.adaptorInfo?.bag;
    if (options?.tiddlerInfo != null && !bag) {
      this.logger.log("deleteTiddler: skipped (no server bag)", title);
      noteSave(this.wiki, title);
      callback(null, null);
      return;
    }
    this.logger.log("deleteTiddler: flushing before delete", title);
    flushPendingSaves(this, "before-delete")
      .then(() => getBridge().tw_delete_tiddler(title))
      .then(() => {
        this.written += 1;
        noteSave(this.wiki, title);
        this.logger.log("deleteTiddler: ok", title);
        callback(null, null);
      })
      .catch((error) => {
        const err = toError(error);
        noteSave(this.wiki, title, err);
        this.logger.log("deleteTiddler: error", title, err);
        callback(err);
      });
  };

  // A sandboxed preview has no bridge to sync with, and would ask for it for ever.
  if ("__TIDDLY_HOST__" in globalThis) return;

  console.log("[tiddly:adaptor] registering adaptorClass, $tw.browser =", $tw.browser);
  if ($tw.browser) {
    // TiddlyWiki runs this file as a CommonJS module. @types/node already declares the
    // global `exports`, so narrow it here instead of redeclaring it.
    const moduleExports: { adaptorClass?: SyncAdaptorConstructor } = exports;
    moduleExports.adaptorClass = LocalTauriAdaptor;
  }

  // Diagnostic: after TW boot settles, dump syncer state to console.
  setTimeout(function () {
    const syncer = typeof $tw !== "undefined" ? $tw.syncer : null;
    let adaptorCount = 0;
    if (typeof $tw !== "undefined" && $tw.modules) {
      $tw.modules.forEachModuleOfType("syncadaptor", function (title, mod) {
        adaptorCount++;
        console.log("[tiddly:adaptor] discovered syncadaptor:", title, "adaptorClass:", !!mod.adaptorClass);
      });
    }
    console.log("[tiddly:adaptor] post-boot syncer state:", {
      hasSyncer: !!syncer,
      syncadaptorName: syncer?.syncadaptor?.name ?? "none",
      syncadaptorReady: syncer?.syncadaptor?.isReady?.() ?? "no syncer",
      totalAdaptorModules: adaptorCount,
    });
  }, 2000);
})();
