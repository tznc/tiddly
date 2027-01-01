/**
 * All view widget and navigation hooks for TiddlyWiki 5.
 * Built to `$:/plugins/tiddly-app-all/all.js` (module-type: widget).
 */
// @ts-nocheck — TW widget prototype inheritance does not satisfy strict TypeScript.

declare const require: (path: string) => {
  widget: new (a?: unknown, b?: unknown) => unknown;
};
declare const exports: Record<string, unknown>;
declare const $tw: {
  browser?: boolean;
  Tiddler: new (...args: unknown[]) => unknown;
  hooks?: {
    addHook: (name: string, fn: (event: Record<string, unknown>) => Record<string, unknown>) => void;
  };
  wiki?: {
    addTiddler(tiddler: unknown): void;
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerList(title: string, field?: string): string[];
  };
};

import React from "react";
import { createRoot, type Root } from "react-dom/client";

import { AllListPage } from "./all-view";
import { ALL_VIEW_TITLE } from "./all-core";
import { PreviewHost } from "../tiddly-editor/wikitext/WikitextPreview";

type Wiki = {
  addTiddler(tiddler: unknown): void;
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  getTiddlerList(title: string, field?: string): string[];
};

interface WidgetInstance {
  initialise(parseTreeNode: unknown, options: unknown): void;
  computeAttributes(): Record<string, boolean>;
  render(parent: Element, nextSibling: Element | null): void;
  execute(): void;
  domNodes: Element[];
  parentDomNode?: Element | null;
  wiki: Wiki;
  dispatchEvent(event: Record<string, unknown>): void;
}

interface AllManager extends WidgetInstance {
  __root?: Root | null;
  __version: number;
}

const Widget = require("$:/core/modules/widgets/widget.js").widget;

function removeTitleFromStoryList(wiki: Wiki, storyTitle: string, title: string): void {
  const storyList = wiki.getTiddlerList(storyTitle);
  const next: string[] = [];
  let changed = false;
  for (const t of storyList) {
    if (t === title) {
      changed = true;
      continue;
    }
    next.push(t);
  }
  if (!changed) return;
  const storyTiddler = wiki.getTiddler(storyTitle);
  wiki.addTiddler(new $tw.Tiddler({ title: storyTitle }, storyTiddler, { list: next }));
}

function AllManagerWidget(this: AllManager, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
AllManagerWidget.prototype = new Widget(undefined, undefined);

AllManagerWidget.prototype.renderPage = function (this: AllManager) {
  const self = this;
  this.__root?.render(
    React.createElement(
      PreviewHost.Provider,
      { value: this },
      React.createElement(AllListPage, {
        navigate: (title: string) => self.dispatchEvent({ type: "tm-navigate", navigateTo: title }),
        version: this.__version,
      }),
    ),
  );
};

AllManagerWidget.prototype.render = function (this: AllManager, parent, nextSibling) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const container = document.createElement("div");
  container.className = "tiddly-all-manager";
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  this.__version = 0;
  this.__root = createRoot(container);
  this.renderPage();
};

AllManagerWidget.prototype.execute = function () {};

AllManagerWidget.prototype.refresh = function (this: AllManager, changedTiddlers: Record<string, boolean>) {
  const significant = Object.keys(changedTiddlers).some(
    (title) => !title.startsWith("$:/temp/") && !title.startsWith("$:/state/"),
  );
  if (significant && this.__root) {
    this.__version += 1;
    this.renderPage();
  }
  return false;
};

AllManagerWidget.prototype.onDestroy = function (this: AllManager) {
  this.__root?.unmount?.();
  this.__root = null;
};

if (typeof $tw !== "undefined" && $tw.browser) {
  exports["tiddly-all-manager"] = AllManagerWidget;
  if ($tw.hooks) {
    $tw.hooks.addHook("th-navigating", function (event) {
      if (!event || !event.navigateTo) {
        return event;
      }
      removeTitleFromStoryList($tw.wiki, "$:/StoryList", ALL_VIEW_TITLE);
      return event;
    });
  }
}
