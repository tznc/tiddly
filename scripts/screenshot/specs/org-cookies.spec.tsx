import { render, waitFor, within } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki, waitForTiddlerSynced } from "../../../tests/test-utils";
import { twPutTiddler, twReloadWikiStore } from "../../../src/lib/api";
import { captureDocument } from "../capture";

type Tw = {
  wiki: {
    getTiddler(t: string): { fields: Record<string, unknown> };
    addTiddler(t: unknown): void;
  };
  Tiddler: new (...parts: unknown[]) => unknown;
};

const SEED: [string, Record<string, string>][] = [
  [
    "Groceries",
    {
      text: "Shopping progress: [%]\n\n* [x] milk\n* [ ] eggs\n* [x] tea\n* [ ] jam\n* [ ] oil",
    },
  ],
  ["Launch plan", { text: "<$tiddly-bullets-outline/>", list: "Prepare" }],
  ["Prepare", { "outline-parent": "Launch plan", list: "Draft Review Publish" }],
  ["Draft", { "outline-parent": "Prepare", todo: "DONE", "outline-done": "yes" }],
  ["Review", { "outline-parent": "Prepare" }],
  ["Publish", { "outline-parent": "Prepare" }],
];

it("captures progress cookies in the view toolbar and outline rows", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeWin, user } = await wiki.open();
  for (const [title, fields] of SEED)
    await twPutTiddler(title, {
      text: "",
      type: "text/vnd.tiddlywiki",
      ...fields,
    });
  await twReloadWikiStore();
  await waitForTiddlerSynced(iframeWin, "Publish");
  const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
  const story = { list: "[[Groceries]] [[Launch plan]]" };
  tw.wiki.addTiddler(new tw.Tiddler(tw.wiki.getTiddler("$:/StoryList"), story));

  const frame = (title: string) => {
    const el = iframeDoc.querySelector(`.tc-tiddler-frame[data-tiddler-title="${title}"]`);
    if (!el) throw new Error(`${title} frame not mounted yet`);
    return el as HTMLElement;
  };
  const chip = () => frame("Groceries").querySelector(".tc-tiddler-controls .tiddly-org-cookie");
  const row = (title: string) => frame("Launch plan").querySelector(`[data-bullet-row="${title}"]`);
  await waitFor(() => expect(chip()?.textContent).toBe("[40%]"), {
    timeout: 15000,
  });
  await waitFor(() => expect(row("Prepare")?.textContent).toContain("[1/3]"), {
    timeout: 15000,
  });

  await captureDocument(iframeDoc, {
    name: "org-cookies-01-initial",
    expectations: [
      "The 'Groceries' toolbar shows a dashed '[40%]' chip next to the More button (2 of 5 boxes ticked).",
      "The 'Launch plan' outline's 'Prepare' row ends with a small grey '[1/3]'.",
    ],
  });

  await user.click(within(frame("Groceries")).getByTitle("More actions"));
  await user.click(
    await within(frame("Groceries")).findByTitle("Cycle task state", {
      selector: "button",
    }),
  );
  await waitFor(() => expect(tw.wiki.getTiddler("Groceries").fields.todo).toBe("TODO"));
  await user.click(row("Review")?.querySelector('input[type="checkbox"]') as HTMLInputElement);
  await waitFor(() => expect(row("Prepare")?.textContent).toContain("[2/3]"));
  expect(chip()?.textContent).toBe("[40%]");

  await captureDocument(iframeDoc, {
    name: "org-cookies-02-updated",
    expectations: [
      "The 'Groceries' toolbar shows a 'TODO' chip, then the '#–' priority chip, then the dashed '[40%]' cookie.",
      "In the outline, 'Review' is ticked and struck through and the 'Prepare' row now ends with '[2/3]'.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
