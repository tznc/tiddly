declare const require: TwRequire;
declare const exports: Record<string, unknown>;
declare const $tw: {
  browser?: boolean;
  Tiddler: new (...args: unknown[]) => unknown;
  wiki: Wiki;
  hooks?: { addHook(name: string, hook: (event: NavigateEvent) => NavigateEvent): void };
};

type NavigateEvent = { navigateTo?: string };

import React from "react";
import { createRoot, type Root } from "react-dom/client";

import { CALENDAR_VIEW_REQUESTED_EVENT, CalendarPage, type CalendarWikiAdapter, timeZone } from "./calendar";
import { CALENDAR_EVENT_TAG, CALENDAR_VIEW_TITLE, formatDayKeyLocal, parseCalendarEvent } from "./calendar-core";
import { EventNote } from "./event-note";
import { takeNewRequest } from "../lib/note-types";
import type { TwRequire } from "../lib/tw-widget";
import { anchorTag } from "../anchors";
import { type AgendaWiki, loadDeadlineWarnings } from "../tiddly-org/agenda-wiki";
import { REMINDERS_VIEW_TITLE } from "../tiddly-reminders/reminders-core";
import { readStore, writeStore } from "../tiddly-reminders/reminders-ui";

type Wiki = {
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  addTiddler(tiddler: unknown): void;
  getCreationFields(): Record<string, unknown>;
  getModificationFields(): Record<string, unknown>;
  deleteTiddler(title: string): void;
  relinkTiddler(from: string, to: string, options: Record<string, boolean>): void;
  allTitles(): string[];
  tiddlerExists(title: string): boolean;
  isShadowTiddler(title: string): boolean;
  filterTiddlers(filter: string, widgetCtx?: unknown): string[];
  makeTranscludeWidget(title: string, options: Record<string, unknown>): ViewWidget;
};

type ViewWidget = {
  render(parent: Element, nextSibling: Element | null): void;
  refresh(changes: Record<string, boolean>): boolean;
  destroy?(): void;
};

const VIEWS_TAG = anchorTag("calendar-views");
const VIEWS_FILTER = `[all[shadows+tiddlers]tag[${VIEWS_TAG}]!has[draft.of]]`;

let requestedView: string | null = null;

/** A link to a plugin's calendar view opens it in the Calendar page. A view someone wrote opens as a note, to edit it. */
const openViewInCalendar = (event: NavigateEvent): NavigateEvent => {
  const title = event?.navigateTo;
  if (!title || $tw.wiki.tiddlerExists(title) || !$tw.wiki.isShadowTiddler(title)) return event;
  if (!$tw.wiki.filterTiddlers(VIEWS_FILTER).includes(title)) return event;
  requestedView = title;
  event.navigateTo = CALENDAR_VIEW_TITLE;
  window.dispatchEvent(new CustomEvent(CALENDAR_VIEW_REQUESTED_EVENT));
  return event;
};

interface WidgetInstance {
  initialise(parseTreeNode: unknown, options: unknown): void;
  computeAttributes(): Record<string, boolean>;
  render(parent: Element, nextSibling: Element | null): void;
  execute(): void;
  refresh?(changedTiddlers: Record<string, boolean>): boolean;
  destroy?(): void;
  domNodes: Element[];
  parentDomNode?: Element | null;
  dispatchEvent(event: Record<string, unknown>): boolean;
  wiki: Wiki;
  /** Mounted calendar-views tabs, refreshed with this widget. */
  __views: Set<ViewWidget>;
  /** Every title the page has listed, so that losing one is seen. */
  __shown: Set<string>;
  /** The day and time zone of the last read. */
  __clock: string;
}

const Widget = require("$:/core/modules/widgets/widget.js").widget;

/** Only recognized custom event this widget's React tree listens for. */
const CALENDAR_CHANGED_EVENT = "tiddly-calendar:changed";
/** The Event kind in the New… menu sets this tiddler. */
const NEW_EVENT_TITLE = "$:/temp/tiddly-calendar/new";
/** An event note's Edit button names its event in this tiddler. */
const EDIT_EVENT_TITLE = "$:/temp/tiddly-calendar/edit";
const REQUEST_TITLES = [NEW_EVENT_TITLE, EDIT_EVENT_TITLE];
/** Plugins (also the reminders), settings and the tags that order the tabs. */
const SYSTEM_PREFIXES = ["$:/plugins/", "$:/config/", "$:/tags/"];

const clockNow = () => `${formatDayKeyLocal(new Date())} ${timeZone()}`;

/** Whether a change to `title` can change what the page shows. */
function affectsPage(self: WidgetInstance, title: string): boolean {
  if (REQUEST_TITLES.includes(title) || self.__shown.has(title)) return true;
  if (SYSTEM_PREFIXES.some((prefix) => title.startsWith(prefix))) return true;
  const fields = self.wiki.getTiddler(title)?.fields;
  if (!fields || fields["draft.of"]) return false;
  const tags = (fields.tags ?? []) as string[];
  return (
    Boolean(fields.deadline || fields["plugin-type"]) || [CALENDAR_EVENT_TAG, VIEWS_TAG].some((t) => tags.includes(t))
  );
}

