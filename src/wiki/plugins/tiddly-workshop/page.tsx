import { type FormEvent, type ReactElement, type ReactNode, useEffect, useRef, useState } from "react";
import { Badge } from "../components/ui/badge";
import { onShellMessage } from "../lib/messages";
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
import { Tabs, TabsTrigger } from "../components/ui/tabs";
import {
  type Draft,
  DRAFT_PREFIX,
  draftFields,
  type DraftStatus,
  draftStatus,
  type DraftWiki,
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
import { buildWorkshopPack, slugify, type WorkshopDraft } from "./pack";
import { addFiles, Console, FilesPanel, NAME_LIMIT, nameOf, NotesPanel, SettingsPanel } from "./panels";
import { useLivePreview } from "./preview";
import { statusLabel, TurnOn } from "./turn-on";

export interface WorkshopStore {
  /** Whether the wiki still loads. Until then a draft can be missing here. */
  loading: () => boolean;
  drafts: () => Draft[];
  create: (name: string, tag?: string) => Draft;
  /** The saved text of a draft, to notice when another window or a sync changed it. */
  saved: (slug: string) => string | undefined;
  /** The mark of the installed plugin. */
  mark: (draft: Draft) => string | null;
  /** The installed plugin and its mark, when it did not come from this draft. */
  other: (draft: Draft) => { plugin: WorkshopDraft; mark: string } | null;
  save: (draft: Draft) => void;
  remove: (draft: Draft) => void;
  status: (draft: Draft) => DraftStatus;
  /** Whether the wiki runs this plugin now, also in an older version. */
  isOn: (draft: Draft) => boolean;
  /** Saves the draft as a plugin and asks the app to review it. Returns the mark of the pack. */
  turnOn: (draft: Draft) => Promise<string>;
}

export type WorkshopWiki = DraftWiki & {
  addTiddler(fields: Record<string, string>): void;
  deleteTiddler(title: string): void;
};

/** What the app shell gives the wiki: the bridge, and the plugins this wiki booted with. */
interface Shell {
  __TW_TAURI_BRIDGE__?: {
    tw_put_tiddler: (title: string, fields: Record<string, string>) => Promise<unknown>;
  };
  __TIDDLY_BOOT_PLUGINS__?: { title?: string; text?: string }[];
}

/** Drafts kept as tiddlers in the user's wiki. `sync` reads back what the app saved. */
export const wikiStore = (
  wiki: WorkshopWiki,
  shell: Shell,
  sync: () => void,
  loading: () => boolean = () => false,
): WorkshopStore => {
  const save = (draft: Draft) => wiki.addTiddler(draftFields(draft));
  const running = ({ slug }: Draft) =>
    shell.__TIDDLY_BOOT_PLUGINS__?.find(({ title }) => title === packTitleOf(slug))?.text;
  return {
    loading,
    drafts: () => listDrafts(wiki),
    saved: (slug) => savedDraft(wiki, slug),
    mark: ({ slug }) => {
      const pack = packFields(wiki, slug);
      return pack ? packMark(pack) : null;
    },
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
    remove: ({ slug }) => {
      wiki.deleteTiddler(DRAFT_PREFIX + slug);
      wiki.deleteTiddler(packTitleOf(slug));
    },
    status: (draft) => {
      const disabled = wiki.getTiddler(`$:/config/Plugins/Disabled/${packTitleOf(draft.slug)}`)?.fields.text === "yes";
      return draftStatus(draft, packFields(wiki, draft.slug), running(draft), disabled);
    },
    isOn: (draft) => running(draft) !== undefined,
    turnOn: async (draft) => {
      const title = packTitleOf(draft.slug);
      const bridge = shell.__TW_TAURI_BRIDGE__;
      if (!bridge) throw new Error("Open this wiki in the Tiddly app to turn plugins on.");
      const pack = buildWorkshopPack(draft, packFields(wiki, draft.slug));
      await bridge.tw_put_tiddler(title, pack);
      sync();
      window.parent.postMessage({ type: "tiddly:review-plugin", title }, "*");
      return packMark(pack);
    },
  };
};

/** Quiet time after the last change before a draft is saved. */
export const SAVE_DELAY_MS = 500;

const TABS = [
  ["code", "Code"],
  ["files", "Files"],
  ["notes", "Sample notes"],
  ["settings", "Settings"],
] as const;

/**
 * Keeps the draft in state and saves it once typing pauses, and when the workspace closes. Another
 * window can save or delete the same draft, so nothing is saved over a change this editor has not seen.
 */
const useAutosave = (initial: Draft, store: WorkshopStore) => {
  const [draft, setDraft] = useState(initial);
  /** Changes when the text of the draft did not come from this editor. */
  const [revision, setRevision] = useState(0);
  const [conflict, setConflict] = useState<"changed" | "deleted" | null>(null);
  const unsaved = useRef<Draft | null>(null);
  const seen = useRef(store.saved(initial.slug));
  const latest = useRef(draft);
  const save = (next: Draft) => {
    store.save(next);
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
  const change = (fields: Partial<Draft>) => {
    latest.current = { ...latest.current, ...fields };
    unsaved.current = latest.current;
    setDraft(latest.current);
  };
  // Every render: the page renders again when a draft changes in the wiki.
  useEffect(() => void follow());
  useEffect(() => {
    const timer = window.setTimeout(() => flush.current(), SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [draft]);
  useEffect(() => {
    const onHide = () => flush.current();
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      flush.current();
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
  };
};

const Notice = ({ children, actions }: { children: ReactNode; actions: [string, () => void][] }) => (
  <div role="alert" className="flex flex-wrap items-center gap-2 border-b border-border bg-muted px-3 py-2 text-sm">
    <span className="min-w-60 flex-1">{children}</span>
    {actions.map(([label, onClick]) => (
      <Button key={label} onClick={onClick}>
        {label}
      </Button>
    ))}
  </div>
);

const Workspace = ({
  initial,
  store,
  onClose,
}: {
  initial: Draft;
  store: WorkshopStore;
  onClose: () => void;
}): ReactElement => {
  const { draft, change, latest, revision, conflict, flush, keep, replace } = useAutosave(initial, store);
  /** The pack that an update from here replaces. The wiki reads the new one a moment later. */
  const replaced = useRef<string | null>(null);
  const found = store.other(draft);
  const other = found?.mark === replaced.current ? null : found;
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("code");
  const [dropping, setDropping] = useState(false);
  const [fileErrors, setFileErrors] = useState<string[]>([]);
  const preview = useLivePreview(draft);
  const { problem, state } = preview;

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
      className="tiddly-workshop relative flex h-[calc(100dvh-11rem)] min-h-[480px] flex-col overflow-hidden rounded-lg border border-border bg-background text-foreground"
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
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-3 py-2 [&_button]:whitespace-nowrap max-md:[&_button]:min-h-[44px] max-md:[&_button]:px-2">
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
        <TurnOn
          draft={draft}
          status={store.status}
          working={problem === null && !conflict && !other}
          turnOn={async (current) => {
            flush();
            replaced.current = store.mark(current);
            change({ installed: await store.turnOn(current) });
            flush();
          }}
        />
      </header>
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
            ["Close", onClose],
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
      <div className="grid min-h-0 flex-1 grid-rows-2 md:grid-cols-2 md:grid-rows-1">
        <div className="flex min-h-0 min-w-0 flex-col border-b border-border md:border-r md:border-b-0">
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
          <div className="relative min-h-0 flex-1">
            <iframe
              key={preview.session}
              ref={preview.frame}
              src={state === "paused" ? undefined : preview.frameUrl}
              onLoad={state === "paused" ? undefined : preview.onLoad}
              sandbox="allow-scripts"
              aria-label="Plugin preview"
              className="block size-full border-0"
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
  const loading = store.loading();
  const [, repaint] = useState(0);
  useEffect(() => {
    if (!loading) return;
    const timer = window.setInterval(() => repaint((n) => n + 1), 100);
    return () => window.clearInterval(timer);
  }, [loading]);

  if (loading) return <p role="status">Loading your plugins…</p>;
  if (open) return <Workspace key={open.slug} initial={open} store={store} onClose={() => setOpen(null)} />;

  const create = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    setOpen(store.create(name, needsTag ? tag : ""));
    setName("");
    setTag("");
  };
  // Tags in notes take only Latin letters, so another name gives no tag to recognise.
  const needsTag = name.trim() !== "" && slugify(name) === slugify("");

  const drafts = store.drafts();
  return (
    <section aria-label="Plugin workshop" className="mx-auto flex w-full max-w-[800px] flex-col gap-6 text-foreground">
      <p className="m-0 text-sm text-muted-foreground">
        Write a plugin in JSX and see it run as you type. The preview cannot touch your notes.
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
      {drafts.length > 0 && (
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
        </ul>
      )}
      <Dialog open={deleting !== null} onOpenChange={(isOpen) => !isOpen && setDeleting(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete {deleting && nameOf(deleting)}?</DialogTitle>
            <DialogDescription>
              {deleting && store.isOn(deleting) && "It is on. Notes that use it will stop showing it. "}
              This deletes its code, files and sample notes. You cannot undo it.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="max-md:[&_button]:min-h-[44px]">
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button
              className="border-destructive text-destructive"
              onClick={() => {
                if (deleting) store.remove(deleting);
                setDeleting(null);
              }}
            >
              Delete plugin
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
};
