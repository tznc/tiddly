import { useState, type ReactElement, type ReactNode } from "react";
import { ChevronDown, ChevronRight, GripVertical, Pencil } from "lucide-react";

import { Badge } from "../../../components/ui/badge";
import { EXCALIDRAW_TYPE } from "../../../tiddly-excalidraw/excalidraw-core";

const FORMATS: Record<string, string> = {
  "text/x-markdown": "Markdown",
  "text/markdown": "Markdown",
  "text/x-latex": "LaTeX",
  "application/x-tex": "LaTeX",
  "text/x-typst": "Typst",
  "text/x-org": "Org",
};

const SNIPPET_LENGTH = 140;

export type CardSummary = { snippet: string; format: string; missing: boolean };

/** What a folded card shows for a transcluded tiddler's fields. */
export const cardSummary = (fields: Record<string, unknown> | undefined): CardSummary => {
  if (!fields) return { snippet: "", format: "", missing: true };
  const text = String(fields.text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const type = typeof fields.type === "string" ? fields.type : "";
  return {
    snippet: text.length > SNIPPET_LENGTH ? `${text.slice(0, SNIPPET_LENGTH)}…` : text,
    format: FORMATS[type] ?? (type && !type.startsWith("text/vnd.tiddlywiki") ? type : "Wikitext"),
    missing: false,
  };
};

/**
 * Plain `{{Title}}` blocks are sections and fold to cards. A templated transclusion
 * (`{{Title||Template}}`, e.g. a PDF quote or an image) shows what its template
 * renders, so it stays inline. So does a drawing: its text is scene JSON, not a section.
 */
export const showsAsCard = (attrs: { title: string; template: string | null; type?: unknown }): boolean =>
  !attrs.template && attrs.type !== EXCALIDRAW_TYPE;

const iconButton =
  "inline-flex size-(--icon-button) shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-foreground/5 hover:text-foreground";

/**
 * A block-level transclusion in the editor: folded to a card (title, format, snippet)
 * so long documents stay scannable, draggable by its handle, and expandable to the
 * full rendered content.
 */
export function TransclusionCard({
  title,
  summary,
  preview,
  defaultExpanded = false,
  onOpen,
  onEdit,
}: {
  title: string;
  summary: CardSummary;
  preview: ReactNode;
  defaultExpanded?: boolean;
  onOpen: () => void;
  onEdit?: () => void;
}): ReactElement {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return (
    <div className="my-1 flex flex-col gap-1 rounded-[8px] border border-border bg-foreground/2 px-1.5 py-1 text-sm">
      <div className="flex min-w-0 items-center gap-1">
        <span
          data-drag-handle=""
          aria-label={`Drag to move ${title}`}
          title="Drag to move"
          className="inline-flex size-(--icon-button) shrink-0 cursor-grab items-center justify-center text-muted-foreground"
        >
          <GripVertical aria-hidden="true" />
        </span>
        <button
          type="button"
          className={iconButton}
          aria-label={`${expanded ? "Fold" : "Expand"} ${title}`}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <Chevron className="size-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          className="min-h-[44px] min-w-0 cursor-pointer truncate rounded-sm font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring md:min-h-0"
          onClick={onOpen}
        >
          {title}
        </button>
        {summary.missing ? (
          <span className="shrink-0 text-xs text-destructive">Missing tiddler</span>
        ) : (
          <Badge className="shrink-0">{summary.format}</Badge>
        )}
        {!expanded && summary.snippet && (
          <span className="min-w-0 flex-1 truncate text-muted-foreground">{summary.snippet}</span>
        )}
        {onEdit && (
          <button type="button" className={`${iconButton} ml-auto`} aria-label="Edit transclusion" onClick={onEdit}>
            <Pencil aria-hidden="true" />
          </button>
        )}
      </div>
      {expanded && <div className="px-2 pb-1">{preview}</div>}
    </div>
  );
}
