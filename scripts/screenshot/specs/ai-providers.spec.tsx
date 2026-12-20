import { render, within } from "@testing-library/react";
import { act } from "react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { emitEvent, setCommandHandler } from "../../../tests/setup";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

// The OS keychain and the signed-in Supabase calls are not available in the
// test harness, so the key, usage and catalogue commands are stubbed here.
it("captures AI providers: usage meter, own keys, hosted model picker and the upgrade prompt", async () => {
  const runRequests: unknown[] = [];
  const saved = new Set(["anthropic"]);
  setCommandHandler("ai_provider_status", () => ({ available: true, version: "2.1.346 (Claude Code)", error: null }));
  setCommandHandler("ai_run", (args) => {
    runRequests.push(args?.request);
    return { runId: `r${runRequests.length}` };
  });
  setCommandHandler("ai_usage", () => ({ plan: "free", usedTokens: 0, billedUsd: 0, spendLimitUsd: null, includedUsd: 0, resetsAt: null }));
  setCommandHandler("ai_key_status", () =>
    ["anthropic", "openai", "openrouter", "custom"].map((provider) => ({ provider, configured: saved.has(provider), baseUrl: null })),
  );
  setCommandHandler("ai_set_key", (args) => {
    saved.add(String(args?.provider));
    return null;
  });
  setCommandHandler("ai_test_connection", () => ["claude-haiku-4-5", "claude-sonnet-4-5"]);
  setCommandHandler("ai_hosted_models", () => [
    { id: "luna", provider: "anthropic", tier: "sync", locked: false },
    { id: "claude-opus", provider: "anthropic", tier: "pro", locked: true },
    { id: "gpt-large", provider: "openai", tier: "pro", locked: true },
  ]);

  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open();
  await iframeQueries.findByText("Changes are persisted in the selected wiki folder.");

  await user.click(await iframeQueries.findByRole("button", { name: /^Agents/ }));
  await user.click(iframeQueries.getByRole("button", { name: "Agent settings" }));
  await user.click(iframeQueries.getByRole("button", { name: "AI providers…" }));
  const dialog = within(await iframeQueries.findByRole("dialog", { name: "AI providers" }));
  await dialog.findByText("172,400 of 200,000 tokens this month");
  const anthropic = within(dialog.getByRole("group", { name: "Anthropic" }));
  await anthropic.findByText("Saved");
  await user.click(anthropic.getByRole("button", { name: "Test" }));
  await anthropic.findByText("Connected · 2 models");
  const openai = within(dialog.getByRole("group", { name: "OpenAI" }));
  await user.type(openai.getByLabelText("OpenAI API key"), "sk-test-123");
  await captureDocument(iframeDoc, {
    name: "ai-providers-01-dialog",
    expectations: [
      "A dialog titled 'AI providers' shows a 'Tiddly AI' section with a mostly filled progress bar, '172,400 of 200,000 tokens this month' and an 'Upgrade' button.",
      "Under 'Your API keys', the Anthropic card shows a 'Saved' badge, Test and Remove buttons, and 'Connected · 2 models'.",
      "The OpenAI card shows 'Not set', a masked password field with typed dots, and a Save button.",
    ],
  });

  await user.click(openai.getByRole("button", { name: "Save" }));
  await openai.findByText("Saved");
  const custom = within(dialog.getByRole("group", { name: "Custom endpoint" }));
  await user.type(custom.getByLabelText("Custom endpoint base URL"), "http://localhost:11434/v1");
  await captureDocument(iframeDoc, {
    name: "ai-providers-02-saved-and-custom",
    expectations: [
      "The OpenAI card now shows a 'Saved' badge with Test and Remove buttons, and its key field is empty.",
      "The Custom endpoint card shows 'http://localhost:11434/v1' in a base URL field above an optional key field.",
    ],
  });
  await user.keyboard("{Escape}");

  const orchestrator = within(await iframeQueries.findByRole("group", { name: "Orchestrator" }));
  await user.type(orchestrator.getByPlaceholderText(/ask the agent/i), "Open a chat called Notes{Enter}");
  act(() => {
    emitEvent("ai-event", { runId: "r1", event: { kind: "toolUse", id: "t1", name: "mcp__tiddly__open_chat", input: { title: "Notes", prompt: "" } } });
    emitEvent("ai-event", { runId: "r1", event: { kind: "done", result: "Opened Notes.", isError: false, providerSessionId: "s1", costUsd: null } });
    emitEvent("ai-exit", { runId: "r1", exitCode: 0, error: null });
  });
  const chat = within(await iframeQueries.findByRole("region", { name: "Notes" }));
  await user.click(chat.getByRole("button", { name: "Configure" }));
  const config = within(await iframeQueries.findByRole("dialog", { name: "Configure Notes" }));
  await user.selectOptions(config.getByRole("combobox", { name: "Provider" }), "Tiddly AI");
  const model = await config.findByRole("combobox", { name: "Model" });
  expect((config.getByRole("option", { name: "claude-opus · upgrade" }) as HTMLOptionElement).disabled).toBe(true);
  await user.selectOptions(model, "luna");
  expect((config.getByRole("combobox", { name: "Provider" }) as HTMLSelectElement).value).toBe("hosted");
  expect((model as HTMLSelectElement).value).toBe("luna");
  await captureDocument(iframeDoc, {
    name: "ai-providers-03-hosted-model",
    expectations: [
      "The 'Configure Notes' dialog shows Provider 'Tiddly AI' and, below it, a Model select reading 'luna'.",
    ],
  });
  await user.keyboard("{Escape}");
  await chat.findByText("Tiddly AI · luna");

  await user.type(chat.getByPlaceholderText(/ask the agent/i), "Summarise my week{Enter}");
  expect(runRequests.at(-1)).toMatchObject({ provider: "hosted", model: "luna" });
  act(() => {
    emitEvent("ai-event", { runId: `r${runRequests.length}`, event: { kind: "quota", remaining: 0, upgradeRequired: true } });
    emitEvent("ai-event", {
      runId: `r${runRequests.length}`,
      event: { kind: "done", result: "", isError: true, providerSessionId: null, costUsd: null },
    });
    emitEvent("ai-exit", { runId: `r${runRequests.length}`, exitCode: 1, error: "monthly AI token budget exhausted" });
  });
  await chat.findByRole("button", { name: "Upgrade" });
  await chat.findByText("monthly AI token budget exhausted");
  await captureDocument(iframeDoc, {
    name: "ai-providers-04-upgrade-prompt",
    expectations: [
      "The Notes window's status line reads 'Tiddly AI · luna'.",
      "The reply shows the red error 'monthly AI token budget exhausted'.",
      "A bordered strip reads 'This model or usage needs a paid plan.' with an 'Upgrade' button on its right.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 90000);
