import {
  Quoteblock,
  DefinitionList,
  DefinitionTerm,
  DefinitionItem,
  Superscript,
  Subscript,
  Highlight,
} from "./nodes/structural";
import { HtmlBlock } from "./nodes/htmlBlock";
import { WidgetBlock } from "./nodes/widgetBlock";
import { MacroCallBlock } from "./nodes/macroCallBlock";
import { TranscludeBlock } from "./nodes/transcludeBlock";
import { PragmaBlock } from "./nodes/pragmaBlock";
import { OutlineBlock } from "./nodes/outlineBlock";
import { Indent } from "./nodes/indent";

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
    HtmlBlock,
    WidgetBlock,
    MacroCallBlock.configure({ tiddlerTitle }),
    TranscludeBlock,
    PragmaBlock,
    OutlineBlock.configure({ tiddlerTitle }),
  ];
}
