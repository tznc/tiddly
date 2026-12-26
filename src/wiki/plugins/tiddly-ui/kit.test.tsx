import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { installNotice } from "../components/notice";
import * as kit from "./kit";

describe("tiddly-ui kit", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("exports React, the mount helper and every form and layout component", () => {
    for (const name of [
      "React",
      "h",
      "mount",
      "cn",
      "Badge",
      "Button",
      "Card",
      "CardContent",
      "CardHeader",
      "Dialog",
      "DialogContent",
      "DialogDescription",
      "DialogFooter",
      "DialogHeader",
      "DialogTitle",
      "Field",
      "FieldDescription",
      "FieldError",
      "FieldGroup",
      "FieldLabel",
      "FieldLegend",
      "FieldSet",
      "Input",
      "Label",
      "NativeSelect",
      "NativeSelectOption",
      "Popover",
      "PopoverContent",
      "PopoverTrigger",
      "Progress",
      "Spinner",
      "Switch",
      "Tabs",
      "TabsTrigger",
      "Textarea",
      "Tooltip",
      "TooltipContent",
      "TooltipProvider",
      "TooltipTrigger",
    ]) {
      expect(kit, name).toHaveProperty(name);
    }
  });

  it("mounts an element into a widget's DOM node and unmounts it", () => {
    const node = document.createElement("div");
    document.body.append(node);
    const onClick = vi.fn();
    let unmount = () => {};
    act(() => {
      unmount = kit.mount(node, kit.h(kit.Button, { onClick }, "Save"));
    });
    const button = node.querySelector("button");
    expect(button?.textContent).toBe("Save");
    act(() => button?.click());
    expect(onClick).toHaveBeenCalledOnce();
    act(() => unmount());
    expect(node.innerHTML).toBe("");
  });

  it("re-renders in place when mounted again on the same node", () => {
    const node = document.createElement("div");
    act(() => {
      kit.mount(node, kit.h(kit.Badge, null, "one"));
    });
    act(() => {
      kit.mount(node, kit.h(kit.Badge, null, "two"));
    });
    expect(node.textContent).toBe("two");
    expect(node.children).toHaveLength(1);
  });

  // jsdom does not load Tailwind, so read the layer from the class name. On the same layer, the later element wins.
  const layer = (el: Element) => Number(el.className.match(/\bz-\[?(\d+)/)?.[1]);
  const expectAbove = (top: string, bottom: string) => {
    const [a, b] = [top, bottom].map((selector) => document.querySelector(selector) as Element);
    const later = b.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING;
    expect(layer(a) > layer(b) || (layer(a) === layer(b) && later > 0), `${top} above ${bottom}`).toBe(true);
  };

  it("stacks a popover and a tooltip above the dialog they open from", () => {
    const { h } = kit;
    const node = document.createElement("div");
    document.body.append(node);
    let unmount = () => {};
    act(() => {
      unmount = kit.mount(
        node,
        h(
          kit.Dialog,
          { open: true },
          h(
            kit.DialogContent,
            { "aria-describedby": undefined },
            h(kit.DialogTitle, null, "Add a book"),
            h(kit.Popover, { open: true }, h(kit.PopoverTrigger, null, "Shelf"), h(kit.PopoverContent, null, "Top")),
            h(
              kit.TooltipProvider,
              null,
              h(kit.Tooltip, { open: true }, h(kit.TooltipTrigger, null, "?"), h(kit.TooltipContent, null, "Hint")),
            ),
          ),
        ),
      );
    });
    expectAbove('[role="dialog"][data-side]', '[role="dialog"]:not([data-side])');
    expectAbove('[data-slot="tooltip-content"]', '[role="dialog"]:not([data-side])');
    act(() => unmount());
  });

  it("stacks a dialog above the popover it opens from, and keeps a notice above the dimmed page", () => {
    const { h } = kit;
    act(() => installNotice());
    const node = document.createElement("div");
    document.body.append(node);
    let unmount = () => {};
    act(() => {
      unmount = kit.mount(
        node,
        h(
          kit.Popover,
          { open: true },
          h(kit.PopoverTrigger, null, "Shelf"),
          h(
            kit.PopoverContent,
            null,
            h(
              kit.Dialog,
              null,
              h(kit.DialogTrigger, null, "Delete shelf"),
              h(kit.DialogContent, { "aria-describedby": undefined }, h(kit.DialogTitle, null, "Delete the shelf?")),
            ),
          ),
        ),
      );
    });
    const trigger = [...document.querySelectorAll("button")].find((b) => b.textContent === "Delete shelf");
    act(() => trigger?.click());
    const overlay = 'div[data-state="open"][class*="inset-0"]';
    expectAbove(overlay, '[role="dialog"][data-side]');
    expectAbove('[role="dialog"]:not([data-side])', '[role="dialog"][data-side]');
    expectAbove('[role="status"]', overlay);
    act(() => unmount());
  });
});
