import { type FormEvent, type ReactElement, type ReactNode, useEffect, useRef, useState } from "react";
import { Badge } from "../components/ui/badge";
import { confirmInWiki } from "../lib/confirm";
import { onShellMessage } from "../lib/messages";
import { SAVE_NOW_EVENT } from "../lib/save-now";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import { Field, FieldLabel } from "../components/ui/field";
import { Input } from "../components/ui/input";
import { Switch } from "../components/ui/switch";
import { Tabs, TabsTrigger } from "../components/ui/tabs";
import {
  type Draft,
  DRAFT_PREFIX,
  draftFields,
  type DraftStatus,
  draftStatus,
  type DraftWiki,
  foreignName,
  listDamaged,
  listDrafts,
  newDraft,
  otherVersion,
  packFields,
  packMark,
  packTitleOf,
  parseDraft,
  savedDraft,
} from "./drafts";
import { CodeEditor } from "./editor";
import type { LeaveWiki } from "../../template-src/leave-wiki";
import {
  buildWorkshopPack,
  extraTitles,
  innerTiddlers,
  pageTitle,
  slugify,
  widgetName,
  withoutTiddlers,
  type WorkshopDraft,
} from "./pack";
import { addFiles, Console, FilesPanel, NAME_LIMIT, nameOf, NotesPanel, SettingsPanel } from "./panels";
import { useLivePreview } from "./preview";
import { OPEN_PLUGIN_TITLE } from "./shared";
import { statusLabel, TurnOn } from "./turn-on";

export interface WorkshopStore {
  /** Whether the wiki still loads. Until then a draft can be missing here. */
  loading: () => boolean;
  drafts: () => Draft[];
  /** Drafts that cannot be read, by slug, with their text. */
  damaged: () => ReturnType<typeof listDamaged>;
  copyText: (text: string) => void;
  /** Deletes a draft that cannot be read. Its plugin stays. */
  removeDamaged: (slug: string) => void;
  create: (name: string, tag?: string) => Draft;
  /** The saved text of a draft, to notice when another window or a sync changed it. */
  saved: (slug: string) => string | undefined;
  /** The mark of the installed plugin. */
  mark: (draft: Draft) => string | null;
  /** The mark of the plugin the wiki runs, while that is still the installed one. */
  keptMark: (draft: Draft) => string | undefined;
  /** The installed plugin and its mark, when it did not come from this draft. */
  other: (draft: Draft) => { plugin: WorkshopDraft; mark: string } | null;
  save: (draft: Draft) => void;
  /** Code in the installed plugin that the editor does not show, until the user chooses to keep it. */
  extras: (draft: Draft) => string[];
  keepExtras: (draft: Draft) => void;
  removeExtras: (draft: Draft) => void;
  /** Writes the draft to the app at once. The wiki does that a moment after a save, which a reload would cut off. */
  write: (draft: Draft) => Promise<unknown>;
  /** The name of an installed plugin under this draft's tag that the workshop did not make. */
  foreign: (draft: Draft) => string | null;
  /** Deletes the draft and its plugin. A running plugin stops with a restart of the wiki. */
  remove: (draft: Draft) => Promise<void>;
  status: (draft: Draft) => DraftStatus;
  /** Whether the wiki runs this plugin now, also in an older version. */
  isOn: (draft: Draft) => boolean;
  /** Whether the UI kit is on. A plugin written here cannot run without it. */
  hasKit: () => boolean;
  /** The plugin that the user turned on just before the wiki reloaded. It is told once. */
  takeTurnedOn: () => Draft | null;
  /** The plugin whose page the user came from, to open its code. It is told once. */
  takeAsked: () => Draft | null;
  pack: (draft: Draft) => ReturnType<typeof buildWorkshopPack>;
  /** Saves the draft and its pack, and asks the app to review the plugin. */
  turnOn: (draft: Draft, pack: ReturnType<typeof buildWorkshopPack>) => Promise<void>;
}

export type WorkshopWiki = DraftWiki & {
  addTiddler(fields: Record<string, string>): void;
  deleteTiddler(title: string): void;
  getPluginInfo?(title: string): { tiddlers?: Record<string, unknown> } | null;
  unregisterPluginTiddlers?(type: string | null, titles: string[]): void;
  unpackPluginTiddlers?(): void;
  enqueueTiddlerEvent?(title: string): void;
};

/** Where the app keeps what the user approved: `<key id>/<title of the plugin>`. */
const APPROVAL_PREFIX = "$:/config/Tiddly/PluginApprovals/";
const TURNED_ON_KEY = "tiddly.workshop.turned-on";
const DELETED_KEY = "tiddly.workshop.deleted";

