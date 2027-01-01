/**
 * Task-state action widgets for TiddlyWiki 5.
 * Built to `$:/plugins/tiddly-app-org/org.js` (module-type: widget).
 *
 *   <$action-settodo $tiddler=<<currentTiddler>> [$state="DONE"]/>  cycles, or sets $state
 *   <$action-cyclepriority $tiddler=<<currentTiddler>>/>            A → B → C → none
 *   <$tiddly-org-agenda/>, <$tiddly-org-today/>                     Agenda page, Home tile
 *
 * Also registers Cmd+K palette commands for the current tiddler.
 *   <$org-link link="id:…"/>                      opens the note an Org link names (org-link.ts)
 *   <$org-cookie [tiddler=…] [kind="/"|"%"] [empty="show"] [class=…]/>  progress cookie `[2/5]`
 */
// @ts-nocheck — TW widget prototype inheritance does not satisfy strict TypeScript.

declare const require: (path: string) => {
  widget: new (a?: unknown, b?: unknown) => unknown;
};
declare const exports: Record<string, unknown>;
declare const $tw: {
  browser?: boolean;
  wiki: Wiki;
  Tiddler: new (...args: unknown[]) => unknown;
  rootWidget: { dispatchEvent: (e: Record<string, unknown>) => void };
  utils: { nextTick: (run: () => void) => void };
};

import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

import { TodayTile } from "./today-tile";
import { AgendaTab } from "./todo-board-ui";
import { type PaletteCommand, registerPaletteCommands } from "../tiddly-cmdk/commands";
import { clearTaskPatch, DATE_HINT, dateOptions, hasTaskFields, keywordOptions } from "./org-commands";
import { orgViewCommands } from "./org-views";
import { DEADLINE_FIELD, type FieldPatch, type Fields, SCHEDULED_FIELD } from "./org-core";
import { cookieKind, formatCookie, progressFor } from "./cookies";
import { defineOrgLink } from "./org-link";
import { showTaskNotice } from "./task-notice";
import { nextPriorityPatch, nextTodoPatch, readTodoSequence, toFloating, TODO_KEYWORDS_CONFIG } from "./todo-actions";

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
  document: Document;
  actionTiddler?: string;
  actionState?: string;
}

const Widget = require("$:/core/modules/widgets/widget.js").widget;

/** Applies a patch; `undefined` values remove fields (TW's Tiddler constructor deletes them). */
const writePatch = (wiki: Wiki, title: string, patch: (fields: Fields) => FieldPatch): void => {
  const tiddler = wiki.getTiddler(title);
  if (!tiddler) return;
  wiki.addTiddler(new $tw.Tiddler(tiddler, patch(tiddler.fields)));
  showTaskNotice(title, tiddler.fields, patch === clearTaskPatch);
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
};

