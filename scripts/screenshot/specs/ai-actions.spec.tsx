import { render, waitFor } from "@testing-library/react";
import { act } from "react";
import path from "node:path";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { emitEvent, setCommandHandler } from "../../../tests/setup";
import { TestWiki, Verifier } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures summarizing a tiddler from the AI actions toolbar menu", async () => {
  const prompts: string[] = [];
  setCommandHandler("ai_run", (args) => {
    prompts.push(String((args?.request as { prompt?: string })?.prompt));
    return { runId: "r1" };
  });
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open();
  await iframeQueries.findByText("Changes are persisted in the selected wiki folder.");

  await user.click(await iframeQueries.findByTitle("More actions", { selector: "button" }));
  await user.click(await iframeQueries.findByRole("menuitem", { name: "AI actions" }));
  await iframeQueries.findByRole("button", { name: "Summarize" });
  await captureDocument(iframeDoc, {
    name: "ai-actions-01-menu",
    expectations: [
      "The GettingStarted tiddler's More menu lists 'AI actions' with a sparkles icon.",
      "A small popover beside it lists Summarize, Improve writing and Suggest tags.",
    ],
  });

  await user.click(iframeQueries.getByRole("button", { name: "Summarize" }));
  await iframeQueries.findByText("Working…");
  await waitFor(() => expect(prompts[0]).toContain("Welcome to your local TiddlyWiki."));
  await captureDocument(iframeDoc, {
    name: "ai-actions-02-working",
    expectations: ["The popover shows 'Working…' under the disabled action buttons."],
  });

  act(() => {
    emitEvent("ai-event", {
      runId: "r1",
      event: {
        kind: "done",
        result: "An intro to this local wiki.",
        isError: false,
        providerSessionId: "s1",
        costUsd: null,
      },
    });
    emitEvent("ai-exit", { runId: "r1", exitCode: 0, error: null });
  });
  const file = path.join(wiki.tiddlersDir, "GettingStarted.tid");
  await waitFor(() => expect(Verifier.tiddlerContains(file, "summary: An intro to this local wiki.")).toBe(true), {
    timeout: 15000,
  });
  await captureDocument(iframeDoc, {
    name: "ai-actions-03-saved",
    expectations: ["The popover has closed and the tiddler is shown as before."],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
