import { useContext, useState, useSyncExternalStore, type FocusEvent } from "react";
import { Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";

import { cn } from "../../../lib/utils";
import { PreviewHost, WikitextPreview } from "../WikitextPreview";
import { fieldKeys, focusBlock, useBlockFocus } from "../useBlockFocus";
import { cardSummary, showsAsCard, TransclusionCard } from "./transclusionCard";
import { BlockPreview } from "./blockPreview";

declare const $tw: {
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    addEventListener(type: "change", listener: () => void): void;
    removeEventListener(type: "change", listener: () => void): void;
  };
};

const subscribeToWiki = (onChange: () => void) => {
  $tw.wiki.addEventListener("change", onChange);
  return () => $tw.wiki.removeEventListener("change", onChange);
};

/** A tiddler's fields, kept current. The wiki replaces the tiddler object on each change. */
export const useTiddlerFields = (title: string) =>
  useSyncExternalStore(subscribeToWiki, () => $tw.wiki.getTiddler(title))?.fields;

/** Sends the story to a note, from the widget that draws the editor. */
export const useOpenNote = (title: string) => {
  const host = useContext(PreviewHost);
  return () =>
    host?.dispatchEvent({
      type: "tm-navigate",
      navigateTo: title,
      navigateFromTitle: host.getVariable("storyTiddler"),
    });
};

function transclusionSource(title: string, template: string): string {
  return template ? `{{${title}||${template}}}` : `{{${title}}}`;
}

function TranscludeBlockView({ node, updateAttributes, editor, getPos }: NodeViewProps) {
  const focused = useBlockFocus(editor, getPos, node);
  const title = String(node.attrs.title ?? "");
  const template = String(node.attrs.template ?? "");

  // `{{Title!!field}}` and `{{Title##index}}` show a part of the note they name. `{{!!field}}` names none.
  // As TiddlyWiki reads it: `Wow!!`, with nothing after the marks, is a title.
  const part = /^(.*?)(?:!!|##)(.+)$/.exec(title);
  const noteTitle = (part?.[1] ?? title).trim();
  const fields = useTiddlerFields(noteTitle);
  const host = useContext(PreviewHost);
  const openNote = useOpenNote(noteTitle);
  // A selected drawing has no form to show. An open form stays while a title is typed into it.
  const [inForm, setInForm] = useState(false);
  const inline = (part && !noteTitle) || !showsAsCard({ title, template, type: fields?.type });
  const drawing = inline && !part && !template;
  if (inline && (!focused || (drawing && !inForm))) {
    return (
      <NodeViewWrapper
        data-block="transcludeBlock"
        onClick={() => focusBlock(editor, getPos)}
        className={cn(
          "min-h-6 cursor-text rounded-[8px] outline-none [&:hover]:bg-foreground/2",
          focused && "ring-3 ring-ring/50",
        )}
      >
        <BlockPreview
          editor={editor}
          getPos={getPos}
          text={transclusionSource(title, template)}
          title={host?.getVariable("storyTiddler")}
        />
      </NodeViewWrapper>
    );
  }

  if (!focused) {
    return (
      <NodeViewWrapper data-block="transcludeBlock" className="outline-none">
        <TransclusionCard
          title={title.trim()}
          summary={{ ...cardSummary(fields), ...(part && { snippet: "" }) }}
          preview={<WikitextPreview text={transclusionSource(title, template)} />}
          onOpen={openNote}
          onEdit={() => focusBlock(editor, getPos)}
        />
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper
      data-block="transcludeBlock"
      data-form=""
      onKeyDown={fieldKeys(editor, getPos)}
      onFocus={() => setInForm(true)}
      onBlur={(event: FocusEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setInForm(false);
      }}
      className="flex flex-col gap-1.5 rounded-[8px] border border-border bg-foreground/2 p-2 text-sm"
    >
      <label className="flex items-center gap-2">
        <span className="w-16 shrink-0 text-muted-foreground">Note</span>
        <input
          data-complete="{{|}}"
          value={title}
          onChange={(event) => updateAttributes({ title: event.target.value })}
          placeholder="Note title"
          className="flex-1 bg-transparent text-foreground outline-none"
        />
      </label>
      <label className="flex items-center gap-2">
        <span className="w-16 shrink-0 text-muted-foreground">Template</span>
        <input
          data-complete="{{|}}"
          value={template}
          onChange={(event) => updateAttributes({ template: event.target.value })}
          placeholder="optional"
          className="flex-1 bg-transparent text-foreground outline-none"
        />
      </label>
    </NodeViewWrapper>
  );
}

export const TranscludeBlock = Node.create({
  name: "transcludeBlock",
  group: "block",
  atom: true,
  // Plain transclusions show as cards that move by their drag handle (`data-drag-handle`).
  draggable: true,
  addAttributes() {
    return {
      title: { default: "" },
      template: { default: null },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="transcludeBlock"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, "data-type": "transcludeBlock" }];
  },
  addNodeView() {
    return ReactNodeViewRenderer(TranscludeBlockView);
  },
});
