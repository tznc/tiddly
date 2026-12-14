import { render, within } from "@testing-library/react";
import { act } from "react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { emitEvent, setCommandHandler } from "../../../tests/setup";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

const REPLY = [
  "I can set up the board two ways.",
  "```options",
  JSON.stringify([
    {
      question: "Which layout?",
      options: [
        { label: "Kanban", description: "Columns by status" },
        { label: "Timeline", description: "Cards ordered by due date" },
      ],
    },
    { question: "Which columns?", multiple: true, allowOther: false, options: ["Todo", "Running", "Needs input", "Done"] },
  ]),
  "```",
].join("\n");

it("captures an agent options card being answered", async () => {
  const prompts: string[] = [];
  setCommandHandler("ai_provider_status", () => ({ available: true, version: "2.1.346 (Claude Code)", error: null }));
  setCommandHandler("ai_run", (args) => {
    prompts.push(String((args?.request as { prompt?: string })?.prompt));
    return { runId: `r${prompts.length}` };
  });
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open();
  await iframeQueries.findByText("Changes are persisted in the selected wiki folder.");
  await user.click(await iframeQueries.findByRole("button", { name: /^Agents/ }));
  await user.click(iframeQueries.getByRole("button", { name: "Orchestrator" }));
  const pane = within(await iframeQueries.findByRole("region", { name: "Orchestrator" }));
  await user.type(pane.getByPlaceholderText(/ask the agent/i), "Set up a board for my agents");
  await user.click(pane.getByRole("button", { name: "Send" }));
  act(() => {
    emitEvent("ai-event", { runId: "r1", event: { kind: "done", result: REPLY, isError: false, providerSessionId: "s1", costUsd: null } });
    emitEvent("ai-exit", { runId: "r1", exitCode: 0, error: null });
  });
  await pane.findByText("Which layout?");
  await captureDocument(iframeDoc, {
    name: "ai-options-01-card",
    expectations: [
      "The reply text is followed by a card showing only 'Which layout?' and '1 of 2', with no raw ```options JSON.",
      "Radios Kanban and Timeline have grey descriptions, plus Other.",
      "Footer: Back (disabled) on the left, Skip and a disabled Next on the right.",
    ],
  });

  await user.click(pane.getByRole("radio", { name: "Other" }));
  await user.type(pane.getByPlaceholderText("Type your own answer"), "Swimlanes per agent");
  await user.click(pane.getByRole("button", { name: "Next" }));
  await user.click(pane.getByRole("checkbox", { name: "Todo" }));
  await user.click(pane.getByRole("checkbox", { name: "Done" }));
  await captureDocument(iframeDoc, {
    name: "ai-options-02-step-two",
    expectations: [
      "The card now shows only 'Which columns?' and '2 of 2'.",
      "Todo and Done are checked; footer shows Back (enabled), Skip and Submit (enabled).",
    ],
  });

  await user.click(pane.getByRole("button", { name: "Submit" }));
  expect(prompts[1]).toBe("Which layout?: Swimlanes per agent\nWhich columns?: Todo, Done");
  await pane.findByRole("button", { name: "Stop" });
  await captureDocument(iframeDoc, {
    name: "ai-options-03-submitted",
    expectations: [
      "The answers appear as a new user message under the card.",
      "The card's inputs are greyed out and the pane shows Stop while the agent works.",
    ],
  });
  wiki.disposeWikiShellIframe();
}, 60000);
