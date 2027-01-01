/**
 * Formatted citations inside the editor: each Pandoc citation (`[@key]`, `@key`) is shown as a
 * chip with its formatted text, and the source comes back while the cursor is in it. Only
 * decorations change; the saved text stays Pandoc syntax. All citations of the note are
 * formatted in one `cite_render` call, so numbering and "2024a" match the rendered note.
 */
import { Extension } from "@tiptap/core";
import type { Node as PmNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

import type { CiteItem, CiteRendered } from "../../bridge";
import { citeBridge } from "../tiddly-cite/bridge";
import { findCitations, type FoundCitation } from "../tiddly-cite/citations";
import { LIBRARY_STATE, STYLE_CONFIG } from "../tiddly-cite/config";
import { savedReferences } from "../tiddly-cite/references";
import { safeCiteHtml } from "../tiddly-cite/safe-html";

export interface CitationRange {
  from: number;
  to: number;
  source: string;
  items: CiteItem[];
}

// An edit makes new nodes only where it changes the document, so other blocks are not scanned again.
const scanned = new WeakMap<PmNode, FoundCitation[]>();

/** Citations in one textblock, at offsets in its content. */
const blockCitations = (node: PmNode): FoundCitation[] => {
  let found = scanned.get(node);
  if (!found) {
    // A citation can go over the lines of a paragraph. Anything else that is not text, such as an image, ends one.
    const text = node.textBetween(0, node.content.size, undefined, (leaf) =>
      leaf.type.name === "softBreak" ? "\n" : "\uFFFC",
    );
    found = findCitations(text).filter((citation) => !citation.source.includes("\uFFFC"));
    scanned.set(node, found);
  }
  return found;
};

/** Citations in the document's text, with their positions. */
export const citationRanges = (doc: PmNode): CitationRange[] => {
  const ranges: CitationRange[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return;
    for (const citation of blockCitations(node)) {
      ranges.push({
        from: pos + 1 + citation.start,
        to: pos + 1 + citation.end,
        source: citation.source,
        items: citation.items,
      });
    }
  });
  return ranges;
};

type Render = (groups: CiteItem[][]) => Promise<CiteRendered>;

type ChangeListener = (changes: Record<string, unknown>) => void;

declare const $tw:
  | {
      wiki: {
        getTiddlerText(title: string, fallback?: string): string | null;
        getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
        addEventListener?(type: "change", listener: ChangeListener): void;
        removeEventListener?(type: "change", listener: ChangeListener): void;
      };
    }
  | undefined;

const wikiText = (title: string): string =>
  (typeof $tw === "undefined" ? "" : ($tw.wiki.getTiddlerText(title, "") ?? "")).trim();

/** `cite_render` through the Tauri bridge, with this wiki's style and saved copies of sources. */
const bridgeRender: Render = (groups) => {
  const api = citeBridge();
  // Without the bridge nothing is wrong with the note, so there is no reason to show.
  if (!api?.cite_render) return Promise.reject();
  const wiki = typeof $tw === "undefined" ? undefined : $tw.wiki;
  const style = wikiText(STYLE_CONFIG);
  const keys = groups.flat().map((item) => item.key);
  const saved = savedReferences(keys, (title) => wiki?.getTiddler(title)?.fields["cite-csl"] as string | undefined);
  return api.cite_render(groups, style || undefined, saved);
};

/**
 * What each citation source shows: formatted HTML (with a warning when saved copies were used), the
 * error that stopped formatting, or `null` to leave it as text (a bare @word that cites nothing).
 */
type Shown = { html: string; warning: string | null } | { error: string } | null;
type Formatted = Map<string, Shown>;

const isBare = (range: CitationRange): boolean => range.items.length === 1 && !!range.items[0].authorInText;

const chipsKey = new PluginKey<Formatted>("citationChips");

/** The last result for each style and list of citations, so a note that opens again shows no raw keys. */
const lastFormatted = new Map<string, Formatted>();

const cacheKey = (ranges: CitationRange[]): string =>
  [wikiText(STYLE_CONFIG), ...ranges.map((range) => range.source)].join("\u0000");

const chip = (html: string, warning: string | null, view: EditorView, from: number) => {
  const element = document.createElement("span");
  element.className = "tiddly-cite-chip cursor-text rounded-[4px] bg-foreground/5 px-0.5";
  element.append(...safeCiteHtml(html));
  if (warning) {
    element.classList.add("tiddly-cite-saved");
    element.title = warning;
  }
  element.addEventListener("mousedown", (event) => {
    if (!view.editable) return;
    event.preventDefault();
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from + 1)));
    view.focus();
  });
  return element;
};

