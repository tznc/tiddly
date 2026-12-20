import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

afterEach(() => localStorage.clear());

// The Settings dialog is shell chrome, so the outer document is captured.
it("captures preview plugins badged in Settings > Plugins, and one turned off", async () => {
  render(<App />);
  const wiki = new TestWiki();
  await wiki.open();
  const user = userEvent.setup();
  await act(async () => {
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { type: "tiddly:open-settings", tab: "plugins" },
      }),
    );
  });
  const dialog = within(
    await screen.findByRole("dialog", { name: "Settings" }),
  );
  const agents = await dialog.findByRole("switch", { name: "Agents" });
  await waitFor(() => expect(agents.hasAttribute("disabled")).toBe(false));

  await captureDocument(document, {
    name: "settings-feature-preview-01-badges",
    expectations: [
      "The dialog is wide (about 1024px) and Built-in plugins show as a two-column grid of bordered cards; no Feature preview tab in the left rail.",
      "Agents and Canvas show a small 'Preview' badge beside their name; Home, Editor, All tiddlers and Bullets do not.",
      "Each card has a small book icon at its top right and a small switch at its bottom right; every switch is on (dev build default).",
    ],
  });

  await user.click(agents);
  await waitFor(() =>
    expect(agents.getAttribute("aria-checked")).toBe("false"),
  );
  await captureDocument(document, {
    name: "settings-feature-preview-02-agents-off",
    expectations: [
      "The Agents row keeps its Preview badge and its switch is now off.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
