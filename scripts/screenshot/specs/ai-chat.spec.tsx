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
  const orchestrator = within(await iframeQueries.findByRole("tabpanel", { name: "Orchestrator" }));
  await orchestrator.findByText(/2\.1\.346 \(Claude Code\)/);
  await user.type(orchestrator.getByPlaceholderText(/ask the agent/i), "Add a tiddler listing my open questions");
  await captureDocument(iframeDoc, {
    name: "ai-dock-02-orchestrator",
    expectations: [
      "The expanded Agents panel has a cog then a minus icon on the right of its bar, an 'Orchestrator' tab, and a 'New chat… type and press Enter' input at the bottom.",
      "The Orchestrator conversation sits inside the panel (no separate window); its status line reads '2.1.346 (Claude Code) · set in Agent settings'.",
      "Its prompt is a borderless shaded box: the typed question on the top row, a round send-arrow icon right-aligned on the bottom row.",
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
      "A spinning loader sits on the Orchestrator tab and in the Agents bar badge; the send icon is replaced by a square Stop icon.",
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

  await user.type(iframeQueries.getByRole("textbox", { name: "New chat" }), "Draft a reading list{Enter}");
  const chat = within(await iframeQueries.findByRole("region", { name: "Chat 1" }));
  await chat.findByText("Draft a reading list");
  act(() => {
    emitEvent("ai-event", { runId: "r2", event: { kind: "done", result: "Here is a list.", isError: false, providerSessionId: "s2", costUsd: null } });
    emitEvent("ai-exit", { runId: "r2", exitCode: 0, error: null });
  });
  await chat.findByText("Here is a list.");
  await user.click(chat.getByRole("button", { name: "Configure" }));
  const config = within(await iframeQueries.findByRole("dialog", { name: "Configure Chat 1" }));
  await captureDocument(iframeDoc, {
    name: "ai-dock-04a-configure",
    expectations: [
      "A centred dialog titled 'Configure Chat 1' explains that switching provider starts a new session.",
      "It shows a 'Provider' label next to a dropdown select reading 'Claude' with a down chevron.",
    ],
  });
  await user.selectOptions(config.getByRole("combobox", { name: "Provider" }), "Codex");
  await user.keyboard("{Escape}");
  await chat.findByText("codex-cli 0.177.4");
  await captureDocument(iframeDoc, {
    name: "ai-dock-04-new-chat",
    expectations: [
      "The panel's list shows 'Chat 1' above the Orchestrator tab; the New chat input is empty again.",
      "A 'Chat 1' window left of the panel has cog, minus and close icons, each centred, and shows 'codex-cli 0.177.4'.",
      "Chat 1 has no messages: switching it to Codex started a new conversation.",
    ],
  });

  await user.click(chat.getByRole("button", { name: "Close chat" }));
  expect(iframeQueries.queryByRole("region", { name: "Chat 1" })).toBeNull();
  await user.click(list.getByRole("button", { name: "Delete Chat 1" }));
  expect(list.queryAllByRole("listitem")).toHaveLength(0);
  await captureDocument(iframeDoc, {
    name: "ai-dock-05-deleted",
    expectations: ["Chat 1's window is gone and the panel shows only the Orchestrator tab and the New chat input."],
  });

  await user.click(iframeQueries.getByRole("button", { name: "Agent settings" }));
  await user.selectOptions(iframeQueries.getByRole("combobox", { name: "Orchestrator provider" }), "Codex");
  expect((iframeQueries.getByRole("combobox", { name: "Orchestrator provider" }) as HTMLSelectElement).value).toBe("codex");
  const configFile = path.join(wiki.tiddlersDir, "$__config_tiddly-ai_orchestrator-provider.tid");
  await waitFor(() => expect(Verifier.tiddlerContains(configFile, "codex")).toBe(true), { timeout: 15000 });
  await orchestrator.findByText(/codex-cli 0\.177\.4/);
  expect(orchestrator.getByText("I created Open questions with three items.")).toBeTruthy();
  await captureDocument(iframeDoc, {
    name: "ai-dock-06-settings-provider",
    expectations: [
      "Under the cog, the Agents panel shows 'Orchestrator provider' with a dropdown select reading 'Codex'.",
      "The Orchestrator tab now reads 'codex-cli 0.177.4 · set in Agent settings' and still shows the earlier conversation.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
