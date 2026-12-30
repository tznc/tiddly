import { type CommandProps, Mark, Node, type RawCommands } from "@tiptap/core";

// `<<<...<<<` fenced quote — distinct from the `>` list-marker blockquote (StarterKit's
// Blockquote), which TW treats as a different construct despite the similar look.
export const Quoteblock = Node.create({
  name: "quoteblock",
  group: "block",
  content: "block+",
  parseHTML() {
    return [{ tag: 'div[data-type="quoteblock"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, "data-type": "quoteblock", class: "tiddly-quoteblock" }, 0];
  },
});

export const DefinitionList = Node.create({
  name: "definitionList",
  group: "block",
  content: "(definitionTerm | definitionItem)+",
  parseHTML() {
    return [{ tag: 'dl[data-type="definitionList"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["dl", { ...HTMLAttributes, "data-type": "definitionList" }, 0];
  },
});

export const DefinitionTerm = Node.create({
  name: "definitionTerm",
  content: "inline*",
  parseHTML() {
    return [{ tag: "dt" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["dt", HTMLAttributes, 0];
  },
});

export const DefinitionItem = Node.create({
  name: "definitionItem",
  content: "inline*",
  parseHTML() {
    return [{ tag: "dd" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["dd", HTMLAttributes, 0];
  },
});

// Underline is not redefined here — @tiptap/starter-kit v3 bundles
// @tiptap/extension-underline by default under the same "underline" mark name.

export const Superscript = Mark.create({
  name: "superscript",
  parseHTML() {
    return [{ tag: "sup" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["sup", HTMLAttributes, 0];
  },
});

export const Subscript = Mark.create({
  name: "subscript",
  parseHTML() {
    return [{ tag: "sub" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["sub", HTMLAttributes, 0];
  },
});

export const Highlight = Mark.create({
  name: "highlight",
  parseHTML() {
    return [{ tag: 'mark[data-type="wiki-highlight"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["mark", { ...HTMLAttributes, "data-type": "wiki-highlight" }, 0];
  },
  addCommands() {
    return {
      toggleHighlight:
        () =>
        ({ commands }: CommandProps) =>
          commands.toggleMark(this.name),
    } as Partial<RawCommands>;
  },
});

/** A character that the note holds as a code, such as `&lt;`. It goes back as that code; text typed beside it does not. */
export const Entity = Mark.create({
  name: "entity",
  inclusive: false,
  addAttributes() {
    return {
      code: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-entity"),
        renderHTML: ({ code }) => ({ "data-entity": code }),
      },
    };
  },
  parseHTML() {
    return [{ tag: "span[data-entity]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", HTMLAttributes, 0];
  },
});
