import { render, waitFor, within } from "@testing-library/react";
import path from "node:path";
import { act } from "react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { emitEvent, setCommandHandler } from "../../../tests/setup";
import { TestWiki, Verifier } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures the agent chat dock: orchestrator, new chats, minimise, delete and the orchestrator provider setting", async () => {
  const runRequests: unknown[] = [];
  setCommandHandler("ai_provider_status", (args) => ({
    available: true,
    version: args?.provider === "codex" ? "codex-cli 0.177.4" : "2.1.346 (Claude Code)",
    error: null,
  }));
  setCommandHandler("ai_run", (args) => {
    runRequests.push(args?.request);
    return { runId: `r${runRequests.length}` };
  });
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open();
  await iframeQueries.findByText("Changes are persisted in the selected wiki folder.");

  const tabLabels = Array.from(iframeDoc.querySelectorAll(".insp-tab"), (tab) => tab.textContent?.trim());
  expect(tabLabels.map((label) => label?.replace(/\d+$/, "").trim())).toEqual(["Info", "Backlinks"]);
  const toggle = await iframeQueries.findByRole("button", { name: /^Agents/ });
  await captureDocument(iframeDoc, {
    name: "ai-dock-01-collapsed",
    expectations: [
      "The inspector shows only Info and Backlinks tabs.",
      "A collapsed 'Agents' bar with an up chevron sits fixed at the bottom-right corner of the window.",
    ],
  });

  await user.click(toggle);
  const list = within(iframeQueries.getByRole("list", { name: "Agent chats" }));
  await user.click(list.getByRole("button", { name: "Orchestrator" }));
  const orchestrator = within(await iframeQueries.findByRole("region", { name: "Orchestrator" }));
  await orchestrator.findByText(/2\.1\.346 \(Claude Code\)/);
  await user.type(orchestrator.getByPlaceholderText(/ask the agent/i), "Add a tiddler listing my open questions");
  await captureDocument(iframeDoc, {
    name: "ai-dock-02-orchestrator",
    expectations: [
      "The Agents panel is expanded with a settings gear followed by a minus (minimise) icon on the right of its bar, listing 'Orchestrator' (no delete button) above a 'New chat' button.",
      "An 'Orchestrator' chat window is docked to the left of the panel, with no Claude/Codex switch, and its status line reads '2.1.346 (Claude Code) · set in Agent settings'.",
      "The window's prompt box holds the typed question next to a square send-arrow icon button (no 'Send' text).",
    ],
  });

  await user.hover(orchestrator.getByRole("button", { name: "Send" }));
  await iframeQueries.findByRole("tooltip");
  await captureDocument(iframeDoc, {
    name: "ai-dock-02a-send-tooltip",
    expectations: ["A dark tooltip above the send icon reads 'Send (Enter) · new line (Shift+Enter)'."],
  });
  await user.type(orchestrator.getByPlaceholderText(/ask the agent/i), "{Enter}");
  await orchestrator.findByRole("button", { name: "Stop" });
  expect(runRequests[0]).toMatchObject({ provider: "claude", prompt: "Add a tiddler listing my open questions" });
  act(() => {
    emitEvent("ai-event", { runId: "r1", event: { kind: "toolUse", id: "t1", name: "Write", input: { file_path: "/w/tiddlers/Open questions.tid" } } });
    emitEvent("ai-event", { runId: "r1", event: { kind: "textDelta", text: "I created Open questions with " } });
  });
  await orchestrator.findByText("Write Open questions.tid");
  await captureDocument(iframeDoc, {
    name: "ai-dock-03-streaming",
    expectations: [
      "The user's message is a shaded bubble on the right; the reply is a bordered bubble on the left holding a monospace 'Write Open questions.tid' tool line and partial text.",
      "A spinning loader sits after the window title and in the Agents bar badge; the send icon is replaced by a square Stop icon.",
    ],
  });

  act(() => {
    emitEvent("ai-event", { runId: "r1", event: { kind: "done", result: "I created Open questions with three items.", isError: false, providerSessionId: "s1", costUsd: 0.01 } });
    emitEvent("ai-exit", { runId: "r1", exitCode: 0, error: null });
  });
  await orchestrator.findByText("I created Open questions with three items.");
  const historyFile = path.join(wiki.tiddlersDir, "$__agents_orchestrator_history.tid");
  await waitFor(() => expect(Verifier.tiddlerContains(historyFile, "I created Open questions with three items.")).toBe(true), {
    timeout: 15000,
  });

  await user.click(iframeQueries.getByRole("button", { name: "New chat" }));
  const chat = within(await iframeQueries.findByRole("region", { name: "Chat 1" }));
  await user.click(chat.getByRole("button", { name: "Configure" }));
  const config = within(await iframeQueries.findByRole("dialog", { name: "Configure Chat 1" }));
  await captureDocument(iframeDoc, {
    name: "ai-dock-04a-configure",
    expectations: [
      "A centred dialog titled 'Configure Chat 1' explains that switching provider starts a new session.",
      "It shows a Provider row with Claude active and Codex next to it.",
    ],
  });
  await user.click(config.getByRole("button", { name: "Codex" }));
  await chat.findByText("codex-cli 0.177.4");
  await user.click(orchestrator.getByRole("button", { name: "Minimise chat" }));
  expect(orchestrator.queryByPlaceholderText(/ask the agent/i)).toBeNull();
  await captureDocument(iframeDoc, {
    name: "ai-dock-04-two-windows",
    expectations: [
      "The list shows 'Orchestrator' and 'Chat 1'.",
      "Two windows sit side by side left of the panel: the Orchestrator minimised to its header bar, and 'Chat 1' open with gear, minus and close icons, each centred, in its header (no Claude/Codex switch), showing 'codex-cli 0.177.4'.",
    ],
  });

  await user.click(chat.getByRole("button", { name: "Close chat" }));
  expect(iframeQueries.queryByRole("region", { name: "Chat 1" })).toBeNull();
  await user.click(list.getByRole("button", { name: "Delete Chat 1" }));
  expect(list.getAllByRole("listitem")).toHaveLength(1);
  await captureDocument(iframeDoc, {
    name: "ai-dock-05-deleted",
    expectations: [
      "Chat 1's window is gone and the list holds only 'Orchestrator', which has no delete button.",
      "The minimised Orchestrator window remains docked left of the panel.",
    ],
  });

  await user.click(iframeQueries.getByRole("button", { name: "Agent settings" }));
  const settings = within(iframeQueries.getByRole("group", { name: "Orchestrator provider" }));
  await user.click(settings.getByRole("button", { name: "Codex" }));
  const configFile = path.join(wiki.tiddlersDir, "$__config_tiddly-ai_orchestrator-provider.tid");
  await waitFor(() => expect(Verifier.tiddlerContains(configFile, "codex")).toBe(true), { timeout: 15000 });
  await user.click(orchestrator.getByRole("button", { name: "Expand chat" }));
  await orchestrator.findByText(/codex-cli 0\.177\.4/);
  expect(orchestrator.getByText("I created Open questions with three items.")).toBeTruthy();
  await captureDocument(iframeDoc, {
    name: "ai-dock-06-settings-provider",
    expectations: [
      "The Agents panel shows an 'Orchestrator provider' switch under a pressed settings gear, with Codex active.",
      "The Orchestrator window now reads 'codex-cli 0.177.4 · set in Agent settings' and still shows the earlier conversation.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
