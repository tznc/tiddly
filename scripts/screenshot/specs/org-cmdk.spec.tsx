import { render, waitFor } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki, waitForTiddlerSynced } from "../../../tests/test-utils";
import { twPutTiddler, twReloadWikiStore } from "../../../src/lib/api";
import { captureDocument } from "../capture";
import { shiftDate } from "../../../src/wiki/plugins/tiddly-org/org-core";
import { toFloating } from "../../../src/wiki/plugins/tiddly-org/todo-actions";

it("sets task state, priority and dates on the current tiddler from the Cmd+K palette", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeBody, iframeQueries, iframeWin, user } =
    await wiki.open();
  const today = toFloating(new Date()).slice(0, 10);
  type Tw = {
    $tw: {
      wiki: { getTiddler(t: string): { fields: Record<string, unknown> } };
    };
  };
  const fields = () =>
    (iframeWin as unknown as Tw).$tw.wiki.getTiddler("Submit grant report")
      .fields;

  await twPutTiddler("Submit grant report", {
    text: "Draft is in the shared folder.",
    todo: "TODO",
  });
  await twReloadWikiStore();
  await waitForTiddlerSynced(iframeWin, "Submit grant report");

  await user.keyboard("{Meta>}k{/Meta}");
  await user.type(
    await iframeQueries.findByPlaceholderText(
      "Search, jump, or run a command…",
    ),
    "Submit grant",
  );
  await user.click(
    await iframeQueries.findByRole("option", { name: /^Submit grant report/ }),
  );
  await waitFor(() =>
    expect(
      iframeBody.querySelector(
        '.tc-tiddler-frame[data-tiddler-title="Submit grant report"]',
      ),
    ).toBeTruthy(),
  );

  await user.keyboard("{Meta>}k{/Meta}");
  await iframeQueries.findByText("This tiddler: Submit grant report");
  await captureDocument(iframeDoc, {
    name: "org-cmdk-01-commands",
    expectations: [
      "The palette shows a 'This tiddler: Submit grant report' group above Actions, listing Set task state…, Cycle priority, Schedule…, Set deadline… and Clear task.",
    ],
  });

  await user.click(
    await iframeQueries.findByRole("option", { name: "Set task state…" }),
  );
  await iframeQueries.findByPlaceholderText("Task state");
  await captureDocument(iframeDoc, {
    name: "org-cmdk-02-pick-state",
    expectations: [
      "The palette input now reads 'Task state' and lists TODO, NEXT, WAIT, DONE, CANCELLED and None under 'Set task state: Submit grant report'.",
      "The Actions and Notes groups are hidden while picking.",
    ],
  });
  await user.click(await iframeQueries.findByRole("option", { name: "NEXT" }));
  await waitFor(() => expect(fields().todo).toBe("NEXT"));

  await user.keyboard("{Meta>}k{/Meta}");
  await user.click(
    await iframeQueries.findByRole("option", { name: "Cycle priority" }),
  );
  await waitFor(() => expect(fields().priority).toBe("A"));

  await user.keyboard("{Meta>}k{/Meta}");
  await user.click(
    await iframeQueries.findByRole("option", { name: "Set deadline…" }),
  );
  await user.type(
    await iframeQueries.findByPlaceholderText(/^Date:/),
    "+3d -2d",
  );
  const deadline = `${shiftDate(today, 3, "d")} -2d`;
  await iframeQueries.findByRole("option", { name: `Set to ${deadline}` });
  await captureDocument(iframeDoc, {
    name: "org-cmdk-03-deadline",
    expectations: [
      `The palette input holds '+3d -2d' and offers a single option 'Set to ${deadline}'.`,
    ],
  });
  await user.keyboard("{Enter}");
  await waitFor(() => expect(fields().deadline).toBe(deadline));

  await user.keyboard("{Meta>}k{/Meta}");
  await user.click(
    await iframeQueries.findByRole("option", { name: "Schedule…" }),
  );
  await user.click(
    await iframeQueries.findByRole("option", { name: /^Tomorrow/ }),
  );
  await waitFor(() =>
    expect(fields().scheduled).toBe(shiftDate(today, 1, "d")),
  );
  await captureDocument(iframeDoc, {
    name: "org-cmdk-04-after",
    expectations: [
      "The palette is closed; the 'Submit grant report' card's toolbar chip shows NEXT with priority #A.",
    ],
  });

  await user.keyboard("{Meta>}k{/Meta}");
  await user.click(
    await iframeQueries.findByRole("option", { name: "Clear task" }),
  );
  await waitFor(() => {
    const f = fields();
    expect([f.todo, f.priority, f.scheduled, f.deadline]).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  wiki.disposeWikiShellIframe();
}, 60000);
