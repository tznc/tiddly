import { render, waitFor } from "@testing-library/react";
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
  await waitFor(() => expect(firstInput.value).toBe("Launch checklist"));

  await user.keyboard("{Enter}");
  await user.keyboard("Write the announcement");
  await waitFor(() => expect((iframeDoc.activeElement as HTMLInputElement).value).toBe("Write the announcement"));
  await user.keyboard("{Tab}");

  await user.keyboard("{Enter}");
  await user.keyboard("Ship it");
  await waitFor(() => expect((iframeDoc.activeElement as HTMLInputElement).value).toBe("Ship it"));

  await user.keyboard("{Control>}{Enter}{/Control}");

  await iframeQueries.findByDisplayValue("Launch checklist");
  await iframeQueries.findByDisplayValue("Write the announcement");
  const shipItInput = await iframeQueries.findByDisplayValue("Ship it");
  const shipItRow = shipItInput.closest('[data-bullet-row]') as HTMLElement;
  const shipItCheckbox = shipItRow.querySelector('input[type="checkbox"]') as HTMLInputElement;
  // Real DOM state check -- independent of the screenshot pipeline, which serializes via
  // innerHTML and (per jsdom) does not reliably reflect a checkbox's live `checked` IDL
  // property (unlike `value`, which the HTML fragment-serialization spec special-cases).
  // A checked box can render as visually unchecked in the PNG even though this passes.
  expect(shipItCheckbox.checked).toBe(true);
  await captureDocument(iframeDoc, {
    name: "tiddly-bullets-02-nested",
    expectations: [
      "A top-level bullet reads 'Launch checklist', with two indented child bullets beneath it: 'Write the announcement' and 'Ship it'.",
      "The 'Ship it' child bullet's text is shown with strikethrough styling, marking it done (its checkbox's checked state is verified separately -- see the checkbox not reliably rendering in this screenshot pipeline).",
    ],
  });

  await user.click(await iframeQueries.findByLabelText("Zoom in"));
  await iframeQueries.findByRole("heading", { name: "Launch checklist", level: 1 });
  await captureDocument(iframeDoc, {
    name: "tiddly-bullets-03-zoomed",
    expectations: [
      "A breadcrumb near the top reads 'Outline / Launch checklist', and a large heading below it also reads 'Launch checklist'.",
      "Below the heading, only the two child bullets ('Write the announcement', 'Ship it') are listed -- the 'Launch checklist' bullet itself is not repeated as a list row.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
