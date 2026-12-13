import { render } from "@testing-library/react";
import { act } from "react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { emitEvent, setCommandHandler } from "../../../tests/setup";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures a streamed Claude Code reply in the Agent inspector tab", async () => {
  const runRequests: unknown[] = [];
  setCommandHandler("ai_provider_status", () => ({ available: true, version: "2.1.346 (Claude Code)", error: null }));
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
  await user.type(iframeQueries.getByPlaceholderText(/ask claude/i), "Add a tiddler listing my open questions");
  await captureDocument(iframeDoc, {
    name: "ai-chat-01-ready",
    expectations: [
      "The inspector tab row shows Info, Backlinks and Agent, with Agent active.",
      "The header shows the detected Claude Code version and a 'New chat' button.",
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
  await captureDocument(iframeDoc, {
    name: "ai-chat-03-done",
    expectations: [
      "The assistant reply shows the full final text.",
      "The Stop button has returned to Send.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