/** Whether the wiki restarts because a running plugin was deleted here. It is told once. */
export const takeDeleted = () => {
  try {
    const isDeleted = sessionStorage.getItem(DELETED_KEY) !== null;
    sessionStorage.removeItem(DELETED_KEY);
    return isDeleted;
  } catch {
    return false;
  }
};

/**
 * The slug of the plugin whose review the user was sent to last, in this window, if the wiki now runs
 * the version that was sent. A declined update leaves the old one running.
 */
export const turnedOnSlug = (booted: Shell["__TIDDLY_BOOT_PLUGINS__"]) => {
  try {
    const [slug, mark] = sessionStorage.getItem(TURNED_ON_KEY)?.split(" ") ?? [];
    const pack = booted?.find(({ title }) => title === packTitleOf(slug));
    return pack && packMark(pack) === mark ? slug : null;
  } catch {
    return null;
  }
};
const markTurnedOn = (value: string | null) => {
  try {
    if (value) sessionStorage.setItem(TURNED_ON_KEY, value);
    else sessionStorage.removeItem(TURNED_ON_KEY);
  } catch {
    // Without storage the wiki reloads without the message.
  }
};

/** The hidden code the user chose to keep. Not in the wiki, where an import could bring the choice along. */
const KEPT_KEY = "tiddly.workshop.kept:";

/** Of the wiki's own tools: SHA-256, because a crafted pack must not match a choice the user made. */
declare const $tw: { utils: { sha256: (text: string) => string; copyToClipboard: (text: string) => void } };

/** What the app shell gives the wiki: the bridge, and the plugins this wiki booted with. */
interface Shell {
  __TW_TAURI_BRIDGE__?: {
    tw_put_tiddler: (title: string, fields: Record<string, string>) => Promise<unknown>;
  };
  __TIDDLY_BOOT_PLUGINS__?: Record<string, string>[];
}

// Both outlast a store: the widget makes a new one each time the wiki changes.
/** By the fields of the pack, which the wiki replaces and never changes: a large pack is read once. */
const readExtras = new WeakMap<object, { titles: string[]; mark: string }>();
/** Choices made here, for when the browser cannot store one. */
const kept = new Map<string, string>();

