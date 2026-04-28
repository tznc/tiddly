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
  };
};

declare const exports: {
  adaptorClass?: SyncAdaptorConstructor;
};

interface Tiddler {
  fields: Record<string, unknown>;
}

interface Wiki {
  getTiddler(title: string): Tiddler | undefined;
}

interface SyncAdaptorOptions {
  wiki: Wiki;
}

interface TwStatus {
  username: string;
  anonymous: boolean;
  read_only: boolean;
  space: {
    recipe: string;
  };
}

interface TwPutTiddlerResult {
  bag: string;
  revision: string;
}

type TwFields = Record<string, string>;

interface TauriBridge {
  tw_get_status(): Promise<TwStatus>;
  tw_get_skinny_tiddlers(): Promise<TwFields[]>;
  tw_get_tiddler(title: string): Promise<TwFields>;
  tw_put_tiddler(title: string, fields: TwFields): Promise<TwPutTiddlerResult>;
  tw_delete_tiddler(title: string): Promise<void>;
}

type StatusCallback = (
  error: Error | null,
  isLoggedIn?: boolean,
  username?: string,
  isReadOnly?: boolean,
  isAnonymous?: boolean,
) => void;

type SkinnyTiddlersCallback = (error: Error | null, tiddlers?: TwFields[]) => void;
type SaveTiddlerCallback = (
  error: Error | null,
  adaptorInfo?: { bag: string },
  revision?: string,
) => void;
type LoadTiddlerCallback = (error: Error | null, tiddler?: TwFields) => void;
type DeleteTiddlerCallback = (error: Error | null, ignored?: null) => void;

interface SyncAdaptor {
  name: string;
  supportsLazyLoading: boolean;
  hasStatus: boolean;
  recipe: string;
  isLoggedIn: boolean;
  isReadOnly: boolean;
  isAnonymous: boolean;
  wiki: Wiki;
  isReady(): boolean;
  getTiddlerInfo(tiddler: Tiddler): { bag: string };
  getTiddlerRevision(title: string): string | null;
  getStatus(callback: StatusCallback): void;
  getSkinnyTiddlers(callback: SkinnyTiddlersCallback): void;
  saveTiddler(tiddler: Tiddler, callback: SaveTiddlerCallback): void;
  loadTiddler(title: string, callback: LoadTiddlerCallback): void;
  deleteTiddler(title: string, callback: DeleteTiddlerCallback): void;
}

interface SyncAdaptorConstructor {
  new (options: SyncAdaptorOptions): SyncAdaptor;
  prototype: SyncAdaptor;
}

interface Window {
  __TW_TAURI_BRIDGE__?: TauriBridge;
}

(() => {
  "use strict";

  const DEFAULT_BAG = "default";

  function toError(error: unknown): Error {
    return error instanceof Error ? error : new Error(String(error));
  }

  function getBridge(): TauriBridge {
    const bridge = window.__TW_TAURI_BRIDGE__ ?? window.parent.__TW_TAURI_BRIDGE__;
    if (!bridge) {
      throw new Error("Missing Tauri bridge in host application");
    }
    return bridge;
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

  const LocalTauriAdaptor = function (this: SyncAdaptor, options: SyncAdaptorOptions) {
    this.wiki = options.wiki;
    this.hasStatus = false;
    this.recipe = "default";
    this.isLoggedIn = true;
    this.isReadOnly = false;
    this.isAnonymous = false;
  } as unknown as SyncAdaptorConstructor;

  LocalTauriAdaptor.prototype.name = "tauri";
  LocalTauriAdaptor.prototype.supportsLazyLoading = true;

  LocalTauriAdaptor.prototype.isReady = function () {
    return this.hasStatus;
  };

  LocalTauriAdaptor.prototype.getTiddlerInfo = function (tiddler: Tiddler) {
    return {
      bag: String(tiddler.fields.bag ?? DEFAULT_BAG),
    };
  };

  LocalTauriAdaptor.prototype.getTiddlerRevision = function (title: string) {
    const tiddler = this.wiki.getTiddler(title);
    return tiddler ? String(tiddler.fields.revision ?? "") || null : null;
  };

  LocalTauriAdaptor.prototype.getStatus = function (
    callback: StatusCallback,
  ) {
    getBridge()
      .tw_get_status()
      .then((status) => {
        this.hasStatus = true;
        this.recipe = status.space.recipe;
        this.isLoggedIn = status.username !== "GUEST";
        this.isReadOnly = Boolean(status.read_only);
        this.isAnonymous = Boolean(status.anonymous);
        callback(null, this.isLoggedIn, status.username, this.isReadOnly, this.isAnonymous);
      })
      .catch((error) => {
        callback(toError(error));
      });
  };

  LocalTauriAdaptor.prototype.getSkinnyTiddlers = function (
    callback: SkinnyTiddlersCallback,
  ) {
    getBridge()
      .tw_get_skinny_tiddlers()
      .then((tiddlers) => {
        callback(null, tiddlers);
      })
      .catch((error) => {
        callback(toError(error));
      });
  };

  LocalTauriAdaptor.prototype.saveTiddler = function (
    tiddler: Tiddler,
    callback: SaveTiddlerCallback,
  ) {
    const fields = normalizeFields(tiddler.fields);
    getBridge()
      .tw_put_tiddler(String(tiddler.fields.title), fields)
      .then((result) => {
        callback(null, { bag: result.bag }, result.revision);
      })
      .catch((error) => {
        callback(toError(error));
      });
  };

  LocalTauriAdaptor.prototype.loadTiddler = function (
    title: string,
    callback: LoadTiddlerCallback,
  ) {
    getBridge()
      .tw_get_tiddler(title)
      .then((tiddler) => {
        callback(null, tiddler);
      })
      .catch((error) => {
        callback(toError(error));
      });
  };

  LocalTauriAdaptor.prototype.deleteTiddler = function (
    title: string,
    callback: DeleteTiddlerCallback,
  ) {
    getBridge()
      .tw_delete_tiddler(title)
      .then(() => {
        callback(null, null);
      })
      .catch((error) => {
        callback(toError(error));
      });
  };

  if ($tw.browser) {
    exports.adaptorClass = LocalTauriAdaptor;
  }
})();
