import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures Advanced settings opening the rendered control panel", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open();

  await user.click(await iframeQueries.findByText("Settings", { selector: "button *" }));
  await user.click(await screen.findByRole("button", { name: "Advanced settings" }));
  await iframeQueries.findByText("Appearance", { selector: "button" }, { timeout: 10000 });
  expect(iframeDoc.querySelector(".tc-story-river")?.textContent).not.toContain("\\whitespace trim");

  await captureDocument(iframeDoc, {
    name: "settings-01-control-panel",
    expectations: [
      "The story river shows the $:/ControlPanel tiddler rendered as TiddlyWiki's tabbed control panel, with tabs such as Info, Appearance and Settings.",
      "No editor showing raw wikitext such as '\\whitespace trim' is visible.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