const decorations = (state: EditorState, formatted: Formatted, view: () => EditorView | null) => {
  // A selection in a read-only note is for copying, and keeps the chips.
  const { from: selFrom, to: selTo } = view()?.editable === false ? { from: -1, to: -1 } : state.selection;
  const found: Decoration[] = [];
  for (const range of citationRanges(state.doc)) {
    const shown = formatted.get(range.source);
    if (!shown) continue;
    if ("error" in shown) {
      found.push(Decoration.inline(range.from, range.to, { class: "tiddly-cite-error", title: shown.error }));
      continue;
    }
    const { html, warning } = shown;
    // While the cursor touches a citation, show its source so it can be edited.
    if (selFrom <= range.to && selTo >= range.from) continue;
    found.push(
      Decoration.inline(range.from, range.to, {
        class: "tiddly-cite-source",
        style: "display:none",
      }),
    );
    found.push(
      Decoration.widget(range.from, () => chip(html, warning, view()!, range.from), {
        key: `${range.from}:${html}:${warning}`,
        side: -1,
        ignoreSelection: true,
      }),
    );
  }
  return DecorationSet.create(state.doc, found);
};

export const createCitationChipsExtension = ({
  render = bridgeRender,
  delayMs = 300,
}: {
  render?: Render;
  delayMs?: number;
} = {}) =>
  Extension.create({
    name: "citationChips",
    addProseMirrorPlugins() {
      let currentView: EditorView | null = null;
      return [
        new Plugin<Formatted>({
          key: chipsKey,
          state: {
            init: (_config, state) => lastFormatted.get(cacheKey(citationRanges(state.doc))) ?? new Map(),
            apply: (tr, value) => tr.getMeta(chipsKey) ?? value,
          },
          props: {
            decorations: (state) => decorations(state, chipsKey.getState(state) ?? new Map(), () => currentView),
          },
          view: (view) => {
            currentView = view;
            let timer: ReturnType<typeof setTimeout> | undefined;
            let requested = "";
            const refresh = () => {
              const ranges = citationRanges(view.state.doc);
              const key = cacheKey(ranges);
              const signature = `${wikiText(LIBRARY_STATE)}\u0000${key}`;
              if (signature === requested) return;
              requested = signature;
              if (ranges.length === 0) return;
              render(ranges.map((range) => range.items)).then(
                (result) => {
                  if (currentView !== view || requested !== signature) return;
                  const missing = new Set(result.missing);
                  const formatted: Formatted = new Map();
                  ranges.forEach((range, index) => {
                    if (formatted.has(range.source)) return;
                    const html = result.citations[index];
                    const plain = html === undefined || (isBare(range) && missing.has(range.items[0].key));
                    formatted.set(range.source, plain ? null : { html, warning: result.warning });
                  });
                  if (lastFormatted.size >= 200) lastFormatted.clear();
                  lastFormatted.set(key, formatted);
                  view.dispatch(view.state.tr.setMeta(chipsKey, formatted));
                },
                (error: unknown) => {
                  if (!error || currentView !== view || requested !== signature) return;
                  lastFormatted.delete(key);
                  // A bare @word may cite nothing, so it is not marked.
                  const marked = ranges.filter((range) => !isBare(range));
                  const failed: Formatted = new Map(marked.map((range) => [range.source, { error: String(error) }]));
                  view.dispatch(view.state.tr.setMeta(chipsKey, failed));
                },
              );
            };
            const schedule = () => {
              clearTimeout(timer);
              timer = setTimeout(refresh, delayMs);
            };
            const onChange: ChangeListener = (changes) => {
              if (changes[STYLE_CONFIG] || changes[LIBRARY_STATE]) refresh();
            };
            const wiki = typeof $tw === "undefined" ? undefined : $tw.wiki;
            wiki?.addEventListener?.("change", onChange);
            // Only typing waits: a note that opens shows its citations as soon as they are formatted.
            refresh();
            return {
              update: (_view, previous) => {
                if (!previous.doc.eq(view.state.doc)) schedule();
              },
              destroy: () => {
                clearTimeout(timer);
                wiki?.removeEventListener?.("change", onChange);
                currentView = null;
              },
            };
          },
        }),
      ];
    },
  });
