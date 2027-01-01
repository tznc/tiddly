/**
 * Reminders manager widget + "Remind me" toolbar action for TiddlyWiki 5.
 * Built to `$:/plugins/tiddly-app-reminders/reminders.js` (module-type: widget).
 */
// @ts-nocheck — TW widget prototype inheritance does not satisfy strict TypeScript.
declare const require: (path: string) => { widget: new (a?: unknown, b?: unknown) => unknown };
declare const exports: Record<string, unknown>;
declare const $tw: {
  browser?: boolean;
  hooks?: {
    addHook: (name: string, fn: (event: Record<string, unknown>) => Record<string, unknown>) => void;
  };
  wiki?: {
    addTiddler(tiddler: unknown): void;
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerList(title: string, field?: string): string[];
  };
  Tiddler: new (...args: unknown[]) => unknown;
};

import React from "react";
import { createRoot, type Root } from "react-dom/client";

import { showNotice } from "../lib/notice";
import { QUICK_PRESETS, REMINDERS_STORE_TITLE, REMINDERS_VIEW_TITLE, removeReminder } from "./reminders-core";
import {
  createReminder,
  defaultEditorState,
  readStore,
  REMINDERS_CHANGED_EVENT,
  RemindersPage,
  ScheduleEditorDialog,
  writeStore,
} from "./reminders-ui";

const Widget = require("$:/core/modules/widgets/widget.js").widget;

interface WidgetInstance {
  initialise(parseTreeNode: unknown, options: unknown): void;
  computeAttributes(): Record<string, boolean>;
  getAttribute(name: string, defaultText?: string): string | undefined;
  refreshChildren(changedTiddlers: Record<string, boolean>): boolean;
  refreshSelf(): void;
  refresh?(changedTiddlers: Record<string, boolean>): boolean;
  render(parent: Element, nextSibling: Element | null): void;
  execute(): void;
  domNodes: Element[];
  parentDomNode?: Element | null;
  invokeAction(triggeringWidget: unknown, event: unknown): boolean;
  dispatchEvent(event: Record<string, unknown>): void;
  __remindersRoot?: Root | null;
}

function RemindersManagerWidget(this: WidgetInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
RemindersManagerWidget.prototype = new Widget(undefined, undefined);

RemindersManagerWidget.prototype.render = function (
  this: WidgetInstance,
  parent: Element,
  nextSibling: Element | null,
) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const container = document.createElement("div");
  container.className = "tiddly-reminders-manager";
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  const root = createRoot(container);
  this.__remindersRoot = root;
  const navigate = (title: string) => this.dispatchEvent({ type: "tm-navigate", navigateTo: title });
  root.render(React.createElement(RemindersPage, { navigate }));
};

RemindersManagerWidget.prototype.execute = function () {};
RemindersManagerWidget.prototype.refresh = function (changedTiddlers: Record<string, boolean>) {
  const linkChanged = Object.values(readStore().items).some((r) => changedTiddlers[r.linkedTiddler ?? ""]);
  if (changedTiddlers[REMINDERS_STORE_TITLE] || linkChanged) {
    window.dispatchEvent(new CustomEvent(REMINDERS_CHANGED_EVENT));
  }
  return false;
};
RemindersManagerWidget.prototype.onDestroy = function (this: WidgetInstance) {
  this.__remindersRoot?.unmount?.();
  this.__remindersRoot = null;
};

interface CreateReminderAttrs {
  actionTiddler?: string;
}

function CreateReminderWidget(this: WidgetInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
CreateReminderWidget.prototype = new Widget(undefined, undefined);

CreateReminderWidget.prototype.render = function (this: WidgetInstance, parent: Element, _nextSibling: Element | null) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
};

CreateReminderWidget.prototype.execute = function (this: WidgetInstance & CreateReminderAttrs) {
  this.actionTiddler = this.getAttribute("$tiddler");
};

CreateReminderWidget.prototype.refresh = function (this: WidgetInstance, changedTiddlers: Record<string, boolean>) {
  const changedAttributes = this.computeAttributes();
  if (changedAttributes.$tiddler) {
    this.refreshSelf();
    return true;
  }
  return this.refreshChildren(changedTiddlers);
};

CreateReminderWidget.prototype.invokeAction = function (this: WidgetInstance & CreateReminderAttrs) {
  const title = this.actionTiddler;
  if (!title) return true;
  const tomorrowMorning = QUICK_PRESETS.find((preset) => preset.id === "tomorrow")!;
  const schedule = tomorrowMorning.build(new Date());
  const id = createReminder(`Follow up: ${title}`, schedule, title);
  const time = new Date(schedule.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const undo = () => writeStore(removeReminder(readStore(), id));
  showNotice({ text: `Reminder set for tomorrow, ${time}`, action: { label: "Undo", run: undo } });
  return true;
};

function NewReminderWidget(this: WidgetInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
NewReminderWidget.prototype = new Widget(undefined, undefined);

NewReminderWidget.prototype.render = CreateReminderWidget.prototype.render;

// The dialog has its own root, so it opens over whatever page is shown.
NewReminderWidget.prototype.invokeAction = function () {
  const openForm = document.querySelector('[data-tiddly-part="reminders:form"]');
  if (openForm) {
    // The command menu holds the focus until it closes, just after this.
    setTimeout(() => openForm.querySelector("input")?.focus());
    return true;
  }
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const close = () => {
    root.unmount();
    container.remove();
    // The menu item that had the focus is gone.
    document.querySelector<HTMLElement>('[data-tiddly-part="header:new"]')?.focus();
  };
  root.render(
    React.createElement(ScheduleEditorDialog, {
      open: true,
      title: "New reminder",
      initial: defaultEditorState(),
      onCancel: close,
      onSave: (text, schedule) => {
        createReminder(text, schedule);
        close();
      },
    }),
  );
  return true;
};

function removeTitleFromStoryList(storyTitle: string, title: string): void {
  const wiki = $tw.wiki!;
  const storyList = wiki.getTiddlerList(storyTitle);
  const next = storyList.filter((t) => t !== title);
  if (next.length === storyList.length) return;
  const storyTiddler = wiki.getTiddler(storyTitle);
  wiki.addTiddler(new $tw.Tiddler({ title: storyTitle }, storyTiddler, { list: next }));
}

if (typeof $tw !== "undefined" && $tw.browser) {
  exports["tiddly-reminders-manager"] = RemindersManagerWidget;
  exports["action-createreminder"] = CreateReminderWidget;
  exports["action-new-reminder"] = NewReminderWidget;
  if ($tw.hooks) {
    $tw.hooks.addHook("th-navigating", function (event) {
      if (!event || !event.navigateTo || event.navigateTo === REMINDERS_VIEW_TITLE) {
        return event;
      }
      removeTitleFromStoryList("$:/StoryList", REMINDERS_VIEW_TITLE);
      return event;
    });
  }
}
