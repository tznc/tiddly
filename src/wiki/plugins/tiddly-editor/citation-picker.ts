/**
 * Citation picker for the editor: typing `[@` (or Mod-Shift-C) opens a menu that searches the
 * wiki's library files and Zotero (through Better BibTeX), and inserts a
 * Pandoc citation such as `[@smith2024]`. The menu also offers Zotero's own picker (CAYW) and, when
 * Zotero is not yet a source of this wiki, a way to turn it on.
 */
import { type Editor as TiptapEditor, Extension, type Range } from "@tiptap/core";
import type { Node as PmNode } from "@tiptap/pm/model";
import { PluginKey, type Transaction } from "@tiptap/pm/state";
import Suggestion, { type SuggestionProps } from "@tiptap/suggestion";

import type { TauriBridge } from "../../bridge";
import { OPEN_SETTINGS_EVENT } from "../tiddly-cite/config";
import { openMenuPopup, watchFocus } from "./menu-popup";
import { menuRowClass } from "./menu-row";

export type PickerItem = { id: string; [field: string]: unknown };

type CiteBridge = Partial<
  Pick<TauriBridge, "zotero_search" | "zotero_cayw" | "cite_library" | "cite_sources" | "cite_add_source">
>;

type Entry =
  | { kind: "item"; item: PickerItem }
  | { kind: "zotero-pick" }
  | { kind: "enable-zotero" }
  | { kind: "settings" }
  | { kind: "note"; text: string };

const MAX_ITEMS = 12;
const ZOTERO_SOURCE = "zotero";
const SEARCHING: Entry = { kind: "note", text: "Searching…" };
const WAITING = "Waiting for Zotero…";

/** A failed Zotero call in words for the menu. The app's address for Zotero is of no use to the reader. */
const failureText = (error: unknown): string =>
  String(error).includes("Zotero is not running") ? "Zotero is not open. Start Zotero, then try again." : String(error);

/** What a running action can change in the open menu. */
type Menu = {
  waiting: () => boolean;
  /** Shows a status line; "" removes it. */
  say: (text: string) => void;
  /** Searches again for what is typed. */
  search: () => Promise<void>;
};

/** Asks tiddly-cite to open its settings dialog. */
export const openCitationSettings = (): void => {
  window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_EVENT));
};

export const citationText = (keys: string[]): string => `[${keys.map((key) => `@${key}`).join("; ")}]`;

type CslName = { family?: string; given?: string; literal?: string };

const authors = (item: PickerItem, short: boolean): string => {
  const names = ((item.author as CslName[] | undefined) ?? [])
    .map((name) => name.family ?? name.literal ?? "")
    .filter(Boolean);
  return short && names.length > 2 ? `${names[0]} et al.` : names.join(", ");
};

const year = (item: PickerItem): string => {
  const parts = (item.issued as { "date-parts"?: unknown[][] } | undefined)?.["date-parts"];
  return parts?.[0]?.[0] !== undefined ? String(parts[0][0]) : "";
};

/** `short` is for a menu row; a search needs every author. */
export const itemLabel = (item: PickerItem, short = false): string => {
  const who = [authors(item, short), year(item)].filter(Boolean).join(" ");
  const title = typeof item.title === "string" ? item.title : "";
  return [who, title].filter(Boolean).join(" · ") || item.id;
};

/** Items whose key, authors, year or title contain every word of the query, best matches first. */
export const rankItems = (items: PickerItem[], query: string): PickerItem[] => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return items;
  return items
    .map((item) => {
      const key = item.id.toLowerCase();
      const text = `${key} ${itemLabel(item).toLowerCase()}`;
      if (!words.every((word) => text.includes(word))) return null;
      return {
        item,
        score: key === query.trim().toLowerCase() ? Infinity : words.filter((word) => key.startsWith(word)).length,
      };
    })
    .filter((hit): hit is { item: PickerItem; score: number } => hit !== null)
    .sort((a, b) => b.score - a.score)
    .map((hit) => hit.item);
};

/**
 * The Markdown serializer escapes `[`, `]` and `_` in text, which would turn `[@key]` into
 * `\[@key\]`: no longer a Pandoc citation. This undoes that inside citation groups only.
 * At the start of a line `[@key]: word` is a link reference definition, which shows nothing,
 * so the colon there gets an escape.
 */