/** Drafts kept as tiddlers in the user's wiki. `sync` reads back what the app saved. */
export const wikiStore = (
  wiki: WorkshopWiki,
  shell: Shell,
  sync: () => void,
  loading: () => boolean = () => false,
): WorkshopStore => {
  const save = (draft: Draft) => wiki.addTiddler(draftFields(draft));
  const booted = ({ slug }: Draft) => shell.__TIDDLY_BOOT_PLUGINS__?.find(({ title }) => title === packTitleOf(slug));
  const running = (draft: Draft) => booted(draft)?.text;
  // The boot list keeps a plugin that was deleted since, so the wiki's own pack must match too.
  const keptMark = (draft: Draft) => {
    const [old, pack] = [booted(draft), packFields(wiki, draft.slug)];
    return old && pack && packMark(old) === packMark(pack) ? packMark(old) : undefined;
  };
  const write = async (draft: Draft) => {
    const fields = draftFields(draft);
    await shell.__TW_TAURI_BRIDGE__?.tw_put_tiddler(fields.title, fields);
  };
  const extraTitlesOf = (slug: string) => {
    const fields = wiki.getTiddler(packTitleOf(slug))?.fields;
    const pack = packFields(wiki, slug);
    if (!fields || !pack) return { titles: [], mark: "" };
    let read = readExtras.get(fields);
    if (!read) {
      const titles = extraTitles(pack, slug);
      let mark = "";
      if (titles.length > 0) {
        const { tiddlers = {} } = JSON.parse(pack.text) as { tiddlers?: Record<string, unknown> };
        const code = JSON.stringify(titles.map((title) => [title, tiddlers[title]]));
        // A digest: the code itself can be larger than the browser stores.
        mark = `${code.length}-${$tw.utils.sha256(code)}`;
      }
      read = { titles, mark };
      readExtras.set(fields, read);
    }
    return read;
  };
  const hasKit = () => wiki.getTiddler("$:/config/Plugins/Disabled/$:/plugins/tiddly-app-ui")?.fields.text !== "yes";
  const foreign = ({ slug }: Draft) => foreignName(packFields(wiki, slug));
  /** The widget stays registered until a restart, which must not come before the deletion is saved. */
  const restart = async () => {
    const post = async () => {
      try {
        sessionStorage.setItem(DELETED_KEY, "yes");
      } catch {
        // Without storage the wiki restarts on its start page.
      }
      window.parent.postMessage({ type: "tiddly:restart-wiki" }, "*");
    };
    const { __TIDDLY_LEAVE_WIKI__: leave } = window as { __TIDDLY_LEAVE_WIKI__?: LeaveWiki };
    await (leave ? leave(post) : post());
  };
  return {
    loading,
    extras: ({ slug }) => {
      const { titles, mark } = extraTitlesOf(slug);
      return kept.get(slug) === mark || localStorage.getItem(KEPT_KEY + slug) === mark ? [] : titles;
    },
    keepExtras: ({ slug }) => {
      const { mark } = extraTitlesOf(slug);
      kept.set(slug, mark);
      try {
        localStorage.setItem(KEPT_KEY + slug, mark);
      } catch {
        // The choice then lasts until the wiki reloads.
      }
    },
    removeExtras: ({ slug }) => {
      const pack = packFields(wiki, slug);
      if (pack) wiki.addTiddler(withoutTiddlers(pack, slug, extraTitlesOf(slug).titles));
    },
    drafts: () => listDrafts(wiki),
    damaged: () => listDamaged(wiki),
    copyText: (text) => $tw.utils.copyToClipboard(text),
    removeDamaged: (slug) => {
      // A sync can have repaired it while the question was open.
      if (listDamaged(wiki).some((draft) => draft.slug === slug)) wiki.deleteTiddler(DRAFT_PREFIX + slug);
    },
    saved: (slug) => savedDraft(wiki, slug),
    mark: ({ slug }) => {
      const pack = packFields(wiki, slug);
      return pack ? packMark(pack) : null;
    },
    keptMark,
    other: (draft) => {
      const pack = packFields(wiki, draft.slug);
      const plugin = otherVersion(draft, pack);
      return pack && plugin ? { plugin, mark: packMark(pack) } : null;
    },
    create: (name, tag) => {
      const draft = newDraft(wiki, name, tag);
      save(draft);
      return draft;
    },
    save,
    write,
    foreign,
    remove: async (draft) => {
      const { slug } = draft;
      wiki.deleteTiddler(DRAFT_PREFIX + slug);
      if (foreign(draft) !== null) return;
      const title = packTitleOf(slug);
      const isRunning = running(draft) !== undefined;
      const registered = wiki.getPluginInfo?.(title)?.tiddlers ?? {};
      // A plugin that is off is not registered, so the titles in its own text count too.
      const owned = Object.keys({ ...innerTiddlers(packFields(wiki, slug)), ...registered });
      wiki.deleteTiddler(title);
      for (const approval of wiki.allTitles()) {
        if (approval.startsWith(APPROVAL_PREFIX) && approval.endsWith(`/${title}`)) wiki.deleteTiddler(approval);
      }
      // TiddlyWiki keeps what a plugin added, such as its sidebar link, until the next start.
      wiki.unregisterPluginTiddlers?.(null, [title]);
      wiki.unpackPluginTiddlers?.();
      // A note saved over one of the plugin's own tiddlers, such as its page, goes with it.
      for (const inner of owned) if (inner.startsWith(`${title}/`)) wiki.deleteTiddler(inner);
      for (const shadow of Object.keys(registered)) wiki.enqueueTiddlerEvent?.(shadow);
      if (isRunning) await restart();
    },
    status: (draft) => {
      const disabled = wiki.getTiddler(`$:/config/Plugins/Disabled/${packTitleOf(draft.slug)}`)?.fields.text === "yes";
      const status = draftStatus(draft, packFields(wiki, draft.slug), running(draft), disabled);
      return status === "on" && !hasKit() ? "kit" : status;
    },
    isOn: (draft) => running(draft) !== undefined,
    hasKit,
    takeTurnedOn: () => {
      const slug = turnedOnSlug(shell.__TIDDLY_BOOT_PLUGINS__);
      markTurnedOn(null);
      const draft = listDrafts(wiki).find((candidate) => candidate.slug === slug);
      return draft && running(draft) === packFields(wiki, draft.slug)?.text ? draft : null;
    },
    takeAsked: () => {
      const page = wiki.getTiddler(OPEN_PLUGIN_TITLE)?.fields.text;
      if (!page) return null;
      wiki.deleteTiddler(OPEN_PLUGIN_TITLE);
      return listDrafts(wiki).find(({ slug }) => pageTitle(slug) === page) ?? null;
    },
    pack: (draft) => buildWorkshopPack(draft, packFields(wiki, draft.slug)),
    turnOn: async (draft, pack) => {
      const title = packTitleOf(draft.slug);
      const bridge = shell.__TW_TAURI_BRIDGE__;
      if (!bridge) throw new Error("Open this wiki in the Tiddly app to turn plugins on.");
      const keep = keptMark(draft) !== undefined;
      await write(draft);
      await bridge.tw_put_tiddler(title, pack);
      sync();
      markTurnedOn(`${draft.slug} ${packMark(pack)}`);
      window.parent.postMessage({ type: "tiddly:review-plugin", title, keep }, "*");
    },
  };
};

