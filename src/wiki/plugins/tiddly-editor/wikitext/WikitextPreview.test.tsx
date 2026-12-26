import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { TwWidget } from "../../lib/tw-widget";
import { LIBRARY_STATE, STYLE_CONFIG } from "../../tiddly-cite/config";
import { PreviewHost, WikitextPreview } from "./WikitextPreview";

type Tree = {
  type: string;
  attributes?: Record<string, unknown>;
  children?: Tree[];
}[];

type Made = {
  tree: Tree;
  variables?: Record<string, string>;
  parentWidget: unknown;
  widget: {
    destroy: () => void;
    refresh: () => void;
    dispatchEvent: (event: Record<string, unknown>) => boolean;
  };
};

const ROOT_WIDGET = {};

const stubTw = () => {
  const made: Made[] = [];
  (globalThis as unknown as { $tw: unknown }).$tw = {
    rootWidget: ROOT_WIDGET,
    wiki: {
      parseText: (_type: string, text: string) => ({
        tree: [{ type: "text", text }],
      }),
      makeWidget: (parser: { tree: Tree }, options: Pick<Made, "variables" | "parentWidget">) => {
        const widget = { render: vi.fn(), refresh: vi.fn(), destroy: vi.fn(), dispatchEvent: vi.fn() };
        made.push({ tree: parser.tree, variables: options.variables, parentWidget: options.parentWidget, widget });
        return widget;
      },
    },
  };
  return made;
};

afterEach(() => {
  cleanup();
  delete (globalThis as unknown as { $tw?: unknown }).$tw;
});

describe("WikitextPreview", () => {
  it("imports global procedures and macros, as the page does, so <<bibliography>> and core macros render", () => {
    const made = stubTw();
    render(<WikitextPreview text="<<bibliography>>" title="Paper draft" />);
    const [{ tree, variables }] = made;
    expect(tree[0]).toMatchObject({
      type: "importvariables",
      attributes: {
        filter: {
          type: "indirect",
          textReference: "$:/core/config/GlobalImportFilter",
        },
      },
      children: [{ type: "text", text: "<<bibliography>>" }],
    });
    expect(variables).toEqual({ currentTiddler: "Paper draft" });
  });

  it("hands messages to the widget it is shown in, which does not become its parent", () => {
    const made = stubTw();
    const host = {
      dispatchEvent: vi.fn(() => false),
      getVariable: (name: string) => ({ storyTiddler: "Open note", currentTiddler: "Shown note" })[name],
    };
    const { unmount } = render(
      <PreviewHost.Provider value={host as unknown as TwWidget}>
        <WikitextPreview text="[[Target]]" />
      </PreviewHost.Provider>,
    );
    const [{ parentWidget, variables, widget }] = made;
    expect(parentWidget).toBe(ROOT_WIDGET);
    expect(variables).toBeUndefined();

    widget.dispatchEvent({ type: "tm-navigate", navigateTo: "Target", navigateFromTitle: undefined });
    expect(host.dispatchEvent).toHaveBeenLastCalledWith({
      type: "tm-navigate",
      navigateTo: "Target",
      navigateFromTitle: "Open note",
      tiddlerTitle: "Shown note",
    });
    widget.dispatchEvent({ type: "tm-edit-tiddler", tiddlerTitle: "Inner note", navigateFromTitle: "Inner note" });
    expect(host.dispatchEvent).toHaveBeenLastCalledWith({
      type: "tm-edit-tiddler",
      tiddlerTitle: "Inner note",
      navigateFromTitle: "Inner note",
    });

    unmount();
    expect(widget.destroy).toHaveBeenCalledTimes(1);
  });

  it("passes a new citation style or library on to the widgets it drew, and no other change", () => {
    const made = stubTw();
    const listeners = new Set<(changes: Record<string, unknown>) => void>();
    Object.assign((globalThis as unknown as { $tw: { wiki: object } }).$tw.wiki, {
      addEventListener: (_type: string, listener: (changes: Record<string, unknown>) => void) =>
        listeners.add(listener),
      removeEventListener: (_type: string, listener: (changes: Record<string, unknown>) => void) =>
        listeners.delete(listener),
    });
    const { unmount } = render(<WikitextPreview text="<<bibliography>>" />);
    const change = (title: string) => listeners.forEach((listener) => listener({ [title]: {} }));
    const { refresh } = made[0].widget;

    change("Some note");
    expect(refresh).not.toHaveBeenCalled();
    change(STYLE_CONFIG);
    change(LIBRARY_STATE);
    expect(refresh).toHaveBeenCalledTimes(2);
    unmount();
    expect(listeners.size).toBe(0);
  });
});
