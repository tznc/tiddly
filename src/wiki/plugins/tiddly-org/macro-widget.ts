/**
 * `org-macro` widget, made by `macro-rule.ts` for `{{{name(args)}}}`: looks up the macro for the
 * current tiddler (its `macros` field, then global `$:/tags/Macro/Org` tiddlers), puts the
 * arguments in for `$1`…`$n`, and renders the result as wikitext. Expansion stops at a nesting
 * depth of 20. A tiddler that does not define the name gets core's filtered transclusion.
 * Built to `$:/plugins/tiddly-org/macro-widget.js` (module-type: widget).
 */
import type { TwRequire } from "../lib/tw-widget";
import { MAX_MACRO_DEPTH, type MacroWiki, resolveOrgMacro, substituteMacroArgs } from "./macros-core";

declare const require: TwRequire;
declare const exports: Record<string, unknown>;

interface ParseNode {
  type: string;
  isBlock?: boolean;
  children?: ParseNode[];
}

type OrgWiki = MacroWiki & {
  parseText(type: string, text: string, options: object): { tree: ParseNode[] };
};

const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

class OrgMacroWidget extends BaseWidget {
  declare parseTreeNode: ParseNode;
  declare parentWidget?: { parseTreeNode?: ParseNode; parentWidget?: unknown };
  declare makeChildWidgets: (nodes?: ParseNode[]) => void;
  declare renderChildren: (parent: Element, nextSibling: Element | null) => void;
  declare refreshChildren: (changed: Record<string, boolean>) => boolean;
  private replacement: string | undefined;

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    this.renderChildren(parent, nextSibling);
  }

  private resolve(): string | undefined {
    return resolveOrgMacro(this.wiki as OrgWiki, this.getAttribute("name", ""), this.getVariable("currentTiddler"));
  }

  private depth(): number {
    let depth = 0;
    for (let w = this.parentWidget; w; w = w.parentWidget as typeof w)
      if (w.parseTreeNode?.type === "org-macro") depth++;
    return depth;
  }

  execute(): void {
    this.replacement = this.resolve();
    if (this.replacement === undefined) {
      this.makeChildWidgets(this.parseTreeNode.children);
      return;
    }
    const text =
      this.depth() >= MAX_MACRO_DEPTH
        ? `<span class="tc-error">Org macro ${this.getAttribute("name", "")}: nesting deeper than ${MAX_MACRO_DEPTH}</span>`
        : substituteMacroArgs(this.replacement, JSON.parse(this.getAttribute("args", "[]")) as string[]);
    const { tree } = (this.wiki as OrgWiki).parseText("text/vnd.tiddlywiki", text, {
      parseAsInline: !this.parseTreeNode.isBlock,
    });
    this.makeChildWidgets(tree);
  }

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    if (Object.keys(this.computeAttributes()).length > 0 || this.resolve() !== this.replacement) {
      this.refreshSelf();
      return true;
    }
    return this.refreshChildren(changedTiddlers);
  }
}

exports["org-macro"] = OrgMacroWidget;