/** Quiet time after the last change before a draft is saved. */
export const SAVE_DELAY_MS = 500;

/** Time between two saves. Each one writes the plugin's files too: this keeps it to about 1 MB a second. */
const saveGap = ({ assets }: Draft) => assets.reduce((sum, { text }) => sum + text.length, 0) / 1000;

const TABS = [
  ["code", "Code"],
  ["files", "Files"],
  ["notes", "Sample notes"],
  ["settings", "Settings"],
] as const;

/**
 * Keeps the draft in state and saves it once typing pauses, when the app is about to leave and when the
 * workspace closes. Another window can save or delete the same draft, so nothing is saved over a change
 * this editor has not seen. Leaving before the user has chosen keeps what they typed as a second draft.
 */
const useAutosave = (initial: Draft, store: WorkshopStore) => {
  const [draft, setDraft] = useState(initial);
  /** Changes when the text of the draft did not come from this editor. */
  const [revision, setRevision] = useState(0);
  const [conflict, setConflict] = useState<"changed" | "deleted" | null>(null);
  const unsaved = useRef<Draft | null>(null);
  const seen = useRef(store.saved(initial.slug));
  const latest = useRef(draft);
  const savedAt = useRef(-Infinity);
  const save = (next: Draft) => {
    store.save(next);
    savedAt.current = Date.now();
    seen.current = store.saved(next.slug);
    unsaved.current = null;
  };
  /** Shows what another window saved. With unsaved work here, the user decides first. */
  const follow = () => {
    const now = store.saved(initial.slug);
    if (now === seen.current) return true;
    const theirs = now === undefined ? null : parseDraft(initial.slug, now);
    if (theirs && !unsaved.current) replace(theirs);
    else setConflict(now === undefined ? "deleted" : "changed");
    return false;
  };
  const replace = (next: Draft) => {
    seen.current = store.saved(next.slug);
    unsaved.current = null;
    latest.current = next;
    setDraft(next);
    setRevision((n) => n + 1);
    setConflict(null);
  };
  const flush = useRef(() => {});
  flush.current = () => {
    if (unsaved.current && follow()) save(unsaved.current);
  };
  const isTouched = useRef(false);
  const change = (fields: Partial<Draft>) => {
    isTouched.current = true;
    latest.current = { ...latest.current, ...fields };
    unsaved.current = latest.current;
    setDraft(latest.current);
  };
  // Every render: the page renders again when a draft changes in the wiki.
  useEffect(() => void follow());
  useEffect(() => {
    const wait = Math.max(SAVE_DELAY_MS, savedAt.current + saveGap(draft) - Date.now());
    const timer = window.setTimeout(() => flush.current(), wait);
    return () => window.clearTimeout(timer);
  }, [draft]);
  /** The unsaved draft that is already kept as a second one, so that leaving twice keeps it once. */
  const copied = useRef<Draft | null>(null);
  /** Saves what is unsaved. Returns the second draft when a conflict made one. */
  const leave = () => {
    flush.current();
    const mine = unsaved.current;
    if (!mine || mine === copied.current) return null;
    copied.current = mine;
    const name = `${nameOf(mine)} (your version)`;
    const copy = { ...mine, slug: store.create(name).slug, name };
    store.save(copy);
    return copy;
  };
  useEffect(() => {
    // The app writes the saved drafts and then opens another wiki or closes. Nothing may be written after that.
    const onSaveNow = () => {
      leave();
      if (!unsaved.current) isTouched.current = false;
    };
    const onHide = () => {
      const copy = leave();
      const last = copy ?? (isTouched.current && !unsaved.current ? latest.current : null);
      if (last) store.write(last).catch(() => {});
    };
    window.addEventListener(SAVE_NOW_EVENT, onSaveNow);
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener(SAVE_NOW_EVENT, onSaveNow);
      window.removeEventListener("pagehide", onHide);
      leave();
    };
  }, []);
  return {
    draft,
    change,
    latest,
    revision,
    conflict,
    flush: () => flush.current(),
    /** Saves the draft of this editor over the other one. */
    keep: () => {
      save(latest.current);
      setConflict(null);
    },
    /** Puts another version in the editor. */
    replace,
    /** Drops the unsaved work, because the user chose to. */
    discard: () => {
      unsaved.current = null;
    },
  };
};

