import { fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { showCopyNotice, showExportError } from "./copy-notice";
import { takeKeyboard } from "./editor-keys";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("a notice above the open editor", () => {
  let giveBack = () => {};
  afterEach(() => {
    giveBack();
    document.body.innerHTML = "";
  });

  it.each([
    ["export error", () => showExportError(document, "Could not export PNG")],
    ["copy notice", () => showCopyNotice(document, "D", "D copy")],
  ])("lets the keyboard press OK on the %s", async (_name, show) => {
    const overlay = document.body.appendChild(document.createElement("div"));
    overlay.className = "tiddly-excalidraw-overlay";
    overlay.innerHTML = '<div class="excalidraw excalidraw-container" tabindex="0"></div>';
    giveBack = takeKeyboard(overlay, null);
    await act(async () => void show());
    const user = userEvent.setup();
    await user.tab();
    await user.tab();
    expect(document.activeElement?.textContent).toBe("OK");
    await user.keyboard("{Enter}");
    expect(document.querySelector("[role=alert], [role=status]")).toBeNull();
    expect(document.activeElement?.className).toBe("excalidraw excalidraw-container");
  });
});

describe("Tab while the editor is open", () => {
  let giveBack = () => {};
  afterEach(() => {
    giveBack();
    document.body.innerHTML = "";
  });

  const el = (id: string) => document.getElementById(id)!;
  const open = () => {
    document.body.innerHTML = `
      <button id="wiki">Details panel</button>
      <div class="tiddly-excalidraw-overlay">
        <div id="container" class="excalidraw" tabindex="0">
          <input id="selection" type="radio" name="shape" checked />
          <input id="rectangle" type="radio" name="shape" />
          <button id="hidden" disabled>Undo</button>
          <button id="close">Close</button>
        </div>
      </div>`;
    const overlay = document.querySelector<HTMLElement>(".tiddly-excalidraw-overlay")!;
    giveBack = takeKeyboard(overlay, null);
    return overlay;
  };
  const press = async (keys: ("Tab" | "Shift+Tab")[]) => {
    const user = userEvent.setup();
    const visited: string[] = [];
    for (const key of keys) {
      await user.tab({ shift: key === "Shift+Tab" });
      visited.push(document.activeElement!.id || document.activeElement!.textContent!);
    }
    return visited;
  };

  it("wraps around at both ends", async () => {
    open();
    expect(await press(["Tab", "Tab", "Tab", "Tab"])).toEqual(["container", "selection", "close", "container"]);
    expect(await press(["Shift+Tab", "Shift+Tab"])).toEqual(["close", "selection"]);
  });

  it.each([
    ["the editor's layer", (overlay: HTMLElement) => overlay],
    ["the body", () => document.body],
  ])("goes to the last control on Shift+Tab from %s", async (_name, from) => {
    const target = from(open());
    (document.activeElement as HTMLElement).blur();
    target.focus();
    expect(await press(["Shift+Tab"])).toEqual(["close"]);
  });

  it("goes through Excalidraw's dialog and two notices", async () => {
    open();
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div class="excalidraw excalidraw-modal-container"><button id="dialog">Docs</button></div>' +
        '<div class="tiddly-excalidraw-notice"><button id="first">OK</button></div>' +
        '<div class="tiddly-excalidraw-notice"><button id="second">OK</button></div>',
    );
    el("close").focus();
    expect(await press(["Tab", "Tab", "Tab", "Tab"])).toEqual(["dialog", "first", "second", "container"]);
    expect(await press(["Shift+Tab"])).toEqual(["second"]);
  });

  it("leaves a Tab that Excalidraw used", () => {
    open();
    el("close").addEventListener("keydown", (event) => event.preventDefault());
    el("close").focus();
    fireEvent.keyDown(el("close"), { key: "Tab" });
    expect(document.activeElement).toBe(el("close"));
  });

  it("lets Tab reach the wiki again after closing", async () => {
    open();
    giveBack();
    el("close").focus();
    document.querySelector(".tiddly-excalidraw-overlay")!.remove();
    expect(await press(["Tab"])).toEqual(["wiki"]);
  });
});
