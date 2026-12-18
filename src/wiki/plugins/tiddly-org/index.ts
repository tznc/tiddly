/**
 * Task-state action widgets for TiddlyWiki 5.
 * Built to `$:/plugins/tiddly-org/org.js` (module-type: widget).
 *
 *   <$action-settodo $tiddler=<<currentTiddler>> [$state="DONE"]/>  cycles, or sets $state
 *   <$action-cyclepriority $tiddler=<<currentTiddler>>/>            A → B → C → none
 *   <$org-cookie [tiddler=…] [kind="/"|"%"] [empty="show"] [class=…]/>  progress cookie `[2/5]`
 */
// @ts-nocheck — TW widget prototype inheritance does not satisfy strict TypeScript.

declare const require: (path: string) => {
  widget: new (a?: unknown, b?: unknown) => unknown;
};
declare const exports: Record<string, unknown>;
declare const $tw: {
  Tiddler: new (...args: unknown[]) => unknown;
  rootWidget: { dispatchEvent: (e: Record<string, unknown>) => void };
};

import { cookieKind, formatCookie, progressFor } from "./cookies";
import type { FieldPatch, Fields } from "./org-core";
import {
  nextPriorityPatch,
  nextTodoPatch,
  readTodoSequence,
  toFloating,
  TODO_KEYWORDS_CONFIG,
} from "./todo-actions";

type Wiki = {
  getTiddler(title: string): { fields: Fields } | undefined;
  getTiddlerText(title: string): string | undefined;
  addTiddler(tiddler: unknown): void;
};

interface ActionWidget {
  initialise(parseTreeNode: unknown, options: unknown): void;
  computeAttributes(): Record<string, boolean>;
  getAttribute(name: string, defaultText?: string): string | undefined;
  refreshSelf(): void;
  refreshChildren(changed: Record<string, boolean>): boolean;
  wiki: Wiki;
  actionTiddler?: string;
  actionState?: string;
}

const Widget = require("$:/core/modules/widgets/widget.js").widget;

/** Applies a patch; `undefined` values remove fields (TW's Tiddler constructor deletes them). */
const writePatch = (
  wiki: Wiki,
  title: string,
  patch: (fields: Fields) => FieldPatch,
): void => {
  const tiddler = wiki.getTiddler(title);
  if (!tiddler) return;
  wiki.addTiddler(new $tw.Tiddler(tiddler, patch(tiddler.fields)));
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
};

const defineAction = (invoke: (widget: ActionWidget) => void) => {
  function ActionWidgetCtor(
    this: ActionWidget,
    parseTreeNode: unknown,
    options: unknown,
  ) {
    this.initialise(parseTreeNode, options);
  }
  ActionWidgetCtor.prototype = new Widget(undefined, undefined);
  ActionWidgetCtor.prototype.render = function (this: ActionWidget) {
    this.computeAttributes();
    this.execute();
  };
  ActionWidgetCtor.prototype.execute = function (this: ActionWidget) {
    this.actionTiddler = this.getAttribute("$tiddler");
    this.actionState = this.getAttribute("$state");
  };
  ActionWidgetCtor.prototype.refresh = function (
    this: ActionWidget,
    changed: Record<string, boolean>,
  ) {
    const changedAttributes = this.computeAttributes();
    if (changedAttributes.$tiddler || changedAttributes.$state) {
      this.refreshSelf();
      return true;
    }
    return this.refreshChildren(changed);
  };
  ActionWidgetCtor.prototype.invokeAction = function (this: ActionWidget) {
    if (this.actionTiddler) invoke(this);
    return true;
  };
  return ActionWidgetCtor;
};

exports["action-settodo"] = defineAction((widget) => {
  const seq = readTodoSequence(
    widget.wiki.getTiddlerText(TODO_KEYWORDS_CONFIG),
  );
  writePatch(widget.wiki, widget.actionTiddler!, (fields) =>
    nextTodoPatch(fields, seq, toFloating(new Date()), widget.actionState),
  );
});

exports["action-cyclepriority"] = defineAction((widget) => {
  writePatch(widget.wiki, widget.actionTiddler!, nextPriorityPatch);
});

function OrgCookieWidget(parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
OrgCookieWidget.prototype = new Widget(undefined, undefined);
OrgCookieWidget.prototype.render = function (parent: Node, next: Node) {
  this.parentDomNode = parent;
  this.computeAttributes();
  const title =
    this.getAttribute("tiddler") ?? this.getVariable("currentTiddler") ?? "";
  this.cookieTitle = title;
  this.cookieChildren = this.wiki.filterTiddlers(
    "[field:outline-parent<org-cookie-parent>]",
    this.makeFakeWidgetWithVariables({ "org-cookie-parent": title }),
  );
  const text = this.wiki.getTiddlerText(title);
  const seq = readTodoSequence(this.wiki.getTiddlerText(TODO_KEYWORDS_CONFIG));
  const children = this.cookieChildren.map(
    (child) => this.wiki.getTiddler(child)?.fields ?? {},
  );
  const progress = progressFor(text, children, seq);
  if (progress.total === 0 && this.getAttribute("empty") !== "show") return;
  const kind = this.getAttribute("kind") ?? cookieKind(title, text);
  const span = this.document.createElement("span");
  span.className = ["tiddly-org-cookie", this.getAttribute("class")]
    .filter(Boolean)
    .join(" ");
  span.textContent = formatCookie(progress, kind === "%" ? "%" : "/");
  parent.insertBefore(span, next);
  this.domNodes.push(span);
};
OrgCookieWidget.prototype.refresh = function (changed: object) {
  const attributesChanged = Object.keys(this.computeAttributes()).length > 0;
  const affected = Object.keys(changed).some(
    (title) =>
      title === this.cookieTitle ||
      title === TODO_KEYWORDS_CONFIG ||
      this.cookieChildren.includes(title) ||
      this.wiki.getTiddler(title)?.fields["outline-parent"] === this.cookieTitle,
  );
  if (!attributesChanged && !affected) return false;
  this.refreshSelf();
  return true;
};

exports["org-cookie"] = OrgCookieWidget;