export const keepCitations = (markdown: string): string =>
  markdown.replace(
    /\\\[([^\[\]\n]*?-?@[^\[\]\n]*?)\\\](:?)/g,
    (_match, inner: string, colon: string, offset: number) => {
      const before = markdown.slice(markdown.lastIndexOf("\n", offset) + 1, offset);
      const startsBlock = /^(?:[ \t>]|(?:[-+*]|\d+[.)])[ \t])*$/.test(before);
      return `[${inner.replace(/\\_/g, "_")}]${colon && startsBlock ? "\\" : ""}${colon}`;
    },
  );

/**
 * What the text after `[@` searches for: whatever follows the last `@` of its last source. Null
 * between two sources and inside a locator, where there is nothing to search.
 */
export const partQuery = (query: string): string | null => {
  const part = `@${query}`.split(";").pop()!;
  const at = part.lastIndexOf("@");
  return at < 0 || part.includes(",", at) ? null : part.slice(at + 1);
};

/** How far after `pos` the next `]` is, or 0 when a `[` or the end of the block comes first. */
const bracketAhead = (doc: PmNode, pos: number): number =>
  /^[^[\]]*\]/.exec(doc.textBetween(pos, doc.resolve(pos).end(), undefined, "\ufffc"))?.[0].length ?? 0;

/** The brackets in `text` whose partner is not in it. */
const unmatched = (text: string): { open: number; close: number } => {
  let open = 0;
  let close = 0;
  for (const char of text) {
    if (char === "[") open++;
    else if (char === "]" && open) open--;
    else if (char === "]") close++;
  }
  return { open, close };
};

/**
 * `bracketAhead` when that `]` closes the citation whose `[` is at `from`, else 0: brackets around
 * the citation claim the closing ones first.
 */
const groupEnd = (doc: PmNode, from: number, pos: number): number => {
  const $pos = doc.resolve(pos);
  const outer = unmatched(doc.textBetween($pos.start(), from, undefined, "\ufffc")).open;
  const closers = unmatched(doc.textBetween(pos, $pos.end(), undefined, "\ufffc")).close;
  return closers > outer ? bracketAhead(doc, pos) : 0;
};

