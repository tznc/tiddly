import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures the inspector shown for a tiddler and hidden on a plugin page", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open();
  await iframeQueries.findByText("Changes are persisted in the selected wiki folder.");
  await captureDocument(iframeDoc, {
    name: "inspector-visibility-01-tiddler",
    expectations: ["With GettingStarted open, the right-hand inspector shows Info and Backlinks tabs."],
  });

  const toggle = await iframeQueries.findByRole("button", { name: "Details panel" });
  await user.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await captureDocument(iframeDoc, {
    name: "inspector-visibility-03-closed",
    expectations: [
      "The inspector is gone and the note reaches the right edge.",
      "A tab with a left arrow is on the right edge, beside the top of the note.",
    ],
  });
  await user.click(toggle);

  await user.click(await iframeQueries.findByLabelText("Calendar view"));
  await iframeQueries.findByText("New event", { selector: "button" });
  expect(iframeDoc.querySelector(".insp-tab")).toBeNull();
  await captureDocument(iframeDoc, {
    name: "inspector-visibility-02-calendar",
    expectations: [
      "On the Calendar page there is no right-hand inspector panel.",
      "The Calendar card has an equal gap on its left and right sides.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
