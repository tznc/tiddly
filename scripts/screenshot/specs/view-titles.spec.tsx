import { render } from "@testing-library/react";
import { it } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures first-party views with their captions as titles", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const calendarOff = encodeURIComponent(JSON.stringify(["$:/plugins/tiddly-app-calendar"]));
  const { iframeDoc, iframeQueries, user } = await wiki.open({ search: `?disabledPlugins=${calendarOff}` });

  await user.click(await iframeQueries.findByText("Reminders", { selector: "button *" }));
  await iframeQueries.findByText("Reminders", { selector: ".tc-title" });
  await captureDocument(iframeDoc, {
    name: "view-titles-01-reminders",
    expectations: [
      "With Calendar off, the sidebar lists Reminders; the card title and the top-bar breadcrumb both read 'Reminders'.",
      "No '$:/plugins/...' text appears anywhere on screen.",
      "The card body does not repeat 'Reminders' as a second heading.",
    ],
  });

  await user.click(await iframeQueries.findByRole("button", { name: "Trash view" }));
  await iframeQueries.findByText("Trash", { selector: "nav.tb-crumb *" });
  await captureDocument(iframeDoc, {
    name: "view-titles-02-trash",
    expectations: [
      "The top-bar breadcrumb reads 'Trash' and the page shows a 'Trash' heading, with no raw system title.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
