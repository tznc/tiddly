import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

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
});
