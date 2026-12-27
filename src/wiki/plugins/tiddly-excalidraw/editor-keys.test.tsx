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
