/**
 * Citation picker for the editor: typing `[@` (or Mod-Shift-C) opens a menu that searches Zotero
 * through Better BibTeX, or the wiki's library files when Zotero is not available, and inserts a
 * Pandoc citation such as `[@smith2024]`. The menu also offers Zotero's own picker (CAYW) and, when
 * Zotero is not yet a source of this wiki, a way to turn it on.
 */
import { type Editor as TiptapEditor, Extension, type Range } from "@tiptap/core";
import { type NodeSelection, PluginKey } from "@tiptap/pm/state";
import Suggestion, { type SuggestionProps } from "@tiptap/suggestion";

import type { TauriBridge } from "../../bridge";
import { OPEN_SETTINGS_EVENT } from "../tiddly-cite/config";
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

/** Asks tiddly-cite to open its settings dialog. */
export const openCitationSettings = (): void => {
  window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_EVENT));
};

export const citationText = (keys: string[]): string => `[${keys.map((key) => `@${key}`).join("; ")}]`;

type CslName = { family?: string; given?: string; literal?: string };

const authors = (item: PickerItem): string =>
  ((item.author as CslName[] | undefined) ?? [])
    .map((name) => name.family ?? name.literal ?? "")
    .filter(Boolean)
    .join(", ");

const year = (item: PickerItem): string => {
  const parts = (item.issued as { "date-parts"?: unknown[][] } | undefined)?.["date-parts"];
  return parts?.[0]?.[0] !== undefined ? String(parts[0][0]) : "";
};

export const itemLabel = (item: PickerItem): string => {
  const who = [authors(item), year(item)].filter(Boolean).join(" ");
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
 * `\[@key\]`: no longer a Pandoc citation. This undoes that inside citation groups only, and
 * writes the `\@` kept by `keepEscapedAt` back as it was.
 */
export const keepCitations = (markdown: string): string =>
  markdown.replace(
    // Code is matched first and left alone: a `\[` there was typed.
    /\\`|(`+)[^]+?\1|\\\[((?:[^\[\]\n]|\n(?!\n))*?-?@(?:[^\[\]\n]|\n(?!\n))*?)\\\]|\\\\@/g,
    (match, ticks?: string, inner?: string) => {
      if (inner !== undefined) return `[${inner.replace(/\\_/g, "_").replaceAll("\\\\@", "\\@")}]`;
      return ticks || match === "\\`" ? match : "\\@";
    },
  );

type InlineState = { src: string; pos: number; pending: string };
type MarkdownIt = {
  inline: {
    ruler: { before(name: string, rule: string, run: (state: InlineState, silent: boolean) => boolean): void };
  };
};

const escapeKept = new WeakSet<MarkdownIt>();

/**
 * Markdown reads `\@` as a plain `@`, which the editor would then show as a citation and save
 * without the Pandoc escape. Both characters stay text instead.
 */
const keepEscapedAt = (md: MarkdownIt): void => {
  // tiptap-markdown runs the setup before every parse.
  if (escapeKept.has(md)) return;
  escapeKept.add(md);
  md.inline.ruler.before("escape", "cite_escape", (state, silent) => {
    if (!state.src.startsWith("\\@", state.pos)) return false;
    if (!silent) state.pending += "\\@";
    state.pos += 2;
    return true;
  });
};

