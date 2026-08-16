import { render } from "@testing-library/react";
import { waitFor } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

async function findTextInput(iframeBody: HTMLElement): Promise<HTMLInputElement> {
  return waitFor(() => {
    const input = iframeBody.querySelector('input[data-bullet-id]') as HTMLInputElement | null;
    expect(input).toBeTruthy();
    return input as HTMLInputElement;
  });
}

it("captures the tiddly-bullets outliner: empty state, nesting, done, and zoom", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeBody, iframeQueries, user } = await wiki.open();

  await user.click(await iframeQueries.findByText("Outline", { selector: "button *" }));
  await iframeQueries.findByText("+ Add your first bullet");
  await captureDocument(iframeDoc, {
    name: "tiddly-bullets-01-empty",
    expectations: [
      "The 'Outline' entry is highlighted/active in the left sidebar.",
      "The main content area shows only a dashed-border '+ Add your first bullet' button, no bullet rows.",
    ],
  });

  await user.click(await iframeQueries.findByText("+ Add your first bullet"));
  const firstInput = await findTextInput(iframeBody);
  await user.type(firstInput, "Launch checklist");

  await user.keyboard("{Enter}");
  await user.keyboard("Write the announcement");
  await user.keyboard("{Tab}");

  await user.keyboard("{Enter}");
  await user.keyboard("Ship it");

  await user.keyboard("{Control>}{Enter}{/Control}");

  await iframeQueries.findByText("Launch checklist");
  await iframeQueries.findByText("Write the announcement");
  await iframeQueries.findByDisplayValue("Ship it");
  await captureDocument(iframeDoc, {
    name: "tiddly-bullets-02-nested",
    expectations: [
      "A top-level bullet reads 'Launch checklist', with two indented child bullets beneath it: 'Write the announcement' and 'Ship it'.",
      "The 'Ship it' child bullet's text is shown with strikethrough styling and its checkbox is checked, marking it done.",
    ],
  });

  await user.click(await iframeQueries.findByLabelText("Zoom in"));
  await iframeQueries.findByText("Outline");
  await waitFor(() => {
    expect(iframeBody.querySelectorAll("h1").length).toBeGreaterThan(0);
  });
  await captureDocument(iframeDoc, {
    name: "tiddly-bullets-03-zoomed",
    expectations: [
      "A breadcrumb near the top reads 'Outline / Launch checklist', and a large heading below it also reads 'Launch checklist'.",
      "Below the heading, only the two child bullets ('Write the announcement', 'Ship it') are listed -- the 'Launch checklist' bullet itself is not repeated as a list row.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