/** `pos`, or the spot after the citation that `pos` is in. */
const outsideCitation = (doc: PmNode, pos: number): number => {
  const open = /\[[^[\]]*@[^[\]]*$/.exec(doc.textBetween(doc.resolve(pos).start(), pos, undefined, "\ufffc"));
  return open ? pos + groupEnd(doc, pos - open[0].length, pos) : pos;
};

/** `range` as text, with line breaks, so that one typed into a query counts as a change. */
const queryText = (doc: PmNode, range: Range): string => doc.textBetween(range.from, range.to, "\n", "\ufffc");

/**
 * Replaces the typed trigger and query with citation text, as plain text the savers keep as is.
 * In a group that already has a source or its `]`, only the part from the last `@` is replaced.
 * If the typed `[@` is gone, the citation goes to the cursor.
 * `query` is what `range` held when Zotero's picker opened: if that changed, nothing is replaced.
 */
export const insertCitation = (editor: TiptapEditor, range: Range, text: string, query?: string): void => {
  const { doc, selection } = editor.state;
  const typed = doc.textBetween(range.from, range.to);
  let target: Range = { from: selection.head, to: selection.head };
  let insert = text;
  let closed = false;
  if (query !== undefined && queryText(doc, range) !== query) {
    const kept = typed.startsWith("[@");
    const pos = outsideCitation(doc, kept ? range.to : selection.head);
    target = { from: pos, to: pos };
    if ((kept || pos !== selection.head) && /\S$/.test(doc.textBetween(pos - 1, pos))) insert = ` ${text}`;
  } else if (typed.startsWith("[@")) {
    const at = typed.lastIndexOf("@");
    closed = groupEnd(doc, range.from, range.to) > 0;
    target = range;
    if (at > 1 || closed) {
      target = { from: range.from + at, to: range.to };
      insert = text.replace(/^\[|\]$/g, "") + (closed ? "" : "]");
    }
  }
  const follow = selection.head === target.to;
  editor.chain().focus().insertContentAt(target, { type: "text", text: insert }, { updateSelection: false }).run();
  // Leave the group, so the menu does not reopen on the source that was just added.
  if (closed && follow) {
    const end = editor.state.selection.head;
    editor.commands.setTextSelection(end + bracketAhead(editor.state.doc, end));
  }
};

/**
 * Waits for `reply` and says where `range` is by then: the note can be edited meanwhile. It grows
 * with text typed at its end.
 */
const followRange = async <T>(editor: TiptapEditor, range: Range, reply: Promise<T>): Promise<[T, Range]> => {
  let { from, to } = range;
  const track = ({ transaction }: { transaction: Transaction }) => {
    from = transaction.mapping.map(from);
    to = transaction.mapping.map(to);
  };
  editor.on("transaction", track);
  try {
    return [await reply, { from, to: Math.max(from, to) }];
  } finally {
    editor.off("transaction", track);
  }
};

const citeBridge = (): CiteBridge | undefined => {
  type Host = { __TW_TAURI_BRIDGE__?: CiteBridge };
  const own = (window as unknown as Host).__TW_TAURI_BRIDGE__;
  if (own) return own;
  try {
    return (window.parent as unknown as Host | null)?.__TW_TAURI_BRIDGE__;
  } catch {
    return undefined;
  }
};

/**
 * Library and Zotero hits in one list. A key in both is the library's, as when it is formatted,
 * neither side can push the other out of the menu, and the key that was typed in full comes first.
 */
const mergeItems = (library: PickerItem[], zotero: PickerItem[], query: string): PickerItem[] => {
  const own = new Map(library.map((item) => [item.id, item]));
  const files = rankItems(library, query);
  const seen = new Set(files.map((item) => item.id));
  const rest = zotero.map((item) => own.get(item.id) ?? item).filter((item) => !seen.has(item.id) && seen.add(item.id));
  const fileRoom = Math.max(MAX_ITEMS / 2, MAX_ITEMS - rest.length);
  const typed = query.trim().toLowerCase();
  const exactFirst = (items: PickerItem[]) =>
    [...items].sort((a, b) => Number(b.id.toLowerCase() === typed) - Number(a.id.toLowerCase() === typed));
  // Sorted before the cut too, or a long list of Zotero hits could drop the typed key.
  return exactFirst([...files.slice(0, fileRoom), ...exactFirst(rest)].slice(0, MAX_ITEMS));
};

/** Menu entries for a query: the matching sources, then the actions. */
const searchEntries = async (api: CiteBridge, query: string): Promise<Entry[]> => {
  const sources = (await api.cite_sources?.().catch(() => [])) ?? [];
  const zoteroOn = sources.some((source) => source.path === ZOTERO_SOURCE);
  let zoteroError: string | null = null;
  const search = async (): Promise<PickerItem[]> =>
    zoteroOn && api.zotero_search
      ? api.zotero_search(query).catch((error: unknown) => {
          zoteroError = failureText(error);
          return [];
        })
      : [];
  const library = async (): Promise<PickerItem[]> => (await api.cite_library?.().catch(() => [])) ?? [];
  const items = mergeItems(...(await Promise.all([library(), search()])), query);
  const entries: Entry[] = items.map((item) => ({ kind: "item", item }));
  if (zoteroError) entries.push({ kind: "note", text: zoteroError });
  if (items.length === 0 && !zoteroError) entries.push({ kind: "note", text: "No matching sources" });
  if (!zoteroOn) entries.push({ kind: "enable-zotero" });
  else if (!zoteroError) entries.push({ kind: "zotero-pick" });
  entries.push({ kind: "settings" });
  return entries;
};

const entryText = (entry: Exclude<Entry, { kind: "item" }>): string => {
  if (entry.kind === "zotero-pick") return "Pick in Zotero…";
  if (entry.kind === "enable-zotero") return "Use Zotero on this computer";
  if (entry.kind === "settings") return "Citation settings…";
  return entry.text;
};

/** A source row: authors, year and title, then the key that goes into the note, to tell twins apart. */
const itemLines = (item: PickerItem): HTMLSpanElement[] => {
  const title = document.createElement("span");
  title.className = "line-clamp-2";
  title.textContent = itemLabel(item, true);
  const key = document.createElement("span");
  key.className = "block truncate font-mono text-xs text-muted-foreground";
  const journal = item["container-title"];
  key.textContent = typeof journal === "string" && journal ? `@${item.id} · ${journal}` : `@${item.id}`;
  return [title, key];
};

const runEntry = async (api: CiteBridge, editor: TiptapEditor, range: Range, entry: Entry, menu: Menu) => {
  if (entry.kind === "settings") openCitationSettings();
  if (entry.kind === "item") insertCitation(editor, range, citationText([entry.item.id]));
  if (entry.kind === "zotero-pick" && api.zotero_cayw && !menu.waiting()) {
    const query = queryText(editor.state.doc, range);
    menu.say(WAITING);
    try {
      const [picked, now] = await followRange(editor, range, api.zotero_cayw());
      menu.say("");
      // An empty reply means the picker was cancelled: keep what was typed.
      if (picked && !editor.isDestroyed) insertCitation(editor, now, picked, query);
    } catch (error) {
      menu.say(failureText(error));
    }
  }
  if (entry.kind === "enable-zotero") {
    try {
      await api.cite_add_source?.(ZOTERO_SOURCE);
    } catch (error) {
      menu.say(failureText(error));
      return;
    }
    // Leave the typed text alone.
    editor.commands.focus();
    await menu.search();
  }
};

export const createCitationExtension = () =>
  Extension.create({
    name: "citationPicker",
    addKeyboardShortcuts() {
      return { "Mod-Shift-c": () => this.editor.commands.insertContent("[@") };
    },
    addProseMirrorPlugins() {
      const { editor } = this;
      // Its own key: the slash menu already uses Suggestion's default one.
      const pluginKey = new PluginKey("citationPicker");
      // Set by the menu's renderer, which Suggestion creates right away.
      let controls: Menu;
      return [
        watchFocus(),
        Suggestion<Entry, Entry>({
          editor,
          pluginKey,
          char: "[@",
          allowSpaces: true,
          // From the last `[@`, after anything. The default matcher starts at an earlier citation in the line.
          findSuggestionMatch: ({ $position }) => {
            const before = $position.nodeBefore?.text ?? "";
            const at = before.lastIndexOf("[@");
            // `[[@` starts a link to a tiddler such as a person, not a citation.
            if (at < 0 || before[at - 1] === "[") return null;
            const range = { from: $position.pos - before.length + at, to: $position.pos };
            return { range, query: before.slice(at + 2), text: before.slice(at) };
          },
          // A finished citation such as `[@smith2024]` must not reopen the menu.
          allow: ({ state, range }) => {
            const $from = state.doc.resolve(range.from);
            if ($from.parent.type.spec.code || $from.nodeAfter?.marks.some((mark) => mark.type.spec.code)) return false;
            const typed = state.doc.textBetween(range.from, range.to);
            const query = partQuery(typed.slice(2));
            if (!citeBridge()?.cite_library || typed.includes("]") || query === null) return false;
            if (!groupEnd(state.doc, range.from, range.to)) return true;
            // Inside a closed group, only at the end of a source. A space there starts a suffix.
            const next = state.doc.textBetween(range.to, range.to + 1);
            return (next === "]" || next === ";") && !/\s/.test(query);
          },
          // Before a `]` only typing opens the menu, not moving the cursor there.
          shouldShow: ({ range, transaction }) => {
            const before = pluginKey.getState(editor.state);
            return (
              transaction.docChanged ||
              (before?.active && before.range.from === range.from) ||
              !bracketAhead(transaction.doc, range.to)
            );
          },
          items: ({ query }) => searchEntries(citeBridge() ?? {}, partQuery(query) ?? ""),
          command: ({ editor, range, props }) => {
            if (props.kind !== "note") void runEntry(citeBridge() ?? {}, editor, range, props, controls);
          },
          render: () => {
            let menu: ReturnType<typeof openMenuPopup> | null = null;
            let root: HTMLDivElement | null = null;
            let selected = 0;
            let current: SuggestionProps<Entry, Entry> | null = null;
            let status = "";
            const choosable = () => (current?.items ?? []).filter((entry) => entry.kind !== "note");
            // A search is running: the sources listed belong to what was typed before.
            const stale = () => current?.items[0] === SEARCHING;
            const draw = () => {
              if (!root || !current) return;
              root.innerHTML = "";
              // Only the sources scroll, so the actions below them stay in view.
              let list: HTMLDivElement | null = null;
              let selectedRow: HTMLElement | null = null;
              const entries = [...current.items];
              // Above the actions.
              const actions = entries.findIndex((entry) => entry.kind !== "item" && entry.kind !== "note");
              if (status) entries.splice(actions < 0 ? entries.length : actions, 0, { kind: "note", text: status });
              for (const entry of entries) {
                const row = document.createElement(entry.kind === "note" ? "div" : "button");
                const isSelected = choosable()[selected] === entry;
                row.className =
                  entry.kind === "note"
                    ? "px-[0.55rem] py-[0.45rem] text-sm text-muted-foreground"
                    : menuRowClass(isSelected);
                if (entry.kind !== "item" && entry.kind !== "note") row.classList.add("border-t", "border-border");
                if (entry.kind === "item") row.append(...itemLines(entry.item));
                else row.textContent = entryText(entry);
                row.addEventListener("mousedown", (event) => {
                  event.preventDefault();
                  current?.command(entry);
                });
                if (entry.kind !== "item") root.appendChild(row);
                else {
                  if (!list) {
                    list = root.appendChild(document.createElement("div"));
                    list.className = "min-h-0 overflow-y-auto";
                  }
                  list.appendChild(row);
                }
                if (isSelected) selectedRow = row;
              }
              menu?.select(selected);
              menu?.place();
              // Last: the actions below shrink the list, which would push a row scrolled to earlier out of view.
              selectedRow?.scrollIntoView({ block: "nearest" });
            };
            // No items yet, or an older search answered first: list the old rows below "Searching…".
            const show = (props: SuggestionProps<Entry, Entry>) => {
              const old = current?.items.filter((entry) => entry !== SEARCHING) ?? [];
              // A failure belongs to the list it was said under. The picker may still be open.
              if (status !== WAITING) status = "";
              current = props.items.length ? props : { ...props, items: [SEARCHING, ...old] };
              // With no source to insert, nothing is preselected, so Enter makes a new line.
              selected = !stale() && current.items.some((entry) => entry.kind === "item") ? 0 : -1;
              draw();
            };
            controls = {
              waiting: () => status === WAITING,
              say: (text) => {
                status = text;
                draw();
              },
              search: async () => {
                if (!current) return;
                show({ ...current, items: [] });
                const asked = current;
                const items = await searchEntries(citeBridge() ?? {}, partQuery(asked.query) ?? "");
                // A letter typed meanwhile started a search of its own.
                if (current === asked) show({ ...asked, items });
              },
            };
            return {
              onStart: (props) => {
                // The search can answer after the menu already closed.
                if (!pluginKey.getState(editor.state)?.active) return;
                // It can also have closed and opened again, between two sources.
                menu?.close();
                const size = "max-h-[320px] min-w-[260px] max-w-[min(420px,calc(100vw-16px))]";
                const rect = () => current?.clientRect?.();
                menu = openMenuPopup(editor, "Sources", `tiddly-citation-picker flex flex-col ${size}`, rect);
                root = menu.root;
                show(props);
              },
              onBeforeUpdate: show,
              onUpdate: show,
              onKeyDown: ({ event }) => {
                if (event.key === "Tab") return true;
                if (root && stale()) return ["Enter", "ArrowUp", "ArrowDown"].includes(event.key);
                const entries = choosable();
                if (event.key === "Escape" || entries.length === 0) return false;
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  const up = event.key === "ArrowUp";
                  // From no selection, up goes to the last row.
                  selected = (Math.max(selected, up ? 0 : -1) + (up ? entries.length - 1 : 1)) % entries.length;
                  draw();
                  return true;
                }
                if (event.key === "Enter" && selected >= 0) {
                  current?.command(entries[selected]);
                  return true;
                }
                return false;
              },
              onExit: () => {
                menu?.close();
                menu = null;
                root = null;
                current = null;
              },
            };
          },
        }),
      ];
    },
  });
