import { render, waitFor, within } from "@testing-library/react";
import path from "node:path";
import { act } from "react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { emitEvent, setCommandHandler } from "../../../tests/setup";
import { TestWiki, Verifier } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

const done = (runId: string, result: string) => {
  emitEvent("ai-event", {
    runId,
    event: { kind: "done", result, isError: false, providerSessionId: `s-${runId}`, costUsd: null },
  });
  emitEvent("ai-exit", { runId, exitCode: 0, error: null });
};
const tool = (runId: string, name: string, input: Record<string, unknown>) =>
  emitEvent("ai-event", {
    runId,
    event: { kind: "toolUse", id: `${runId}-${name}`, name: `mcp__tiddly__${name}`, input },
  });

it("captures chats messaging the orchestrator and tracking their own card on the board", async () => {
  const runRequests: { prompt: string; systemPrompt?: string; chatTools?: boolean }[] = [];
  setCommandHandler("ai_provider_status", () => ({ available: true, version: "2.1.346 (Claude Code)", error: null }));
  setCommandHandler("ai_run", (args) => {
    runRequests.push(args?.request);
    return { runId: `r${runRequests.length}` };
  });
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open();
  await iframeQueries.findByText("Changes are persisted in the selected wiki folder.");
  await user.click(await iframeQueries.findByRole("button", { name: /^AI Agents/ }));
  const orchestrator = within(await iframeQueries.findByRole("group", { name: "Orchestrator" }));

  await user.type(orchestrator.getByPlaceholderText(/ask the agent/i), "Start a reading list chat{Enter}");
  act(() => tool("r1", "open_chat", { title: "Reading list", prompt: "Draft a reading list" }));
  const chat = within(await iframeQueries.findByRole("region", { name: "Reading list" }));
  act(() => done("r1", "Opened it."));
  await waitFor(() => expect(runRequests[1]?.prompt).toBe("Draft a reading list"));
  expect(runRequests[1].chatTools).toBe(true);
  expect(runRequests[1].systemPrompt).toContain('Other chats you can reach with send_message: "Orchestrator"');

  act(() => {
    tool("r2", "add_task", { title: "Shortlist five books", brief: "Pick five from the list" });
    tool("r2", "send_message", {
      to: "Orchestrator",
      message: "Shortlist is on the board.",
      task: "Shortlist five books",
    });
    done("r2", "Here is the list, and I am shortlisting next.");
  });
  await chat.findByText("Message to Orchestrator");
  await waitFor(() => expect(runRequests[2]?.prompt).toBe('Message from "Reading list": Shortlist is on the board.'));
  const card = path.join(wiki.tiddlersDir, "Shortlist five books.tid");
  await waitFor(() => expect(Verifier.tiddlerContains(card, "agent-owner: Reading list")).toBe(true), {
    timeout: 15000,
  });
  await orchestrator.findByText('Message from "Reading list": Shortlist is on the board.');
  await captureDocument(iframeDoc, {
    name: "ai-messaging-01-message",
    expectations: [
      "The Reading list window shows 'Added card Shortlist five books' and 'Message to Orchestrator' tool lines above its reply bubble, outside it.",
      "The Orchestrator shows a user-side bubble reading 'Message from \"Reading list\": Shortlist is on the board.' and is working on it.",
    ],
  });

  act(() => {
    tool("r3", "send_message", { to: "Reading list", message: "Thanks, carry on." });
    done("r3", "Acknowledged.");
  });
  await waitFor(() => expect(runRequests[3]?.prompt).toBe('Message from "Orchestrator": Thanks, carry on.'));
  await chat.findByText('Message from "Orchestrator": Thanks, carry on.');
  await captureDocument(iframeDoc, {
    name: "ai-messaging-02-reply",
    expectations: [
      "The Reading list window shows the Orchestrator's answer as a new user-side bubble and is working on it.",
    ],
  });

  await user.click(iframeQueries.getByRole("button", { name: "Minimise agents" }));
  await user.click(chat.getByRole("button", { name: "Close chat" }));
  await user.click(await iframeQueries.findByRole("button", { name: "Agent board" }));
  const todo = within(await iframeQueries.findByRole("region", { name: "Todo" }));
  await user.click(await todo.findByRole("button", { name: "Thread (1)" }));
  await todo.findByText("To Orchestrator: Shortlist is on the board.");
  await captureDocument(iframeDoc, {
    name: "ai-messaging-03-board-thread",
    expectations: [
      "In the Todo column, the 'Shortlist five books' card shows a 'Reading list' owner badge instead of a provider badge.",
      "Its open thread lists 'Reading list: To Orchestrator: Shortlist is on the board.'",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
