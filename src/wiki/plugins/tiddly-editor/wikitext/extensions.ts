import { Extension } from "@tiptap/core";
import {
  Quoteblock,
  DefinitionList,
  DefinitionTerm,
  DefinitionItem,
  Superscript,
  Subscript,
  Highlight,
  Entity,
} from "./nodes/structural";
import { HtmlBlock } from "./nodes/htmlBlock";
import { WidgetBlock } from "./nodes/widgetBlock";
import { MacroCallBlock } from "./nodes/macroCallBlock";
import { TranscludeBlock } from "./nodes/transcludeBlock";
import { PragmaBlock } from "./nodes/pragmaBlock";
import { OutlineBlock } from "./nodes/outlineBlock";
import { Indent } from "./nodes/indent";
import { SoftBreak } from "../soft-break";

// Set by the parser on a list that had no blank line above it. Without it here, the editor drops it.
const JoinedList = Extension.create({
  name: "joinedList",
  addGlobalAttributes: () => [
    {
      types: ["bulletList", "taskList"],
      attributes: {
        joined: {
          default: false,
          parseHTML: (element) => element.hasAttribute("data-joined"),
          renderHTML: (attributes) => (attributes.joined ? { "data-joined": "" } : {}),
        },
      },
    },
  ],
});

// A function, not a static array, because OutlineBlock needs to know which tiddler hosts
// it (its bullets live in that tiddler's own `list` field) -- see outlineBlock.tsx.
export function wikitextExtensions(tiddlerTitle: string) {
  return [
    Indent,
    Quoteblock,
    DefinitionList,
    DefinitionTerm,
    DefinitionItem,
    Superscript,
    Subscript,
    Highlight,
    Entity,
    HtmlBlock,
    WidgetBlock,
    MacroCallBlock.configure({ tiddlerTitle }),
    TranscludeBlock,
    PragmaBlock,
    OutlineBlock.configure({ tiddlerTitle }),
    JoinedList,
    SoftBreak,
  ];
}