const defineAction = (invoke: (widget: ActionWidget) => void) => {
  function ActionWidgetCtor(this: ActionWidget, parseTreeNode: unknown, options: unknown) {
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
  ActionWidgetCtor.prototype.refresh = function (this: ActionWidget, changed: Record<string, boolean>) {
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

/** The last state removes the chips, which would drop keyboard focus to the page: hand it to More. */
const keepChipFocus = (doc: Document) => {
  const chip = doc.activeElement;
  if (!chip?.classList.contains("tiddly-org-chip")) return;
  const bar = chip.closest(".tc-tiddler-controls");
  // Queued behind the wiki's refresh, which was scheduled by the write.
  $tw.utils.nextTick(() => {
    if (!chip.isConnected) bar?.querySelector<HTMLElement>('[class*="more-tiddler-actions"]')?.focus();
  });
};

exports["action-settodo"] = defineAction((widget) => {
  const seq = readTodoSequence(widget.wiki.getTiddlerText(TODO_KEYWORDS_CONFIG));
  writePatch(widget.wiki, widget.actionTiddler!, (fields) =>
    nextTodoPatch(fields, seq, toFloating(new Date()), widget.actionState),
  );
  keepChipFocus(widget.document);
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
const reactWidget = (className: string, component: (props: { navigate: (title: string) => void }) => unknown) => {
  function ReactPageWidget(this: PageWidget, parseTreeNode: unknown, options: unknown) {
    this.initialise(parseTreeNode, options);
  }
  ReactPageWidget.prototype = new Widget(undefined, undefined);
  ReactPageWidget.prototype.render = function (this: PageWidget, parent: Element, nextSibling: Element | null) {
    this.parentDomNode = parent;
    const container = document.createElement("div");
    container.className = className;
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.agendaRoot = createRoot(container);
    const navigate = (title: string) => this.dispatchEvent({ type: "tm-navigate", navigateTo: title });
    this.agendaRoot.render(createElement(component, { navigate }));
  };
  ReactPageWidget.prototype.refresh = () => false;
  ReactPageWidget.prototype.onDestroy = function (this: PageWidget) {
    this.agendaRoot?.unmount();
    this.agendaRoot = null;
  };
  return ReactPageWidget;
};

exports["tiddly-org-agenda"] = reactWidget("tiddly-org-agenda", AgendaTab);
exports["tiddly-org-today"] = reactWidget("tiddly-org-today", TodayTile);
// ─── Cmd+K palette commands (tiddly-cmdk) ────────────────────────────────────

const readSeq = () => readTodoSequence($tw.wiki.getTiddlerText(TODO_KEYWORDS_CONFIG));

const dateCommand = (id: string, label: string, field: string) => ({
  id,
  label,
  keywords: "due date",
  placeholder: "When? next Friday, in two weeks, every Monday at 9…",
  emptyText: () => DATE_HINT,
  options: (title: string, query: string) => {
    const current = $tw.wiki.getTiddler(title)?.fields[field];
    return dateOptions(query, toFloating(new Date()), typeof current === "string" ? current : "");
  },
  run: (title: string, value?: string) => writePatch($tw.wiki, title, () => ({ [field]: value || undefined })),
});

// An .org note's headings hold its tasks. Emacs does not read a task on the note itself.
const isOrgNote = (title: string) => $tw.wiki.getTiddler(title)?.fields.type === "text/x-org";

if ($tw.browser) {
  const taskCommands: PaletteCommand[] = [
    {
      id: "org-set-state",
      label: "Set task state…",
      keywords: "todo to do done",
      placeholder: "Task state",
      options: (_title, query) => keywordOptions(readSeq(), query),
      run: (title, value) =>
        writePatch($tw.wiki, title, (fields) => nextTodoPatch(fields, readSeq(), toFloating(new Date()), value ?? "")),
    },
    {
      id: "org-cycle-priority",
      label: "Cycle priority",
      run: (title) => writePatch($tw.wiki, title, nextPriorityPatch),
    },
    dateCommand("org-schedule", "Schedule…", SCHEDULED_FIELD),
    dateCommand("org-deadline", "Set deadline…", DEADLINE_FIELD),
    {
      id: "org-clear-task",
      label: "Clear task",
      run: (title) => writePatch($tw.wiki, title, clearTaskPatch),
      // It shows while there is a task to remove, on an .org note too, such as one set before.
      hidden: (title) => !hasTaskFields($tw.wiki.getTiddler(title)?.fields ?? {}),
    },
  ];
  registerPaletteCommands($tw as unknown as Record<string, unknown>, [
    ...taskCommands.map((command) => ({ hidden: isOrgNote, ...command })),
    ...orgViewCommands,
  ]);
}

function OrgCookieWidget(parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
OrgCookieWidget.prototype = new Widget(undefined, undefined);
OrgCookieWidget.prototype.render = function (parent: Node, next: Node) {
  this.parentDomNode = parent;
  this.computeAttributes();
  const title = this.getAttribute("tiddler") ?? this.getVariable("currentTiddler") ?? "";
  this.cookieTitle = title;
  this.cookieChildren = this.wiki.filterTiddlers(
    "[field:outline-parent<org-cookie-parent>]",
    this.makeFakeWidgetWithVariables({ "org-cookie-parent": title }),
  );
  const text = this.wiki.getTiddlerText(title);
  const seq = readTodoSequence(this.wiki.getTiddlerText(TODO_KEYWORDS_CONFIG));
  const children = this.cookieChildren.map((child) => this.wiki.getTiddler(child)?.fields ?? {});
  const progress = progressFor(text, children, seq);
  if (progress.total === 0 && this.getAttribute("empty") !== "show") return;
  const kind = this.getAttribute("kind") ?? cookieKind(title, text);
  const span = this.document.createElement("span");
  span.className = ["tiddly-org-cookie", this.getAttribute("class")].filter(Boolean).join(" ");
  const cookie = formatCookie(progress, kind === "%" ? "%" : "/");
  if (this.getAttribute("words") === "yes") {
    span.setAttribute("title", `${progress.done} of ${progress.total} tasks done`);
    span.textContent = `${cookie.slice(1, -1)} done`;
  } else span.textContent = cookie;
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
exports["org-link"] = defineOrgLink(Widget);
