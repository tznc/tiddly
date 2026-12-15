import { render, waitFor, within } from "@testing-library/react";
import path from "node:path";
import { act } from "react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { emitEvent, setCommandHandler } from "../../../tests/setup";
import { TestWiki, Verifier } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures a streamed Claude Code reply in the Agent inspector tab", async () => {
  const runRequests: unknown[] = [];
  setCommandHandler("ai_provider_status", (args) => ({
    available: true,
    version: args?.provider === "codex" ? "codex-cli 0.177.4" : "2.1.346 (Claude Code)",
    error: null,
  }));
  setCommandHandler("ai_run", (args) => {
    runRequests.push(args?.request);
    return { runId: "r1" };
  });
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open();
  await iframeQueries.findByText("Changes are persisted in the selected wiki folder.");

  const tabLabels = Array.from(iframeDoc.querySelectorAll(".insp-tab"), (tab) => tab.textContent?.trim());
  expect(tabLabels.map((label) => label?.replace(/\d+$/, "").trim())).toEqual(["Info", "Backlinks", "Agent"]);
  const agentTab = await iframeQueries.findByText((_, element) => element?.tagName === "BUTTON" && element.textContent?.trim() === "Agent");
  await user.click(agentTab);
  await iframeQueries.findByText("2.1.346 (Claude Code)");
  await user.type(iframeQueries.getByPlaceholderText(/ask the agent/i), "Add a tiddler listing my open questions");
  await captureDocument(iframeDoc, {
    name: "ai-chat-01-ready",
    expectations: [
      "The inspector tab row shows Info, Backlinks and Agent, with Agent active.",
      "A 'New chat' button sits above the 'Orchestrator' pane, whose header shows a collapse chevron and a Claude/Codex switch with Claude active, and no close X.",
      "The prompt input at the bottom holds the typed question next to a Send button.",
    ],
  });

  await user.click(iframeQueries.getByRole("button", { name: "Send" }));
  await iframeQueries.findByRole("button", { name: "Stop" });
  expect(runRequests[0]).toMatchObject({ provider: "claude", prompt: "Add a tiddler listing my open questions" });
  act(() => {
    emitEvent("ai-event", { runId: "r1", event: { kind: "toolUse", id: "t1", name: "Write", input: { file_path: "/w/tiddlers/Open questions.tid" } } });
    emitEvent("ai-event", { runId: "r1", event: { kind: "textDelta", text: "I created Open questions with " } });
  });
  await iframeQueries.findByText("Write Open questions.tid");
  await captureDocument(iframeDoc, {
    name: "ai-chat-02-streaming",
    expectations: [
      "The user's message appears in a shaded bubble.",
      "Below it, a monospace line 'Write Open questions.tid' shows the tool the agent used, followed by partial reply text.",
      "The Send button is replaced by a Stop button while the run is in progress.",
    ],
  });

  act(() => {
    emitEvent("ai-event", { runId: "r1", event: { kind: "done", result: "I created Open questions with three items.", isError: false, providerSessionId: "s1", costUsd: 0.01 } });
    emitEvent("ai-exit", { runId: "r1", exitCode: 0, error: null });
  });
  await iframeQueries.findByText("I created Open questions with three items.");
  await iframeQueries.findByRole("button", { name: "Send" });
  const historyFile = path.join(wiki.tiddlersDir, "$__agents_orchestrator_history.tid");
  await waitFor(() => expect(Verifier.tiddlerContains(historyFile, "I created Open questions with three items.")).toBe(true), {
    timeout: 15000,
  });
  await captureDocument(iframeDoc, {
    name: "ai-chat-03-done",
    expectations: [
      "The assistant reply shows the full final text.",
      "The Stop button has returned to Send.",
    ],
  });

  await user.click(iframeQueries.getByRole("button", { name: "New chat" }));
  const second = within(iframeQueries.getAllByRole("region")[1]);
  await user.click(second.getByRole("button", { name: "Codex" }));
  await second.findByText("codex-cli 0.177.4");
  await captureDocument(iframeDoc, {
    name: "ai-chat-04-split",
    expectations: [
      "Two panes are stacked vertically in the Agent tab: 'Orchestrator' with the finished conversation above 'Chat 1', which has a close X.",
      "Chat 1's header has Codex active and shows 'codex-cli 0.177.4' under it.",
      "Each open pane keeps its own prompt input and Send button.",
    ],
  });

  const first = within(iframeQueries.getAllByRole("region")[0]);
  await user.click(first.getByRole("button", { name: "Minimise chat" }));
  expect(first.queryByPlaceholderText(/ask the agent/i)).toBeNull();
  await captureDocument(iframeDoc, {
    name: "ai-chat-05-minimised",
    expectations: [
      "The Orchestrator pane is collapsed to a single header row with a right-pointing chevron.",
      "Chat 1 fills the rest of the Agent tab below it.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
