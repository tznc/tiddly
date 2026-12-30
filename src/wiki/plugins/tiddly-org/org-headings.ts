/**
 * Headings of `.org` notes as agenda items. Rust owns the files: `org_items` lists the headings and
 * `org_item_update` patches one. The files are read again only when an `.org` note changes.
 */
import { useCallback, useState, useSyncExternalStore } from "react";

import type { OrgItem } from "../../../lib/types";
import { showNotice } from "../lib/notice";
import { cycleTodo, DEADLINE_FIELD, parseTodoSequence, SCHEDULED_FIELD, type TodoSequence } from "./org-core";
import { doneText } from "./task-notice";
import { toFloating } from "./todo-actions";

declare const $tw: {
  wiki: {
    filterTiddlers(filter: string): string[];
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string): string | undefined;
    findDraft(title: string): string | undefined;
    addEventListener(type: "change", fn: (changes: Record<string, unknown>) => void): void;
  };
  syncer?: { isDirty(): boolean; syncFromServer(): void };
};

const ORG_NOTES = "[type[text/x-org]!has[draft.of]]";

/** `org_items` reads what is saved, so wait (10 s at most) for the wiki to save its edits. */
const saved = async () => {
  for (let i = 0; i < 100 && $tw.syncer?.isDirty(); i++) await new Promise((r) => setTimeout(r, 100));
};

/** The file's own `#+TODO:` keywords, else Emacs' `TODO | DONE`, as the Rust parser reads them. */
export const fileTodoSequence = (text: string): TodoSequence => {
  const lines = [...text.matchAll(/^#\+(?:TODO|SEQ_TODO|TYP_TODO):(.*)$/gim)].map((m) => parseTodoSequence(m[1]));
  if (lines.length === 0) return { active: ["TODO"], done: ["DONE"] };
  return {
    active: lines.flatMap((s) => s.active),
    done: lines.flatMap((s) => s.done),
  };
};

/** Open headings in the shape `buildAgenda` takes; the title is the note that holds them. */
export const headingItems = (headings: OrgItem[]) =>
  headings
    .filter((item) => !item.done)
    .map((item) => ({
      title: item.file,
      heading: item,
      fields: {
        todo: item.todo ?? "",
        priority: item.priority ?? "",
        [SCHEDULED_FIELD]: item.scheduled ?? "",
        [DEADLINE_FIELD]: item.deadline ?? "",
      },
    }));

/** One list for the Agenda and the Today tile. Home rebuilds its tiles on any change, so it outlives them. */
const createStore = () => {
  let state = { headings: [] as OrgItem[], loadError: "", loaded: false };
  let notes = new Set<string>();
  let stale = true;
  let latest = 0;
  const views = new Set<() => void>();
  /** Headings being changed, shared by all views, so two quick clicks do not complete a repeater twice. */
  const busy = new Set<string>();
  let loading = Promise.resolve();

  const publish = (next: Omit<typeof state, "loaded">) => {
    state = { ...next, loaded: true };
    for (const view of views) view();
  };

  /** Resolves when the newest list is published, also if a later load overtakes this one. */
  const load = () => (loading = read());

  const read = async (): Promise<void> => {
    const run = ++latest;
    stale = false;
    notes = new Set($tw.wiki.filterTiddlers(ORG_NOTES));
    // Without an `.org` note there is nothing to ask for (and the web app has no `org_items`).
    if (notes.size === 0) return publish({ headings: [], loadError: "" });
    try {
      await saved();
      const bridge = window.__TW_TAURI_BRIDGE__;
      if (!bridge?.org_items) throw new Error("the app bridge is missing");
      const headings = await bridge.org_items();
      if (run !== latest) return loading;
      publish({ headings, loadError: "" });
    } catch (e) {
      stale = true;
      // The web core has no `org_items` yet; say so without the command's name.
      const loadError = String(e).includes("not available on the web")
        ? "Tasks inside .org notes show in the desktop app only."
        : `Tasks in .org notes could not be read: ${String(e)}`;
      if (run !== latest) return loading;
      publish({ ...state, loadError });
    }
  };

  $tw.wiki.addEventListener("change", (changes) => {
    const isOrg = (title: string) => {
      const fields = $tw.wiki.getTiddler(title)?.fields;
      return fields?.type === "text/x-org" && !fields["draft.of"];
    };
    if (!Object.keys(changes).some((title) => notes.has(title) || isOrg(title))) return;
    stale = true;
    if (views.size > 0) void load();
  });

  const subscribe = (view: () => void) => {
    views.add(view);
    if (stale) void load();
    return () => void views.delete(view);
  };

  return { get: () => state, load, subscribe, busy };
};

const stores = new WeakMap<object, ReturnType<typeof createStore>>();
const storeFor = (wiki: object) => {
  const store = stores.get(wiki) ?? createStore();
  stores.set(wiki, store);
  return store;
};

const sayFailed = (e: unknown) => showNotice({ text: `The task was not changed: ${String(e)}` });

/** Puts the text from before the change back, unless something else has changed the file since. */
const undoHeading = async (file: string, before: string, written: string | undefined): Promise<void> => {
  await saved();
  const bridge = window.__TW_TAURI_BRIDGE__!;
  const note = await bridge.tw_get_tiddler(file);
  if (note.text !== written || $tw.wiki.findDraft(file))
    return showNotice({ text: `“${file}” has changed since, so nothing was undone.` });
  await bridge.tw_put_tiddler(file, { ...note, text: before });
  $tw.syncer?.syncFromServer();
};

export const useOrgHeadings = () => {
  const store = storeFor($tw.wiki);
  const { headings, loadError, loaded } = useSyncExternalStore(store.subscribe, store.get);
  const [writeError, setWriteError] = useState("");

  /** Moves a heading to `target`, or to its file's next state, and writes it to the file. */
  const cycle = useCallback(
    async (item: OrgItem, target?: string) => {
      // Until the list is loaded again, `item` still has the state it had before the first click.
      const key = `${item.file}\n${item.start}`;
      if (store.busy.has(key)) return;
      store.busy.add(key);
      setWriteError("");
      try {
        if ($tw.wiki.getTiddlerText("$:/status/IsReadOnly") === "yes") return;
        // Saving an open draft would put the old state back.
        if ($tw.wiki.findDraft(item.file)) return setWriteError(`Finish editing “${item.file}” first.`);
        try {
          await saved();
          const bridge = window.__TW_TAURI_BRIDGE__!;
          const { text = "" } = await bridge.tw_get_tiddler(item.file);
          const seq = fileTodoSequence(text);
          if (target && ![...seq.active, ...seq.done].includes(target))
            return setWriteError(`“${item.file}” has no ${target} state.`);
          const goal = target ?? cycleTodo(item.todo ?? "", seq);
          const now = await bridge.org_item_update({
            file: item.file,
            start: item.start,
            heading: item.path[item.path.length - 1],
            todo: goal,
            now: toFloating(new Date()),
          });
          $tw.syncer?.syncFromServer();
          if (!item.done && seq.done.includes(goal)) {
            const { text: written } = await bridge.tw_get_tiddler(item.file);
            const moved = (["scheduled", "deadline"] as const).filter((name) => now[name] !== item[name]);
            const undo = () => void undoHeading(item.file, text, written).catch(sayFailed);
            showNotice({ text: doneText(moved.map((name) => now[name])), action: { label: "Undo", run: undo } });
          }
        } catch (e) {
          setWriteError(`The task was not changed: ${String(e)}`);
        }
        await store.load();
      } finally {
        store.busy.delete(key);
      }
    },
    [store],
  );

  return { headings, loaded, error: writeError || loadError, cycle };
};