const Notice = ({
  role = "alert",
  children,
  actions,
}: {
  role?: "alert" | "status";
  children: ReactNode;
  actions: [string, () => void][];
}) => (
  <div role={role} className="flex flex-wrap items-center gap-2 border-b border-border bg-muted px-3 py-2 text-sm">
    <span className="min-w-60 flex-1">{children}</span>
    {actions.map(([label, onClick]) => (
      <Button key={label} onClick={onClick}>
        {label}
      </Button>
    ))}
  </div>
);

/** Why the draft must not run in the wiki yet, in words, or null. */
const blockedReason = ({ failure, state }: ReturnType<typeof useLivePreview>, hasKit: boolean) => {
  if (!hasKit) return "The UI kit is off, and plugins need it. Turn on “UI kit” in Settings.";
  if (failure === "loop") return "It has a loop that does not end.";
  if (failure === "load") return "It did not start. The console says why.";
  if (failure === "crash") return "It stops with an error. The console says why.";
  if (state === "stuck" || state === "paused") return "It has to run in the preview first.";
  return null;
};

/**
 * Whether files are being dragged anywhere over this page: a drag can reach the preview without
 * touching the rest of the workshop, and a frame under it takes the drop.
 */
const useFileDrag = () => {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    let timer: number | undefined;
    const onDragOver = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      window.clearTimeout(timer);
      // While the user drags, `dragover` keeps firing, at least every 350 ms.
      timer = window.setTimeout(() => setDragging(false), 500);
      setDragging(true);
    };
    document.addEventListener("dragover", onDragOver, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("dragover", onDragOver, true);
    };
  }, []);
  return dragging;
};

