import { Node, mergeAttributes } from "@tiptap/core";
import Suggestion from "@tiptap/suggestion";
import { PluginKey } from "@tiptap/pm/state";
import tippy, { type Instance as TippyInstance } from "tippy.js";

const TagMentionPluginKey = new PluginKey("tagMention");

declare const $tw: {
  wiki: {
    filterTiddlers(filter: string): string[];
  };
};

function getAllTags(): string[] {
  try {
    return $tw.wiki.filterTiddlers("[all[shadows+tiddlers]tags[]!prefix[$:/]sort[]]");
  } catch {
    return [];
  }
}

let tagPopper: TippyInstance | null = null;
let tagMenuEl: HTMLElement | null = null;

function renderTagMenu(
  items: string[],
  selectedIndex: number,
  onSelect: (tag: string) => void,
): HTMLElement {
  const el = document.createElement("div");
  el.className = "ui-editor-tag-menu";
  items.forEach((tag, idx) => {
    const row = document.createElement("div");
    row.className = "ui-editor-tag-item" + (idx === selectedIndex ? " ui-editor-tag-item--active" : "");
    row.textContent = tag;
    row.addEventListener("mousedown", (e) => {
      e.preventDefault();
      onSelect(tag);
    });
    el.appendChild(row);
  });
  return el;
}

export const TagMention = Node.create({
  name: "tagMention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      tag: { default: null },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-tag-mention]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, { "data-tag-mention": "", class: "ui-editor-tag-chip" }),
      `#${HTMLAttributes.tag}`,
    ];
  },

  addProseMirrorPlugins() {
    return [
      Suggestion({
        pluginKey: TagMentionPluginKey,
        editor: this.editor,
        char: "#",
        allowSpaces: false,
        startOfLine: false,
        items: ({ query }: { query: string }) => {
          const all = getAllTags();
          const q = query.toLowerCase();
          return all.filter((t) => t.toLowerCase().startsWith(q)).slice(0, 10);
        },
        command: ({
          editor,
          range,
          props,
        }: {
          editor: any;
          range: any;
          props: string;
        }) => {
          editor
            .chain()
            .focus()
            .deleteRange(range)
            .insertContent([
              { type: "tagMention", attrs: { tag: props } },
              { type: "text", text: " " },
            ])
            .run();
        },
        render: () => {
          let selectedIndex = 0;
          let currentItems: string[] = [];
          let currentClientRect: (() => DOMRect) | null = null;
          let currentCommand: ((item: string) => void) | null = null;

          const destroy = () => {
            tagPopper?.destroy();
            tagPopper = null;
            tagMenuEl?.remove();
            tagMenuEl = null;
          };

          const redraw = (command: (item: string) => void) => {
            currentCommand = command;
            if (!currentClientRect) return;
            tagMenuEl?.remove();
            tagMenuEl = renderTagMenu(currentItems, selectedIndex, (tag) => {
              command(tag);
              destroy();
            });
            if (currentItems.length === 0) {
              destroy();
              return;
            }
            tagPopper?.destroy();
            tagPopper = tippy(document.body, {
              getReferenceClientRect: currentClientRect,
              appendTo: () => document.body,
              content: tagMenuEl,
              showOnCreate: true,
              interactive: true,
              trigger: "manual",
              placement: "bottom-start",
            });
          };

          return {
            onStart: (props: any) => {
              currentItems = props.items;
              selectedIndex = 0;
              if (props.clientRect) {
                currentClientRect = () => props.clientRect() ?? new DOMRect();
              }
              redraw(props.command);
            },
            onUpdate: (props: any) => {
              currentItems = props.items;
              if (props.clientRect) {
                currentClientRect = () => props.clientRect() ?? new DOMRect();
              }
              redraw(props.command);
            },
            onKeyDown: (props: any) => {
              const { event } = props;
              if (event.key === "ArrowDown") {
                selectedIndex = (selectedIndex + 1) % (currentItems.length || 1);
                redraw(props.command);
                return true;
              }
              if (event.key === "ArrowUp") {
                selectedIndex = (selectedIndex - 1 + (currentItems.length || 1)) % (currentItems.length || 1);
                redraw(props.command);
                return true;
              }
              if (event.key === "Tab" || event.key === "Enter") {
                if (currentItems[selectedIndex] && currentCommand) {
                  currentCommand(currentItems[selectedIndex]);
                  destroy();
                  return true;
                }
                return false;
              }
              if (event.key === "Escape") {
                destroy();
                return true;
              }
              return false;
            },
            onExit: destroy,
          };
        },
      }),
    ];
  },
});

/** Collect all tagMention node values from a ProseMirror doc. */
export function extractTagMentions(doc: any): string[] {
  const tags: string[] = [];
  doc.descendants((node: any) => {
    if (node.type.name === "tagMention" && node.attrs.tag) {
      tags.push(node.attrs.tag);
    }
  });
  return tags;
}
