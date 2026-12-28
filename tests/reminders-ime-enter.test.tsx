import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RemindersPage } from "../src/wiki/plugins/tiddly-reminders/reminders-ui";

describe("reminder quick-add with an input method", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each([
    ["isComposing", { isComposing: true }],
    ["keyCode 229", { keyCode: 229 }],
  ])("does not save on the Enter that picks a candidate (%s)", (_name, init) => {
    const addTiddler = vi.fn();
    vi.stubGlobal("$tw", {
      Tiddler: class {},
      wiki: {
        getTiddler: () => undefined,
        getTiddlerText: () => "",
        filterTiddlers: () => [],
        addTiddler,
      },
      rootWidget: { dispatchEvent: () => {} },
    });
    render(<RemindersPage navigate={() => {}} />);
    const box = screen.getByPlaceholderText<HTMLTextAreaElement>(/Remind me to/);
    fireEvent.change(box, { target: { value: "かい" } });

    fireEvent.keyDown(box, { key: "Enter", ...init });
    expect(addTiddler).not.toHaveBeenCalled();
    expect(box.value).toBe("かい");

    fireEvent.keyDown(box, { key: "Enter" });
    expect(addTiddler).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByText("More options…"));
    const title = within(screen.getByRole("dialog")).getByPlaceholderText("Remind me to…");
    fireEvent.change(title, { target: { value: "かい" } });
    fireEvent.keyDown(title, { key: "Enter", ...init });
    expect(addTiddler).toHaveBeenCalledOnce();

    fireEvent.keyDown(title, { key: "Enter" });
    expect(addTiddler).toHaveBeenCalledTimes(2);
  });
});
