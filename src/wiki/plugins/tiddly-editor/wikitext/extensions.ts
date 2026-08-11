import { Quoteblock, DefinitionList, DefinitionTerm, DefinitionItem, Superscript, Subscript, Highlight } from "./nodes/structural";
import { HtmlBlock } from "./nodes/htmlBlock";
import { WidgetBlock } from "./nodes/widgetBlock";
import { MacroCallBlock } from "./nodes/macroCallBlock";
import { TranscludeBlock } from "./nodes/transcludeBlock";
import { PragmaBlock } from "./nodes/pragmaBlock";

export const wikitextExtensions = [
  Quoteblock,
  DefinitionList,
  DefinitionTerm,
  DefinitionItem,
  Superscript,
  Subscript,
  Highlight,
  HtmlBlock,
  WidgetBlock,
  MacroCallBlock,
  TranscludeBlock,
  PragmaBlock,
];