const Workspace = ({
  initial,
  isTurnedOn,
  store,
  onClose,
}: {
  initial: Draft;
  /** Whether the wiki just reloaded because the user turned this plugin on. */
  isTurnedOn: boolean;
  store: WorkshopStore;
  onClose: () => void;
}): ReactElement => {
  const { draft, change, latest, revision, conflict, flush, keep, replace, discard } = useAutosave(initial, store);
  /** The pack that an update from here replaces. The wiki reads the new one a moment later. */
  const replaced = useRef<string | null>(null);
  const found = store.other(draft);
  const other = found?.mark === replaced.current ? null : found;
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("code");
  const [dropping, setDropping] = useState(false);
  const fileDrag = useFileDrag();
  const [fileErrors, setFileErrors] = useState<string[]>([]);
  const preview = useLivePreview(draft);
  const { problem, state } = preview;
  // The user allowed the network for the code they had here, not for what another window or a sync put in its place.
  useEffect(() => preview.allowNetwork(false), [revision]);
  const foreign = store.foreign(draft);
  const reason =
    foreign === null
      ? blockedReason(preview, store.hasKit())
      : `“${foreign}” is another plugin with the tag <$${widgetName(draft.slug)}/>. It stays as it is.`;
  // A plugin that is on was approved with what it holds, and one made elsewhere stays as it is.
  const extras = foreign !== null || ["on", "kit"].includes(store.status(draft)) ? [] : store.extras(draft);
  const [, setChoice] = useState(0);
  const choose = (choice: (draft: Draft) => void) => {
    choice(draft);
    setChoice((n) => n + 1);
  };
  const [isWelcome, setWelcome] = useState(isTurnedOn);

  const add = async (files: File[]) => {
    if (files.length === 0) return;
    setTab("files");
    const { assets, errors } = await addFiles(latest.current.assets, files);
    // Merged again: another drop may have finished while these were read.
    const added = assets.filter((asset) => !latest.current.assets.includes(asset));
    const names = new Set(added.map(({ name }) => name));
    if (added.length > 0) {
      change({ assets: [...latest.current.assets.filter(({ name }) => !names.has(name)), ...added] });
    }
    setFileErrors(errors);
  };

  const addLatest = useRef(add);
  addLatest.current = add;
  useEffect(() => {
    // In the desktop app the system takes a drop before this page sees it, so the shell sends the files.
    return onShellMessage((message) => {
      if (message.type !== "tiddly:workshop-files") return;
      const files = message.files as { name: string; base64: string }[];
      void addLatest.current(
        files.map(({ name, base64 }) => new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], name)),
      );
    });
  }, []);

  return (
    <section
      aria-label="Plugin workshop"
      className="tiddly-workshop relative flex flex-col md:h-[calc(100dvh-11rem)] md:min-h-[480px] overflow-hidden rounded-lg border border-border bg-background text-foreground"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.stopPropagation();
        setDropping(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
      }}
      onDropCapture={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.stopPropagation();
        setDropping(false);
        void add(Array.from(event.dataTransfer.files));
      }}
    >
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-3 py-2 [&_button]:whitespace-nowrap max-md:[&_button:not([role=switch])]:min-h-[44px] max-md:[&_button:not([role=switch])]:px-2">
        <Button
          variant="ghost"
          onClick={() => {
            flush();
            onClose();
          }}
        >
          All plugins
        </Button>
        <h2 className="m-0 min-w-0 flex-1 truncate max-md:order-first max-md:basis-full max-md:px-2 text-sm font-semibold">
          {nameOf(draft)}
        </h2>
        <Button variant="ghost" disabled={state !== "ready" || problem !== null} onClick={preview.reset}>
          Reset notes
        </Button>
        <Button variant="ghost" onClick={preview.restart}>
          Restart preview
        </Button>
        <label className="flex cursor-pointer items-center gap-2 px-2 text-sm max-md:min-h-[44px]">
          <Switch checked={preview.hasNetwork} onCheckedChange={preview.allowNetwork} />
          Allow network
        </label>
        <TurnOn
          draft={draft}
          status={store.status}
          ready={!problem && !conflict && !other && extras.length === 0 && !reason && preview.isShown}
          reason={reason}
          turnOn={async (current) => {
            flush();
            replaced.current = store.mark(current);
            const pack = store.pack(current);
            // First here: the approval reloads the wiki, and the app may send the saved draft back.
            change({ installed: packMark(pack), previous: store.keptMark(current) });
            flush();
            try {
              await store.turnOn(latest.current, pack);
            } catch (error) {
              change({ installed: current.installed, previous: current.previous });
              flush();
              throw error;
            }
          }}
        />
      </header>
      {isWelcome && (
        <Notice role="status" actions={[["Got it", () => setWelcome(false)]]}>
          {nameOf(draft)} is on. {draft.sidebar && "Open it from the sidebar. "}To show it inside a note, write{" "}
          <code>{`<$${widgetName(draft.slug)}/>`}</code>
        </Notice>
      )}
      {conflict === "changed" && (
        <Notice
          actions={[
            ["Use that version", () => replace(parseDraft(draft.slug, store.saved(draft.slug)) ?? draft)],
            ["Keep my version", keep],
          ]}
        >
          This plugin was changed in another window. Your last edits are not saved yet.
        </Notice>
      )}
      {conflict === "deleted" && (
        <Notice
          actions={[
            [
              "Close",
              () => {
                discard();
                onClose();
              },
            ],
            ["Keep my version", keep],
          ]}
        >
          This plugin was deleted in another window.
        </Notice>
      )}
      {!conflict && other && (
        <Notice
          actions={[
            [
              "Use the installed version",
              () => {
                const next = { ...draft, ...other.plugin, installed: other.mark };
                store.save(next);
                replace(next);
              },
            ],
            ["Keep this draft", () => change({ installed: other.mark })],
          ]}
        >
          Another version of this plugin was installed after this draft. Which one do you want to edit?
        </Notice>
      )}
      {!conflict && extras.length > 0 && (
        <Notice
          actions={[
            ["Remove it", () => choose(store.removeExtras)],
            ["Keep it", () => choose(store.keepExtras)],
          ]}
        >
          This plugin also contains code that the editor does not show:{" "}
          <code className="break-all">
            {extras.map((title) => title.replace(`${packTitleOf(draft.slug)}/`, "")).join(", ")}
          </code>
          .
        </Notice>
      )}
      {/* Below md the panes keep their height and the page scrolls, so the preview does not shrink to a strip. */}
      <div className="grid min-h-0 flex-1 md:grid-cols-2 md:grid-rows-1">
        <div className="flex h-80 min-h-0 min-w-0 flex-col border-b border-border md:h-auto md:border-r md:border-b-0">
          <Tabs className="border-b border-border px-2 max-md:[&_button]:min-h-[44px]">
            {TABS.map(([id, label]) => (
              <TabsTrigger key={id} active={tab === id} aria-pressed={tab === id} onClick={() => setTab(id)}>
                {label}
                {id === "files" && draft.assets.length > 0 && ` (${draft.assets.length})`}
              </TabsTrigger>
            ))}
          </Tabs>
          <div className={tab === "code" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
            <CodeEditor
              key={revision}
              initial={draft.source}
              line={problem?.line ?? null}
              onChange={(source) => change({ source })}
            />
            {problem && (
              <p role="alert" className="m-0 border-t border-border px-3 py-2 text-sm text-destructive">
                {problem.line ? `Line ${problem.line}: ` : ""}
                {problem.message}
              </p>
            )}
          </div>
          {tab !== "code" && (
            <div className="min-h-0 flex-1 overflow-y-auto max-md:[&_:is(button:not([role=switch]),input,[data-orientation=horizontal]>label)]:min-h-[44px]">
              {tab === "files" && (
                <>
                  {fileErrors.map((error) => (
                    <p key={error} role="alert" className="m-0 px-3 pt-3 text-sm text-destructive">
                      {error}
                    </p>
                  ))}
                  <FilesPanel assets={draft.assets} onChange={change} onAdd={(files) => void add(files)} />
                </>
              )}
              {tab === "notes" && <NotesPanel notes={draft.notes} onChange={change} />}
              {tab === "settings" && <SettingsPanel draft={draft} onChange={change} />}
            </div>
          )}
        </div>
        <div className="flex min-h-0 min-w-0 flex-col max-md:[&_button]:min-h-[44px]">
          <div className="relative h-80 md:h-auto md:min-h-0 md:flex-1">
            <iframe
              key={preview.session}
              ref={preview.frame}
              src={state === "paused" ? undefined : preview.frameUrl}
              onLoad={state === "paused" ? undefined : preview.onLoad}
              // Never add allow-same-origin. allow-forms runs onSubmit; the wiki's policy lets no form send.
              sandbox="allow-scripts allow-forms"
              aria-label="Plugin preview"
              className={fileDrag ? "pointer-events-none block size-full border-0" : "block size-full border-0"}
            />
            {state !== "ready" && (
              <div className="absolute inset-0 grid place-items-center bg-background p-4 text-center text-sm text-muted-foreground">
                {state === "starting" ? (
                  <p role="status">Starting the preview…</p>
                ) : state === "paused" ? (
                  <div role="alert">
                    <p className="mt-0 mb-3">
                      The preview did not finish last time, so it is paused. Fix the code, then run it.
                    </p>
                    <Button onClick={preview.restart}>Run preview</Button>
                  </div>
                ) : (
                  <div role="alert">
                    <p className="mt-0 mb-3">The preview stopped. Your code is saved.</p>
                    <Button onClick={preview.restart}>Restart preview</Button>
                  </div>
                )}
              </div>
            )}
            {problem && state === "ready" && (
              <p className="absolute inset-x-0 bottom-0 m-0 bg-muted px-3 py-1.5 text-xs text-muted-foreground">
                Showing the last version that worked.
              </p>
            )}
          </div>
          <Console logs={preview.logs} onClear={preview.clearLogs} />
        </div>
      </div>
      {dropping && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center border-2 border-dashed border-primary bg-background/80 text-sm font-medium">
          Drop to add to the plugin
        </div>
      )}
    </section>
  );
};

