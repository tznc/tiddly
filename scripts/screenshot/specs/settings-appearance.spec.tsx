import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures the Settings tabs and picking a theme", async () => {
  const shellUser = userEvent.setup();
  render(<App />);
  const wiki = new TestWiki();
  const { iframeQueries, iframeDoc, user } = await wiki.open();

  await user.click(
    await iframeQueries.findByText("Settings", { selector: "button *" }),
  );
  const dialog = await screen.findByRole("dialog", { name: "Settings" });
  await within(dialog).findByRole("switch", { name: "Graph" });
  await captureDocument(document, {
    name: "settings-appearance-01-plugins-tab",
    expectations: [
      "The Settings dialog has a sidebar on the left, titled 'Settings', listing 'Plugins' and 'Appearance' with icons.",
      "'Plugins' is highlighted with a filled accent background, and the right pane lists plugins with switches.",
    ],
  });

  await shellUser.click(
    within(dialog).getByRole("tab", { name: "Appearance" }),
  );
  await within(dialog).findByRole("radio", { name: /Nord/ });
  await captureDocument(document, {
    name: "settings-appearance-02-appearance-tab",
    expectations: [
      "'Appearance' is highlighted in the sidebar.",
      "The right pane shows five theme cards in two columns: Default, Nord, Solarized, Mono, Sepia.",
      "Each card has a radio, a name, a one-line description and a colour swatch; 'Default' is selected.",
    ],
  });

  await shellUser.click(within(dialog).getByRole("radio", { name: /Nord/ }));
  await waitFor(() =>
    expect(iframeDoc.documentElement.dataset.tiddlyTheme).toBe("nord"),
  );
  await captureDocument(document, {
    name: "settings-appearance-03-nord-selected",
    expectations: [
      "The Nord card is selected and the dialog takes on Nord's cool blue-grey colours.",
    ],
  });

  await user.click(await iframeQueries.findByLabelText("Switch to dark"));
  await waitFor(() =>
    expect(document.documentElement.dataset.theme).toBe("dark"),
  );
  await captureDocument(document, {
    name: "settings-appearance-04-nord-dark",
    expectations: [
      "In dark mode the 'Appearance' tab label stays clearly readable on its filled accent background.",
      "The 'Settings' title and the 'Plugins' tab label read clearly against the dark sidebar.",
    ],
  });

  delete document.documentElement.dataset.tiddlyTheme;
  wiki.disposeWikiShellIframe();
}, 90000);
