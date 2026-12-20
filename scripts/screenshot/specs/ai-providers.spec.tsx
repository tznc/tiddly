import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { emitEvent, setCommandHandler } from "../../../tests/setup";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

// The OS keychain and the signed-in Supabase calls are not available in the
// test harness, so the key, usage and catalogue commands are stubbed here.
it("captures the hosted model picker and the upgrade prompt", async () => {
  const runRequests: unknown[] = [];
  setCommandHandler("ai_provider_status", () => ({ available: true, version: "2.1.346 (Claude Code)", error: null }));
  setCommandHandler("ai_run", (args) => {
    runRequests.push(args?.request);
    return { runId: `r${runRequests.length}` };
  });
  setCommandHandler("ai_usage", () => ({
    plan: "free",
    usedTokens: 0,
    billedUsd: 0,
    spendLimitUsd: null,
    includedUsd: 0,
    resetsAt: null,
  }));
  const prices = { input: 1, output: 5, cacheWrite: null, cacheRead: 0.1 };
  setCommandHandler("ai_hosted_models", () => [
    { id: "luna", provider: "anthropic", tier: "sync", locked: false, list: prices, tiddly: prices },
    { id: "claude-opus", provider: "anthropic", tier: "pro", locked: true, list: prices, tiddly: prices },
    { id: "gpt-large", provider: "openai", tier: "pro", locked: true, list: prices, tiddly: prices },
  ]);
  setCommandHandler("ai_key_status", () =>
    ["anthropic", "openai", "openrouter", "custom"].map((provider) => ({ provider, configured: false, baseUrl: null })),
  );

  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open();
  await iframeQueries.findByText("Changes are persisted in the selected wiki folder.");

  await user.click(await iframeQueries.findByRole("button", { name: /^Agents/ }));
  await user.click(iframeQueries.getByRole("button", { name: "Agent settings" }));
  await user.click(iframeQueries.getByRole("button", { name: "AI providers…" }));
  const settings = within(await screen.findByRole("dialog", { name: "Settings" }));
  expect(settings.getByRole("tab", { name: "AI" }).getAttribute("aria-selected")).toBe("true");
  await settings.findByText("Hosted AI needs the Sync or Pro plan. Your own keys below still work.");
  await captureDocument(document, {
    name: "ai-providers-00-settings-tab",
    expectations: ["'AI providers…' in Agent settings opened the shell Settings dialog with the AI tab selected."],
  });
  await userEvent.setup().keyboard("{Escape}");
  await user.click(iframeQueries.getByRole("button", { name: "Agent settings" }));
  const orchestrator = within(await iframeQueries.findByRole("group", { name: "Orchestrator" }));
  await user.type(orchestrator.getByPlaceholderText(/ask the agent/i), "Open a chat called Notes{Enter}");
  act(() => {
    emitEvent("ai-event", {
      runId: "r1",
      event: { kind: "toolUse", id: "t1", name: "mcp__tiddly__open_chat", input: { title: "Notes", prompt: "" } },
    });
    emitEvent("ai-event", {
      runId: "r1",
      event: { kind: "done", result: "Opened Notes.", isError: false, providerSessionId: "s1", costUsd: null },
    });
    emitEvent("ai-exit", { runId: "r1", exitCode: 0, error: null });
  });
  const chat = within(await iframeQueries.findByRole("region", { name: "Notes" }));
  await user.click(chat.getByRole("button", { name: "Configure" }));
  const config = within(await iframeQueries.findByRole("dialog", { name: "Configure Notes" }));
  await user.selectOptions(config.getByRole("combobox", { name: "Provider" }), "Tiddly AI");
  const model = await config.findByRole("combobox", { name: "Model" });
  expect((config.getByRole("option", { name: "claude-opus · Pro" }) as HTMLOptionElement).disabled).toBe(true);
  await user.selectOptions(model, "luna");
  expect((config.getByRole("combobox", { name: "Provider" }) as HTMLSelectElement).value).toBe("hosted");
  expect((model as HTMLSelectElement).value).toBe("luna");
  await captureDocument(iframeDoc, {
    name: "ai-providers-01-hosted-model",
    expectations: [
      "The 'Configure Notes' dialog shows Provider 'Tiddly AI' and, below it, a Model select reading 'luna'.",
    ],
  });
  await user.keyboard("{Escape}");
  await chat.findByText("Tiddly AI · luna");

  await user.type(chat.getByPlaceholderText(/ask the agent/i), "Summarise my week{Enter}");
  expect(runRequests.at(-1)).toMatchObject({ provider: "hosted", model: "luna" });
  act(() => {
    emitEvent("ai-event", {
      runId: `r${runRequests.length}`,
      event: { kind: "quota", remaining: 0, upgradeRequired: true },
    });
    emitEvent("ai-event", {
      runId: `r${runRequests.length}`,
      event: { kind: "done", result: "", isError: true, providerSessionId: null, costUsd: null },
    });
    emitEvent("ai-exit", {
      runId: `r${runRequests.length}`,
      exitCode: 1,
      error: "hosted AI requires the Sync or Pro plan",
    });
  });
  await chat.findByRole("button", { name: "Upgrade" });
  await chat.findByText("hosted AI requires the Sync or Pro plan");
  await captureDocument(iframeDoc, {
    name: "ai-providers-02-upgrade-prompt",
    expectations: [
      "The Notes window's status line reads 'Tiddly AI · luna'.",
      "The reply shows the red error 'hosted AI requires the Sync or Pro plan'.",
      "A bordered strip reads 'This needs the Sync or Pro plan.' with an 'Upgrade' button on its right.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 90000);
