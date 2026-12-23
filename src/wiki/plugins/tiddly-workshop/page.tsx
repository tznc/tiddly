import { type FormEvent, type ReactElement, useEffect, useRef, useState } from "react";
import { Badge } from "../components/ui/badge";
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
  packFields,
  packTitleOf,
} from "./drafts";
import { CodeEditor } from "./editor";
import { buildWorkshopPack } from "./pack";
import { addFiles, Console, FilesPanel, NotesPanel, SettingsPanel } from "./panels";
import { useLivePreview } from "./preview";
import { statusLabel, TurnOn } from "./turn-on";

export interface WorkshopStore {
  drafts: () => Draft[];
  create: (name: string) => Draft;
  save: (draft: Draft) => void;
  remove: (draft: Draft) => void;
  status: (draft: Draft) => DraftStatus;
  /** Whether the wiki runs this plugin now, also in an older version. */
  isOn: (draft: Draft) => boolean;
  canTurnOn: boolean;
  /** Saves the draft as a plugin and asks the app to review it. */
  turnOn: (draft: Draft) => Promise<void>;
}

export type WorkshopWiki = DraftWiki & {
  addTiddler(fields: Record<string, string>): void;
  deleteTiddler(title: string): void;
};

/** What the app shell gives the wiki: the bridge, and the plugins this wiki booted with. */
interface Shell {
  __TW_TAURI_BRIDGE__?: {
    tw_put_tiddler: (title: string, fields: Record<string, string>) => Promise<unknown>;
    can_turn_on_plugins?: () => boolean;
  };
  __TIDDLY_BOOT_PLUGINS__?: { title?: string; text?: string }[];
}

/** Drafts kept as tiddlers in the user's wiki. `sync` reads back what the app saved. */
export const wikiStore = (wiki: WorkshopWiki, shell: Shell, sync: () => void): WorkshopStore => {
  const save = (draft: Draft) => wiki.addTiddler(draftFields(draft));
  const running = ({ slug }: Draft) =>
    shell.__TIDDLY_BOOT_PLUGINS__?.find(({ title }) => title === packTitleOf(slug))?.text;
  return {
    drafts: () => listDrafts(wiki),
    create: (name) => {
      const draft = newDraft(wiki, name);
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
    canTurnOn: shell.__TW_TAURI_BRIDGE__?.can_turn_on_plugins?.() !== false,
    turnOn: async (draft) => {
      const title = packTitleOf(draft.slug);
      const bridge = shell.__TW_TAURI_BRIDGE__;
      if (!bridge) throw new Error("Open this wiki in the Tiddly app to turn plugins on.");
      await bridge.tw_put_tiddler(title, buildWorkshopPack(draft, packFields(wiki, draft.slug)));
      sync();
      window.parent.postMessage({ type: "tiddly:review-plugin", title }, "*");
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

/** Keeps the draft in state and saves it once typing pauses, and when the workspace closes. */
const useAutosave = (initial: Draft, save: (draft: Draft) => void) => {
  const [draft, setDraft] = useState(initial);
  const unsaved = useRef<Draft | null>(null);
  const flush = useRef(() => {});
  flush.current = () => {
    if (unsaved.current) save(unsaved.current);
    unsaved.current = null;
  };
  const latest = useRef(draft);
  const change = (fields: Partial<Draft>) => {
    latest.current = { ...latest.current, ...fields };
    unsaved.current = latest.current;
    setDraft(latest.current);
  };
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
  return { draft, change, latest, flush: () => flush.current() };
};

const Workspace = ({
  initial,
  store,
  onClose,
}: {
  initial: Draft;
  store: WorkshopStore;
  onClose: () => void;
}): ReactElement => {
  const { draft, change, latest, flush } = useAutosave(initial, store.save);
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
    const onFiles = (event: MessageEvent) => {
      if (event.source !== window.parent || event.data?.type !== "tiddly:workshop-files") return;
      const files = event.data.files as { name: string; base64: string }[];
      void addLatest.current(
        files.map(({ name, base64 }) => new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], name)),
      );
    };
    window.addEventListener("message", onFiles);
    return () => window.removeEventListener("message", onFiles);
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
          {draft.name || "Untitled plugin"}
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
          canTurnOn={store.canTurnOn}
          working={problem === null}
          turnOn={(current) => {
            flush();
            return store.turnOn(current);
          }}
        />
      </header>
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
            <CodeEditor initial={draft.source} line={problem?.line ?? null} onChange={(source) => change({ source })} />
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
  const [deleting, setDeleting] = useState<Draft | null>(null);

  if (open) return <Workspace key={open.slug} initial={open} store={store} onClose={() => setOpen(null)} />;

  const create = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    setOpen(store.create(name));
    setName("");
  };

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
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <Button type="submit" disabled={!name.trim()}>
          Create plugin
        </Button>
      </form>
      {drafts.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0 max-md:[&_button]:min-h-[44px]">
          {drafts.map((draft) => (
            <li key={draft.slug} className="flex items-center gap-2 rounded-md border border-border p-2">
              <div className="min-w-0 flex-1 px-1">
                <div className="truncate text-sm font-medium">{draft.name}</div>
                <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                  <Badge className="shrink-0">{statusLabel(store.status(draft), store.canTurnOn)}</Badge>
                  <span className="truncate">{draft.description}</span>
                </div>
              </div>
              <Button aria-label={`Edit ${draft.name}`} onClick={() => setOpen(draft)}>
                Edit
              </Button>
              <Button variant="ghost" aria-label={`Delete ${draft.name}`} onClick={() => setDeleting(draft)}>
                Delete
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={deleting !== null} onOpenChange={(isOpen) => !isOpen && setDeleting(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete {deleting?.name}?</DialogTitle>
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
