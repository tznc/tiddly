import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { runAndReport } from "./babel-deps";

const run = vi.fn();
let text = "";

const addButton = () => {
  const button = document.createElement("button");
  button.className = "tiddly-babel-run";
  button.textContent = "Run";
  return document.body.appendChild(button);
};

const press = () => {
  const button = addButton();
  button.focus();
  const done = runAndReport("Note", 0);
  button.blur();
  button.disabled = true;
  return { button, done };
};

const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const dialog = () => screen.findByRole("dialog");
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 700)));

/* The focus goes back to the pressed Run button after its dialogs, unless the user has moved on. */
describe("run button focus", () => {
  beforeAll(() => {
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) {}
        observe = () => this.callback([{ isIntersecting: true }]);
        disconnect() {}
      },
    );
    vi.stubGlobal("$tw", {
      Tiddler: class {},
      rootWidget: { makeFakeWidgetWithVariables: () => undefined },
      wiki: {
        getTiddler: () => undefined,
        getTiddlerText: () => text,
        filterTiddlers: () => [],
        addTiddler: () => {},
        getModificationFields: () => ({}),
      },
    });
    vi.stubGlobal("__TW_TAURI_BRIDGE__", {
      babel_settings_get: async () => ({ enabled: true }),
      babel_trust_check: async () => ({ hash: "h", trusted: false }),
      babel_run: run,
    });
    text = "```sh :results silent\necho hi\n```";
  });
  afterEach(async () => {
    await settle();
    document.querySelectorAll("button.tiddly-babel-run, input").forEach((node) => node.remove());
    run.mockReset();
  });
  afterAll(() => vi.unstubAllGlobals());

  it.each([
    ["Cancel", () => click("Cancel")],
    ["Escape", () => userEvent.keyboard("{Escape}")],
  ])("returns after %s", async (_, close) => {
    const { button, done } = press();
    await dialog();
    await close();
    await done;
    button.disabled = false;
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it("goes to the button that replaced the pressed one after a run", async () => {
    run.mockResolvedValue({ stdout: "hi\n", stderr: "", exitCode: 0, timedOut: false });
    const { button, done } = press();
    await dialog();
    await click("Run once");
    await done;
    button.remove();
    const next = addButton();
    await waitFor(() => expect(document.activeElement).toBe(next));
  });

  it("returns after the failure message is closed", async () => {
    run.mockRejectedValue(new Error("no shell"));
    const { button, done } = press();
    await dialog();
    await click("Run once");
    await done;
    button.disabled = false;
    await settle();
    expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
    await click("OK");
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it("stays where the user moved it during the run", async () => {
    let finish!: (response: object) => void;
    run.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const { button, done } = press();
    await dialog();
    await click("Run once");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const field = document.body.appendChild(document.createElement("input"));
    field.focus();
    field.blur();
    finish({ stdout: "", stderr: "", exitCode: 0, timedOut: false });
    await done;
    button.disabled = false;
    await settle();
    expect(document.activeElement).toBe(document.body);
  });
});
