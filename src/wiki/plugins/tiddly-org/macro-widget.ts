/**
 * `org-macro` widget, made by `macro-rule.ts` for `{{{name(args)}}}`: looks up the macro for the
 * current tiddler (its `macros` field, then global `$:/tags/Macro/Org` tiddlers), puts the
 * arguments in for `$1`…`$n`, and renders the result as wikitext. Expansion stops at a nesting
 * depth of 20, and after 1000 calls under one outermost macro. A tiddler that does not define the
 * name gets core's filtered transclusion.
 * `org-macro-value` renders the dynamic values of the built-in library (`macros/tiddlers`).
 * Built to `$:/plugins/tiddly-app-org/macro-widget.js` (module-type: widget).
 */
import type { TwRequire } from "../lib/tw-widget";
import { counterAt, inheritedField, isEvalMacro, strftimeToTw } from "./macro-library";
import { MAX_MACRO_CALLS, MAX_MACRO_DEPTH, type MacroWiki, resolveOrgMacro, substituteMacroArgs } from "./macros-core";

declare const require: TwRequire;
declare const exports: Record<string, unknown>;
declare const $tw: { utils: { formatDateString(date: Date, template: string): string } };

interface ParseNode {
  type: string;
  start?: number;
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
  /** On an outermost widget: the macro calls under it in this render or refresh. */
  private calls = 0;

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    this.renderChildren(parent, nextSibling);
  }

  private resolve(): string | undefined {
    return resolveOrgMacro(this.wiki as OrgWiki, this.getAttribute("name", ""), this.getVariable("currentTiddler"));
  }

  /** The org-macro widgets above this one, nearest first. */
  private ancestors(): OrgMacroWidget[] {
    const found: OrgMacroWidget[] = [];
    for (let w = this.parentWidget; w; w = w.parentWidget as typeof w)
      if (w.parseTreeNode?.type === "org-macro") found.push(w as OrgMacroWidget);
    return found;
  }

  execute(): void {
    this.replacement = this.resolve();
    if (this.replacement === undefined) {
      this.makeChildWidgets(this.parseTreeNode.children);
      return;
    }
    const name = this.getAttribute("name", "");
    const error = (reason: string) => `<span class="tc-error">Org macro ${name}: ${reason}</span>`;
    const above = this.ancestors();
    // The depth limit alone does not stop a macro that calls itself twice: 2^20 expansions.
    const outer = above.at(-1) ?? this;
    outer.calls = above.length ? outer.calls + 1 : 1;
    // Say so once: a wall of errors would stall the window too.
    if (outer.calls > MAX_MACRO_CALLS + 1) return this.makeChildWidgets([]);
    const text =
      outer.calls > MAX_MACRO_CALLS
        ? error(`more than ${MAX_MACRO_CALLS} macro calls`)
        : above.length >= MAX_MACRO_DEPTH
          ? error(`nesting deeper than ${MAX_MACRO_DEPTH}`)
          : isEvalMacro(this.replacement)
            ? `<span class="tiddly-org-macro-unsupported" title="Org (eval …) macros run Emacs Lisp">${name}: (eval …) not supported</span>`
            : substituteMacroArgs(this.replacement, JSON.parse(this.getAttribute("args", "[]")) as string[]);
    const { tree } = (this.wiki as OrgWiki).parseText("text/vnd.tiddlywiki", text, {
      parseAsInline: !this.parseTreeNode.isBlock,
    });
    this.makeChildWidgets(tree);
  }

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    this.calls = 0;
    if (Object.keys(this.computeAttributes()).length > 0 || this.resolve() !== this.replacement) {
      this.refreshSelf();
      return true;
    }
    return this.refreshChildren(changedTiddlers);
  }
}

exports["org-macro"] = OrgMacroWidget;

const DEFAULT_FORMAT: Record<string, string> = { now: "0hh:0mm", created: "DDth MMM YYYY", modified: "DDth MMM YYYY" };

/** `<$org-macro-value kind="now|created|modified|property|keyword|counter" [format] [name] [target]/>` */
class OrgMacroValueWidget extends BaseWidget {
  declare parentWidget?: { parseTreeNode?: ParseNode; parentWidget?: unknown };
  declare document: Document;
  private value = "";

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.value = this.compute();
    const node = this.document.createTextNode(this.value);
    parent.insertBefore(node, nextSibling);
    this.domNodes.push(node);
  }

  private compute(): string {
    const wiki = this.wiki as MacroWiki;
    const fields = (title: string) => wiki.getTiddler(title)?.fields;
    const title = this.getVariable("currentTiddler");
    const kind = this.getAttribute("kind", "");
    const name = this.getAttribute("name", "");
    if (kind in DEFAULT_FORMAT) {
      const date = kind === "now" ? new Date() : fields(title)?.[kind];
      const format = strftimeToTw(this.getAttribute("format", ""), DEFAULT_FORMAT[kind]);
      // Duck-typed: in Node, TW modules run in their own realm, so `instanceof Date` fails.
      return typeof (date as Date | undefined)?.getTime === "function"
        ? $tw.utils.formatDateString(date as Date, format)
        : "";
    }
    if (kind === "property") return inheritedField(fields, this.getAttribute("target", "") || title, name);
    if (kind === "keyword") return String(fields(title)?.[name] ?? "");
    if (kind === "counter") return counterAt(String(fields(title)?.text ?? ""), this.callStart());
    return "";
  }

  /** Source position of the enclosing `{{{n…}}}` call, which orders the counters. */
  private callStart(): number {
    for (let w = this.parentWidget; w; w = w.parentWidget as typeof w)
      if (w.parseTreeNode?.type === "org-macro") return w.parseTreeNode.start ?? 0;
    return 0;
  }

  refresh(): boolean {
    if (Object.keys(this.computeAttributes()).length === 0 && this.compute() === this.value) return false;
    this.refreshSelf();
    return true;
  }
}

exports["org-macro-value"] = OrgMacroValueWidget;
