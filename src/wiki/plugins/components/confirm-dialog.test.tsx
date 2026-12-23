import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { confirmInWiki } from "../lib/confirm";
import { installConfirmDialog } from "./confirm-dialog";

const request = { title: "Delete “Plan” forever?", text: "You cannot restore it.", action: "Delete forever" };

const ask = async () => {
  const answered = vi.fn();
  await act(async () => {
    void confirmInWiki(request).then(answered);
  });
  return answered;
};

describe("confirm dialog", () => {
  let opener: HTMLButtonElement;

  beforeAll(installConfirmDialog);

  beforeEach(() => {
    vi.stubGlobal("confirm", () => {
      throw new Error("macOS has no window.confirm in the wiki iframe");
    });
    opener = document.body.appendChild(document.createElement("button"));
    opener.focus();
  });

  afterEach(() => {
    opener.remove();
    cleanup();
    vi.unstubAllGlobals();
  });

  it("names what is deleted and what is lost, and starts on Cancel", async () => {
    const answered = await ask();
    expect(screen.getByRole("alertdialog", { name: request.title, description: request.text })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
    expect(answered).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Delete forever" }));
    expect(answered).toHaveBeenCalledWith(true);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it.each([
    ["Enter on Cancel", "{Enter}"],
    ["Escape", "{Escape}"],
  ])("answers no on %s and gives the focus back", async (_name, key) => {
    const answered = await ask();
    await userEvent.keyboard(key);
    expect(answered).toHaveBeenCalledWith(false);
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it("stays open on a click beside it and does not open a second one", async () => {
    const first = await ask();
    const second = await ask();
    expect(second).toHaveBeenCalledWith(false);
    const backdrop = screen.getByRole("alertdialog").previousElementSibling!;
    await userEvent.click(backdrop);
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
    expect(first).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    expect(first).toHaveBeenCalledWith(false);
  });

  it("keeps the keyboard shortcuts of the page off while it is open", async () => {
    const shortcut = vi.fn();
    window.addEventListener("keydown", shortcut);
    await ask();
    await userEvent.keyboard("{Control>}k{/Control}");
    expect(shortcut).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    await userEvent.keyboard("k");
    expect(shortcut).toHaveBeenCalled();
    window.removeEventListener("keydown", shortcut);
  });
});
