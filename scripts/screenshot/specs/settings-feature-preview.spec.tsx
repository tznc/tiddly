import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

afterEach(() => localStorage.clear());

// The Settings dialog is shell chrome, so the outer document is captured.
it("captures the Feature preview tab and a preview turned off", async () => {
  render(<App />);
  const wiki = new TestWiki();
  await wiki.open();
  const user = userEvent.setup();
  await act(async () => {
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { type: "tiddly:open-settings", tab: "previews" },
      }),
    );
  });
  const dialog = within(
    await screen.findByRole("dialog", { name: "Settings" }),
  );
  const cite = await dialog.findByRole("switch", { name: "Citations" });

  await captureDocument(document, {
    name: "settings-feature-preview-01-tab",
    expectations: [
      "The left rail shows a Feature preview tab with a flask icon, selected, below AI.",
      "The pane lists Agent board, Trees, Tasks, Collaboration, Citations and Canvas, each with a description and a switch.",
      "All six switches are on (dev build default).",
    ],
  });

  await user.click(cite);
  await waitFor(() => expect(cite.getAttribute("aria-checked")).toBe("false"));
  await captureDocument(document, {
    name: "settings-feature-preview-02-cite-off",
    expectations: ["The Citations switch is off; the other five stay on."],
  });

  await user.click(dialog.getByRole("tab", { name: "Plugins" }));
  await dialog.findByRole("switch", { name: "Trees" });
  expect(dialog.queryByRole("switch", { name: "Citations" })).toBeNull();

  wiki.disposeWikiShellIframe();
}, 60000);