function buildAdapter(self: WidgetInstance): CalendarWikiAdapter {
  const wiki = self.wiki;
  const shown = (titles: string[]) => {
    for (const title of titles) self.__shown.add(title);
    return titles;
  };
  return {
    listEventTitles: () => shown(wiki.filterTiddlers("[tag[CalendarEvent]!has[draft.of]sort[title]]", self)),
    listTitles: () => wiki.allTitles(),
    getFields: (title) => wiki.getTiddler(title)?.fields,
    tiddlerExists: (title) => wiki.tiddlerExists(title),
    saveTiddler: (title, fields, from = title) => {
      const previous = wiki.getTiddler(from);
      const base = previous ?? wiki.getCreationFields();
      wiki.addTiddler(new $tw.Tiddler(base, { title }, fields, wiki.getModificationFields()));
    },
    deleteTiddler: (title) => {
      if (wiki.tiddlerExists(title)) wiki.deleteTiddler(title);
    },
    relinkTiddler: (from, to) => wiki.relinkTiddler(from, to, { dontRenameInTags: true, dontRenameInLists: true }),
    navigate: (title) => {
      self.dispatchEvent({ type: "tm-navigate", navigateTo: title });
    },
    takeNewRequest: () => takeNewRequest(wiki, NEW_EVENT_TITLE),
    takeEditRequest: () => {
      const title = wiki.getTiddler(EDIT_EVENT_TITLE)?.fields.text;
      wiki.deleteTiddler(EDIT_EVENT_TITLE);
      return typeof title === "string" ? title : null;
    },
    listViews: () =>
      shown(wiki.filterTiddlers(VIEWS_FILTER, self)).map((title) => {
        const caption = wiki.getTiddler(title)?.fields.caption;
        return { title, caption: typeof caption === "string" && caption ? caption : title };
      }),
    takeRequestedView: () => {
      const view = requestedView;
      requestedView = null;
      return view;
    },
    mountView: (container, title) => {
      // Parented to this widget so tm-navigate and friends reach the story's navigator.
      const view = wiki.makeTranscludeWidget(title, { document, parentWidget: self, parseAsInline: false });
      view.render(container, null);
      self.__views.add(view);
      return () => {
        self.__views.delete(view);
        view.destroy?.();
        container.replaceChildren();
      };
    },
    remindersEnabled: () => wiki.getTiddler(REMINDERS_VIEW_TITLE) !== undefined,
    readReminders: readStore,
    writeReminders: writeStore,
    deadlineWarnings: (now) => {
      const entries = loadDeadlineWarnings(wiki as unknown as AgendaWiki, now);
      shown(entries.map((entry) => entry.title));
      return entries;
    },
  };
}

interface CalendarPageInstance extends WidgetInstance {
  __calendarRoot?: Root | null;
}

function CalendarPageWidget(this: CalendarPageInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
  this.__views = new Set();
  this.__shown = new Set();
  this.__clock = clockNow();
}
CalendarPageWidget.prototype = new Widget(undefined, undefined);

CalendarPageWidget.prototype.render = function (
  this: CalendarPageInstance,
  parent: Element,
  nextSibling: Element | null,
) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const container = document.createElement("div");
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  const root: Root = createRoot(container);
  this.__calendarRoot = root;
  root.render(React.createElement(CalendarPage, { wiki: buildAdapter(this) }));
};

CalendarPageWidget.prototype.execute = function () {};

CalendarPageWidget.prototype.refresh = function (this: CalendarPageInstance, changedTiddlers: Record<string, boolean>) {
  const changed = Object.keys(changedTiddlers).filter(
    (title) => REQUEST_TITLES.includes(title) || (!title.startsWith("$:/temp/") && !title.startsWith("$:/state/")),
  );
  const clock = clockNow();
  // After midnight the day names and what is overdue change with the next write of any kind.
  const significant =
    changed.some((title) => affectsPage(this, title)) || (changed.length > 0 && clock !== this.__clock);
  for (const view of this.__views) view.refresh(changedTiddlers);
  if (significant && typeof window !== "undefined") {
    this.__clock = clock;
    window.dispatchEvent(new CustomEvent(CALENDAR_CHANGED_EVENT));
  }
  return false;
};

CalendarPageWidget.prototype.onDestroy = function (this: CalendarPageInstance) {
  this.__calendarRoot?.unmount?.();
  this.__calendarRoot = null;
};

interface CalendarEventInstance extends WidgetInstance {
  getVariable(name: string): string;
  __eventTitle: string;
  __eventRoot?: Root | null;
}

function CalendarEventWidget(this: CalendarEventInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
CalendarEventWidget.prototype = new Widget(undefined, undefined);

CalendarEventWidget.prototype.render = function (
  this: CalendarEventInstance,
  parent: Element,
  nextSibling: Element | null,
) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const container = document.createElement("div");
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  this.__eventRoot = createRoot(container);
  this.refresh!({ [this.__eventTitle]: true });
};

CalendarEventWidget.prototype.execute = function (this: CalendarEventInstance) {
  this.__eventTitle = this.getVariable("currentTiddler");
};

CalendarEventWidget.prototype.refresh = function (
  this: CalendarEventInstance,
  changedTiddlers: Record<string, boolean>,
) {
  const title = this.__eventTitle;
  if (!changedTiddlers[title]) return false;
  const event = parseCalendarEvent(title, this.wiki.getTiddler(title)?.fields ?? {});
  const edit = () => {
    this.wiki.addTiddler(new $tw.Tiddler({ title: EDIT_EVENT_TITLE, text: title }));
    this.dispatchEvent({ type: "tm-navigate", navigateTo: CALENDAR_VIEW_TITLE });
  };
  this.__eventRoot?.render(event && React.createElement(EventNote, { event, onEdit: edit }));
  return false;
};

CalendarEventWidget.prototype.onDestroy = function (this: CalendarEventInstance) {
  this.__eventRoot?.unmount();
  this.__eventRoot = null;
};

if (typeof $tw !== "undefined" && $tw.browser) {
  exports["tiddly-calendar-event"] = CalendarEventWidget;
  exports["tiddly-calendar-page"] = CalendarPageWidget;
  $tw.hooks?.addHook("th-navigating", openViewInCalendar);
}
