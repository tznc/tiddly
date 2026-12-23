import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { twPutTiddler } from "../../../src/lib/api";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

const PHASE = process.env.QA_PHASE ?? "after";

it("captures the inbox card actions and view tabs", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open();
  await twPutTiddler("Call the plumber", { text: "Leaking tap in the kitchen.", tag: "inbox" });
  await twPutTiddler("Read the RFC", { text: "Skim before Thursday.", tag: "inbox" });

  await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
  await iframeQueries.findByText("Call the plumber");
  await iframeQueries.findByText("Read the RFC");
  expect(iframeQueries.getAllByRole("button", { name: "Done" }).length).toBeGreaterThanOrEqual(2);

  await captureDocument(iframeDoc, {
    name: `inbox-actions-01-${PHASE}`,
    expectations: [
      "Each inbox card shows Tags, Done, Snooze and Trash actions at its top right.",
      "The Inbox and Snoozed view tabs above the list read as clickable controls, with Inbox shown as selected.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
