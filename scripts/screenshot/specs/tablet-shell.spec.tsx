import { render } from "@testing-library/react";
import { it } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

const viewport = { width: 820, height: 1180 };

it("captures the tablet shell: sidebar drawer and details sheet", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open({ tablet: true });

  await captureDocument(iframeDoc, {
    name: "tablet-shell-01-note",
    viewport,
    expectations: [
      "The tiddler has the full width: no sidebar or inspector column.",
      "The header has a menu button at the left, and a tab with a left arrow is on the right edge.",
    ],
  });

  await user.click(await iframeQueries.findByRole("button", { name: "Show details" }));
  await iframeQueries.findByRole("dialog", { name: "Details" });
  await captureDocument(iframeDoc, {
    name: "tablet-shell-02-details",
    viewport,
    expectations: ["A full-height sheet at the right lists the tiddler's properties and tags."],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
