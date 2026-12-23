import { render, waitFor, within } from "@testing-library/react";
import { act } from "react";
import path from "node:path";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { emitEvent, setCommandHandler } from "../../../tests/setup";
import { TestWiki, Verifier } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures a board task card run by a subagent and reported to the orchestrator", async () => {
  const requests: { prompt: string; provider: string }[] = [];
  setCommandHandler("ai_provider_status", (args) => ({
    available: true,
    version: args?.provider === "codex" ? "codex-cli 0.177.4" : "2.1.346 (Claude Code)",
    error: null,
  }));
  setCommandHandler("ai_run", (args) => {
    requests.push(args?.request as { prompt: string; provider: string });
    return { runId: `r${requests.length}` };
  });
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open();
  await iframeQueries.findByText("Changes are persisted in the selected wiki folder.");

  await user.click(await iframeQueries.findByRole("button", { name: "Agent board" }));
  const column = (name: string) => within(iframeQueries.getByRole("region", { name }));
  await iframeQueries.findByRole("region", { name: "Needs input" });
  await user.type(iframeQueries.getByPlaceholderText("Task title"), "Collect links");
  await user.type(
    iframeQueries.getByPlaceholderText("What should the agent do?"),
    "Find five links about TiddlyWiki plugins",
  );
  const form = within(iframeQueries.getByPlaceholderText("Task title").closest("form")!);
  await user.click(form.getByRole("button", { name: "Codex" }));
  await captureDocument(iframeDoc, {
    name: "ai-board-01-new-task",
    expectations: [
      "The main area shows the board: an add-task row above four columns Todo, Running, Needs input and Done.",
      "The add-task row holds 'Collect links', its brief, a Claude/Codex switch with Codex active, and Add task.",
      "The AI Agents bar at the bottom right shows a kanban button before its arrow, and the sidebar has no Board item.",
    ],
  });

  await user.click(form.getByRole("button", { name: "Add task" }));
  await waitFor(() =>
    expect(requests[0]).toMatchObject({ prompt: "Find five links about TiddlyWiki plugins", provider: "codex" }),
  );
  await column("Running").findByText("Collect links");
  await user.click(await iframeQueries.findByRole("button", { name: /^AI Agents/ }));
  const chats = within(iframeQueries.getByRole("list", { name: "Agent chats" }));
  await user.click(chats.getByRole("button", { name: "Collect links" }));
  await iframeQueries.findByRole("region", { name: "Collect links" });
  act(() => {
    emitEvent("ai-event", {
      runId: "r1",
      event: { kind: "toolUse", id: "t1", name: "Bash", input: { command: "curl tiddlywiki.com" } },
    });
  });
  await captureDocument(iframeDoc, {
    name: "ai-board-02-running",
    expectations: [
      "The 'Collect links' card sits in the Running column with a Codex badge.",
      "The bottom-right AI Agents panel shows a spinner badge with 1 and lists 'Collect links', which has a spinner, above the Orchestrator.",
      "A 'Collect links' window docked left of it shows the brief as the user message and a 'Bash curl tiddlywiki.com' tool line.",
    ],
  });

  act(() => {
    emitEvent("ai-event", {
      runId: "r1",
      event: {
        kind: "done",
        result: "Found five plugin links and saved them.",
        isError: false,
        providerSessionId: "t1",
        costUsd: null,
      },
    });
    emitEvent("ai-exit", { runId: "r1", exitCode: 0, error: null });
  });
  await column("Done").findByText("Found five plugin links and saved them.");
  await waitFor(() =>
    expect(requests[1]?.prompt).toBe('Task "Collect links" is done.\nResult: Found five plugin links and saved them.'),
  );
  const card = path.join(wiki.tiddlersDir, "Collect links.tid");
  await waitFor(() => expect(Verifier.tiddlerContains(card, "agent-status: done")).toBe(true), { timeout: 15000 });
  await captureDocument(iframeDoc, {
    name: "ai-board-03-done",
    expectations: [
      "The card has moved to the Done column and shows the result text.",
      "The Orchestrator inside the panel shows the task notice as a user message and is working on it.",
    ],
  });

  await user.click(iframeQueries.getByRole("button", { name: "Card actions for Collect links" }));
  await iframeQueries.findByRole("button", { name: "Move to Todo" });
  await captureDocument(iframeDoc, {
    name: "ai-board-04-card-menu",
    expectations: [
      "A small menu opens under the Done card's actions (ellipsis) button with 'Move to Todo', 'Move to Needs input' and 'Archive'.",
      "The Done column header shows an 'Archive done' button next to its count.",
    ],
  });
  await user.keyboard("{Escape}");
  await user.click(column("Done").getByRole("button", { name: "Archive done" }));
  await waitFor(() => expect(column("Done").queryByText("Collect links")).toBeNull());
  await waitFor(() => expect(Verifier.tiddlerContains(card, "agent-archived: yes")).toBe(true), { timeout: 15000 });
  await captureDocument(iframeDoc, {
    name: "ai-board-05-archived",
    expectations: ["All four columns are empty and the Done count reads 0; the archived card is gone from the board."],
  });
  wiki.disposeWikiShellIframe();
}, 90000);
