/**
 * Task-state action widgets for TiddlyWiki 5.
 * Built to `$:/plugins/tiddly-org/org.js` (module-type: widget).
 *
 *   <$action-settodo $tiddler=<<currentTiddler>> [$state="DONE"]/>  cycles, or sets $state
 *   <$action-cyclepriority $tiddler=<<currentTiddler>>/>            A → B → C → none
 *   <$tiddly-org-agenda/>, <$tiddly-org-today/>                     Agenda page, Home tile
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

import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

import { TodayTile } from "./today-tile";
import { AgendaTab } from "./todo-board-ui";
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

// ─── React pages: the Agenda page and the Home "Today" tile ────────────────

interface PageWidget extends ActionWidget {
  domNodes: Element[];
  parentDomNode?: Element | null;
  dispatchEvent(event: Record<string, unknown>): void;
  agendaRoot?: Root | null;
}

/** A widget that mounts a React component taking `navigate`; it subscribes to wiki changes itself. */
const reactWidget = (
  className: string,
  component: (props: { navigate: (title: string) => void }) => unknown,
) => {
  function ReactPageWidget(
    this: PageWidget,
    parseTreeNode: unknown,
    options: unknown,
  ) {
    this.initialise(parseTreeNode, options);
  }
  ReactPageWidget.prototype = new Widget(undefined, undefined);
  ReactPageWidget.prototype.render = function (
    this: PageWidget,
    parent: Element,
    nextSibling: Element | null,
  ) {
    this.parentDomNode = parent;
    const container = document.createElement("div");
    container.className = className;
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.agendaRoot = createRoot(container);
    const navigate = (title: string) =>
      this.dispatchEvent({ type: "tm-navigate", navigateTo: title });
    this.agendaRoot.render(createElement(component, { navigate }));
  };
  ReactPageWidget.prototype.refresh = () => false;
  ReactPageWidget.prototype.destroy = function (this: PageWidget) {
    this.agendaRoot?.unmount();
    this.agendaRoot = null;
  };
  return ReactPageWidget;
};

exports["tiddly-org-agenda"] = reactWidget("tiddly-org-agenda", AgendaTab);
exports["tiddly-org-today"] = reactWidget("tiddly-org-today", TodayTile);