/** Replaces the typed trigger and query with citation text, as plain text the savers keep as is. */
export const insertCitation = (editor: TiptapEditor, range: Range, text: string): void => {
  const content = text ? { type: "text", text } : [];
  editor.chain().focus().insertContentAt(range, content).run();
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

/** Keeps the first answer of `read`. A failed or empty one is read again the next time. */
const readOnce = <T>(read: () => Promise<T[]>): (() => Promise<T[]>) => {
  let answer: Promise<T[]> | null = null;
  return () =>
    (answer ??= read().then(
      (list) => {
        if (list.length === 0) answer = null;
        return list;
      },
      (error: unknown) => {
        answer = null;
        throw error;
      },
    ));
};

/** The bridge for one open menu. With a large `.bib` these two are too slow to read on every key. */
const heldBridge = (api: CiteBridge): CiteBridge => ({
  ...api,
  cite_library: api.cite_library && readOnce(api.cite_library),
  cite_sources: api.cite_sources && readOnce(api.cite_sources),
});

/** Menu entries for a query: Zotero search when Zotero answers, the library files otherwise. */
const searchEntries = async (api: CiteBridge, query: string): Promise<Entry[]> => {
  const sources = (await api.cite_sources?.().catch(() => [])) ?? [];
  const zoteroOn = sources.some((source) => source.path === ZOTERO_SOURCE);
  let items: PickerItem[] = [];
  let zoteroError: string | null = null;
  if (zoteroOn && api.zotero_search) {
    items = await api.zotero_search(query).catch((error: unknown) => {
      zoteroError = String(error);
      return [];
    });
  }
  if (items.length === 0 && api.cite_library) {
    items = rankItems(await api.cite_library().catch(() => []), query);
  }
  const entries: Entry[] = items.slice(0, MAX_ITEMS).map((item) => ({ kind: "item", item }));
  if (zoteroError) entries.push({ kind: "note", text: zoteroError });
  if (items.length === 0 && !zoteroError) entries.push({ kind: "note", text: "No matching sources" });
  entries.push(zoteroOn ? { kind: "zotero-pick" } : { kind: "enable-zotero" });
  entries.push({ kind: "settings" });
  return entries;
};

const entryText = (entry: Entry): string => {
  if (entry.kind === "item") return itemLabel(entry.item);
  if (entry.kind === "zotero-pick") return "Pick in Zotero…";
  if (entry.kind === "enable-zotero") return "Use Zotero on this computer";
  if (entry.kind === "settings") return "Citation settings…";
  return entry.text;
};

const runEntry = async (api: CiteBridge, editor: TiptapEditor, range: Range, entry: Entry) => {
  if (entry.kind === "settings") openCitationSettings();
  if (entry.kind === "item") insertCitation(editor, range, citationText([entry.item.id]));
  if (entry.kind === "zotero-pick") insertCitation(editor, range, (await api.zotero_cayw?.()) ?? "");
  if (entry.kind === "enable-zotero") {
    // Leave the typed text alone: the next keystroke searches Zotero.
    await api.cite_add_source?.(ZOTERO_SOURCE);
    editor.commands.focus();
  }
};

export const createCitationExtension = () => {
  let held: CiteBridge | null = null;
  // The next query reads the library again.
  const forget = () => {
    held = null;
  };
  return Extension.create({
    name: "citationPicker",
    addStorage: () => ({ markdown: { parse: { setup: keepEscapedAt } } }),
    // A `.bib` or the sources can have changed while the user was elsewhere.
    onFocus: forget,
    addKeyboardShortcuts() {
      return {
        "Mod-Shift-c": () => {
          // The trigger would take a selected outline's place, and all its lines with it.
          const { node } = this.editor.state.selection as NodeSelection;
          return node?.type.name === "outlineBlock" || this.editor.commands.insertContent("[@");
        },
      };
    },
    addProseMirrorPlugins() {
      return [
        Suggestion<Entry, Entry>({
          editor: this.editor,
          // Its own key: the slash menu already uses Suggestion's default one.
          pluginKey: new PluginKey("citationPicker"),
          char: "[@",
          allowSpaces: true,
          // A finished citation such as `[@smith2024]` must not reopen the menu.
          allow: ({ state, range }) =>
            Boolean(citeBridge()?.cite_library) && !state.doc.textBetween(range.from, range.to).includes("]"),
          items: ({ query }) => searchEntries((held ??= heldBridge(citeBridge() ?? {})), query),
          command: ({ editor, range, props }) => {
            // "Use Zotero" changes the sources.
            if (props.kind !== "note") void runEntry(citeBridge() ?? {}, editor, range, props).finally(forget);
          },
          render: () => {
            let root: HTMLDivElement | null = null;
            let selected = 0;
            let current: SuggestionProps<Entry, Entry> | null = null;
            const choosable = () => (current?.items ?? []).filter((entry) => entry.kind !== "note");
            const draw = () => {
              if (!root || !current) return;
              root.innerHTML = "";
              const rect = current.clientRect?.();
              if (rect) {
                root.style.top = `${rect.bottom + window.scrollY + 6}px`;
                root.style.left = `${rect.left + window.scrollX}px`;
              }
              for (const entry of current.items) {
                const row = document.createElement(entry.kind === "note" ? "div" : "button");
                const isSelected = choosable()[selected] === entry;
                row.className =
                  entry.kind === "note"
                    ? "px-[0.55rem] py-[0.45rem] text-sm text-muted-foreground"
                    : menuRowClass(isSelected);
                if (entry.kind !== "item" && entry.kind !== "note") row.classList.add("border-t", "border-border");
                row.textContent = entryText(entry);
                row.addEventListener("mousedown", (event) => {
                  event.preventDefault();
                  current?.command(entry);
                });
                root.appendChild(row);
                if (isSelected) row.scrollIntoView({ block: "nearest" });
              }
            };
            return {
              onBeforeStart: forget,
              onStart: (props) => {
                current = props;
                selected = 0;
                root = document.createElement("div");
                root.className =
                  "tiddly-citation-picker fixed z-[9999] max-h-[320px] min-w-[260px] max-w-[420px] overflow-auto rounded-[10px] border border-border bg-popover py-1 shadow-lg";
                document.body.appendChild(root);
                draw();
              },
              onUpdate: (props) => {
                current = props;
                selected = 0;
                draw();
              },
              onKeyDown: ({ event }) => {
                if (event.key === "Tab") return true;
                const entries = choosable();
                if (event.key === "Escape" || entries.length === 0) return false;
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  selected = (selected + (event.key === "ArrowDown" ? 1 : entries.length - 1)) % entries.length;
                  draw();
                  return true;
                }
                if (event.key === "Enter") {
                  current?.command(entries[selected]);
                  return true;
                }
                return false;
              },
              onExit: () => {
                root?.remove();
                root = null;
                current = null;
                forget();
              },
            };
          },
        }),
      ];
    },
  });
};