export const WorkshopPage = ({ store }: { store: WorkshopStore }): ReactElement => {
  const [open, setOpen] = useState<Draft | null>(null);
  const [name, setName] = useState("");
  const [tag, setTag] = useState("");
  const [deleting, setDeleting] = useState<Draft | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const loading = store.loading();
  const [turnedOn, setTurnedOn] = useState<string | null>(null);
  useEffect(() => {
    const draft = loading ? null : store.takeTurnedOn();
    if (!draft) return;
    setTurnedOn(draft.slug);
    setOpen(draft);
  }, [loading]);
  useEffect(() => {
    const asked = loading ? null : store.takeAsked();
    if (asked) setOpen(asked);
  });
  const [, repaint] = useState(0);
  useEffect(() => {
    if (!loading) return;
    const timer = window.setInterval(() => repaint((n) => n + 1), 100);
    return () => window.clearInterval(timer);
  }, [loading]);

  if (loading) return <p role="status">Loading your plugins…</p>;
  if (open) {
    const close = () => {
      setTurnedOn(null);
      setOpen(null);
    };
    return (
      <Workspace key={open.slug} initial={open} isTurnedOn={turnedOn === open.slug} store={store} onClose={close} />
    );
  }

  const create = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    try {
      setOpen(store.create(name, needsTag ? tag : ""));
      setFailure(null);
    } catch (error) {
      setFailure((error as Error).message);
      return;
    }
    setName("");
    setTag("");
  };
  // Tags in notes take only Latin letters, so another name gives no tag to recognise.
  const needsTag = name.trim() !== "" && slugify(name) === slugify("");

  const drafts = store.drafts();
  const damaged = store.damaged();
  const foreign = deleting && store.foreign(deleting);
  return (
    <section aria-label="Plugin workshop" className="mx-auto flex w-full max-w-[800px] flex-col gap-6 text-foreground">
      <p className="m-0 text-sm text-muted-foreground">
        Write a plugin in JSX and see it run as you type. The preview cannot touch your notes.{" "}
        <a
          className="underline"
          href="https://tiddly.app/docs/reference/plugins/tiddly-workshop/"
          onClick={(event) => {
            // The wiki's frame cannot open a window.
            event.preventDefault();
            window.parent.postMessage({ type: "tiddly:open-workshop-guide" }, "*");
          }}
        >
          Read the guide
        </a>
      </p>
      <form onSubmit={create} className="flex items-end gap-2 max-md:[&_:is(button,input)]:min-h-[44px]">
        <Field className="flex-1">
          <FieldLabel htmlFor="workshop-new">New plugin</FieldLabel>
          <Input
            id="workshop-new"
            placeholder="Reading list"
            maxLength={NAME_LIMIT}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        {needsTag && (
          <Field className="flex-1">
            <FieldLabel htmlFor="workshop-tag">Name in Latin letters, for its tag</FieldLabel>
            <Input
              id="workshop-tag"
              placeholder="reading-list"
              maxLength={NAME_LIMIT}
              value={tag}
              onChange={(event) => setTag(event.target.value)}
            />
          </Field>
        )}
        <Button type="submit" disabled={!name.trim()}>
          Create plugin
        </Button>
      </form>
      {failure && (
        <p role="alert" className="m-0 text-sm text-destructive">
          {failure}
        </p>
      )}
      {drafts.length + damaged.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0 max-md:[&_button]:min-h-[44px]">
          {drafts.map((draft) => (
            <li key={draft.slug} className="flex items-center gap-2 rounded-md border border-border p-2">
              <div className="min-w-0 flex-1 px-1">
                <div className="truncate text-sm font-medium">{nameOf(draft)}</div>
                <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                  <Badge className="shrink-0">{statusLabel(store.status(draft))}</Badge>
                  <span className="truncate">{draft.description}</span>
                </div>
              </div>
              <Button aria-label={`Edit ${nameOf(draft)}`} onClick={() => setOpen(draft)}>
                Edit
              </Button>
              <Button variant="ghost" aria-label={`Delete ${nameOf(draft)}`} onClick={() => setDeleting(draft)}>
                Delete
              </Button>
            </li>
          ))}
          {damaged.map(({ slug, text }) => (
            <li key={`damaged ${slug}`} className="flex items-center gap-2 rounded-md border border-border p-2">
              <div className="min-w-0 flex-1 px-1">
                <div className="truncate text-sm font-medium">{slug}</div>
                <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                  <Badge className="shrink-0">Cannot be read</Badge>
                  <span>Its file is damaged. Copy the text to keep your code, then delete the draft.</span>
                </div>
              </div>
              <Button aria-label={`Copy the text of ${slug}`} onClick={() => store.copyText(text)}>
                Copy text
              </Button>
              <Button
                variant="ghost"
                aria-label={`Delete the draft of ${slug}`}
                onClick={async () => {
                  const isSure = await confirmInWiki({
                    title: `Delete the draft of “${slug}”?`,
                    text: "This deletes the text that is left of it. You cannot undo it.",
                    action: "Delete draft",
                  });
                  if (isSure) store.removeDamaged(slug);
                }}
              >
                Delete
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={deleting !== null} onOpenChange={(isOpen) => !isOpen && setDeleting(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete {deleting && nameOf(deleting)}?</DialogTitle>
            <DialogDescription>
              {foreign ? (
                `“${foreign}” is another plugin with the same tag, and it stays. This deletes only the draft. `
              ) : (
                <>
                  {deleting &&
                    store.isOn(deleting) &&
                    "It is on. Notes that use it will show “Undefined widget”, and the wiki restarts. "}
                  This deletes its code, files and sample notes.{" "}
                </>
              )}
              You cannot undo it.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="max-md:[&_button]:min-h-[44px]">
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button
              className="border-destructive text-destructive"
              onClick={() => {
                setFailure(null);
                if (deleting) store.remove(deleting).catch((reason: Error) => setFailure(reason.message));
                setDeleting(null);
              }}
            >
              {foreign ? "Delete draft" : "Delete plugin"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
};
