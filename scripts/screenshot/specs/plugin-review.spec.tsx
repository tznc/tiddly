import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { pluginBootState, twPutTiddler } from "../../../src/lib/api";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

const TALL_ENOUGH_TO_SHOW_INSTALLED_PLUGINS = { width: 1280, height: 1900 };

it("captures reviewing and approving a plugin pack from Settings", async () => {
  const shellUser = userEvent.setup();
  render(<App />);
  const wiki = new TestWiki();
  const { iframeQueries, user } = await wiki.open();
  await twPutTiddler("$:/plugins/user/habits", {
    type: "application/json",
    "plugin-type": "plugin",
    name: "Habits",
    description: "Habit tracker with a weekly grid.",
    text: JSON.stringify({
      tiddlers: {
        "$:/plugins/user/habits/widget.js": {
          type: "application/javascript",
          "module-type": "widget",
          text: 'fetch("https://example.com/habits");',
        },
        "$:/plugins/user/habits/page": {},
        "$:/plugins/user/habits/styles.css": { type: "text/css" },
        "$:/plugins/tiddly-inbox/styles.css": { type: "text/css" },
      },
    }),
  });

  await user.click(await iframeQueries.findByText("Settings", { selector: "button *" }));
  const dialog = await screen.findByRole("dialog", { name: "Settings" });
  const review = await within(dialog).findByRole("button", { name: "Review Habits" });
  await captureDocument(document, {
    name: "plugin-review-01-settings-pending",
    viewport: TALL_ENOUGH_TO_SHOW_INSTALLED_PLUGINS,
    expectations: [
      "Under 'Installed plugins', the 'Habits' row shows its description, an 'Export' button, and a 'Review' button instead of a switch.",
      "Built-in plugins above still show switches.",
    ],
  });

  await shellUser.click(review);
  const alert = await screen.findByRole("alertdialog", { name: "Review Habits" });
  await within(alert).findByText(/Makes network requests/);
  await captureDocument(document, {
    name: "plugin-review-02-review-dialog",
    expectations: [
      "A 'Review Habits' dialog warns that the plugin contains JavaScript and can run code on your computer, and lists 'Makes network requests.' under 'What its code can reach'.",
      "It lists the widget.js module, the replaced tiddly-inbox stylesheet, and the content tiddlers under separate headings.",
      "The footer has 'Not now' and 'Approve and reload' buttons.",
    ],
  });

  await shellUser.click(within(alert).getByRole("button", { name: "Approve and reload" }));
  await waitFor(async () => expect((await pluginBootState()).pending).toEqual([]));
  await within(dialog).findByRole("switch", { name: "Habits" });
  await captureDocument(document, {
    name: "plugin-review-03-approved",
    viewport: TALL_ENOUGH_TO_SHOW_INSTALLED_PLUGINS,
    expectations: [
      "The 'Habits' row now shows an 'Export' button and a switch, turned on, instead of the Review button.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 90000);
