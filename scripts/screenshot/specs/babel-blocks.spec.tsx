import { render, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { openDesktopPath, twGetTiddler, twPutTiddler } from "../../../src/lib/api";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

type TwStub = {
  wiki: {
    getTiddler(title: string): unknown;
    addTiddler(tiddler: unknown): void;
  };
  Tiddler: new (...parts: unknown[]) => unknown;
};

const SCRIPT = "Run this:\n\n```sh :results output\necho hello from babel\n```\n";

it("captures the babel Run flow: off message, confirm dialog, results", async () => {
  render(<App />);
  const wiki = new TestWiki();
  await openDesktopPath(wiki.rootPath);
  await twPutTiddler("Script", {
    text: SCRIPT,
    type: "text/x-markdown",
    "tiddly-editor-skip": "yes",
  });
  const { iframeDoc, iframeBody, iframeQueries, iframeWin, user } = await wiki.open();
  Object.assign(iframeWin, {
    IntersectionObserver: class AllOnScreenObserver {
      constructor(private report: (entries: { isIntersecting: boolean }[]) => void) {}
      observe = () => this.report([{ isIntersecting: true }]);
      disconnect = () => {};
    },
  });
  const tw = (iframeWin as unknown as { $tw: TwStub }).$tw;
  await waitFor(() => expect(tw.wiki.getTiddler("Script")).toBeTruthy(), {
    timeout: 15000,
  });
  tw.wiki.addTiddler(new tw.Tiddler(tw.wiki.getTiddler("$:/StoryList"), { list: "[[Script]]" }));

  const run = await iframeQueries.findByRole("button", { name: "Run" });
  await captureDocument(iframeDoc, {
    name: "babel-blocks-00-run-button",
    expectations: ["The Script note shows the sh code block with a small Run button at its right."],
  });
  await user.click(run);
  const off = await iframeQueries.findByRole("dialog", {
    name: "Code blocks are off",
  });
  await captureDocument(iframeDoc, {
    name: "babel-blocks-01-off-by-default",
    expectations: [
      "A dialog titled 'Code blocks are off' tells the user to turn on 'Allow code blocks to run on this device' in Settings.",
    ],
  });
  await user.click(within(off).getByRole("button", { name: "OK" }));

  await user.click(await iframeQueries.findByText("Settings", { selector: "button *" }));
  const { findByRole } = within(document.body);
  const settings = await findByRole("dialog", { name: "Settings" });
  await user.click(within(settings).getByRole("tab", { name: "Behaviour" }));
  const allow = await within(settings).findByRole("switch", {
    name: "Allow code blocks to run on this device",
  });
  await waitFor(() => expect(allow.hasAttribute("disabled")).toBe(false));
  await user.click(allow);
  await waitFor(() => expect(allow.getAttribute("aria-checked")).toBe("true"));
  await captureDocument(document, {
    name: "babel-blocks-02-settings",
    expectations: [
      "The Behaviour tab has a 'Code blocks' section whose switch is on, with a 'Requires Org-mode plugin' badge.",
      "The red 'Internal JavaScript Error' panel at the left is a known shell-capture artifact (also in settings-plugins-01).",
    ],
  });
  await user.keyboard("{Escape}");

  await user.click(await iframeQueries.findByRole("button", { name: "Run" }));
  const confirm = await iframeQueries.findByRole("dialog", {
    name: "Run this code block?",
  });
  expect(within(confirm).getByText("echo hello from babel")).toBeTruthy();
  await captureDocument(iframeDoc, {
    name: "babel-blocks-03-confirm",
    expectations: [
      "A 'Run this code block?' dialog lists note Script, language sh, interpreter sh and working folder 'wiki folder'.",
      "The full code 'echo hello from babel' is shown in a code box.",
      "Buttons 'Cancel', 'Run once' and 'Trust this block' are visible.",
    ],
  });
  await user.click(within(confirm).getByRole("button", { name: "Trust this block" }));

  await waitFor(() => expect(iframeBody.querySelectorAll("pre").length).toBeGreaterThanOrEqual(2));
  await waitFor(
    async () => expect((await twGetTiddler("Script")).text).toContain("```results\nhello from babel\n```"),
    { timeout: 15000 },
  );
  await captureDocument(iframeDoc, {
    name: "babel-blocks-04-results",
    expectations: [
      "Under the sh code block a second code block shows the output 'hello from babel'.",
      "The results block has no Run button; only the sh block does.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 90000);
