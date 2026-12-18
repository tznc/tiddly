import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AiSettingsDialog } from "./ai-settings";
import type { AiUsage, TiddlyAiApi } from "./client";

const keyRows = (configured: string[] = []) =>
  (["anthropic", "openai", "openrouter", "custom"] as const).map((provider) => ({
    provider,
    configured: configured.includes(provider),
    baseUrl: provider === "custom" && configured.includes("custom") ? "http://localhost:11434/v1" : null,
  }));

const fakeApi = (usage: AiUsage | Error, configured: string[] = []) => {
  const api: TiddlyAiApi = {
    run: vi.fn(),
    complete: vi.fn(),
    status: vi.fn(),
    usage: vi.fn(async () => {
      if (usage instanceof Error) throw usage;
      return usage;
    }),
    listModels: vi.fn(async () => ["m1", "m2"]),
    keys: {
      status: vi.fn(async () => keyRows(configured)),
      set: vi.fn(async () => {}),
      clear: vi.fn(async () => {}),
    },
  };
  render(<AiSettingsDialog api={api} onOpenChange={() => {}} open />);
  return { api, user: userEvent.setup() };
};

const row = (name: string) => within(screen.getByRole("group", { name }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("AiSettingsDialog", () => {
  it("meters free usage and offers an upgrade near the budget", async () => {
    const post = vi.spyOn(window.parent, "postMessage").mockImplementation(() => {});
    const { user } = fakeApi({ plan: "free", usedTokens: 180000, limitTokens: 200000 });
    expect(await screen.findByText("180,000 of 200,000 tokens this month")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("90");
    await user.click(screen.getByRole("button", { name: "Upgrade" }));
    expect(post).toHaveBeenCalledWith({ type: "tiddly:open-sync" }, "*");
  });

  it("shows paid usage as metered with no ceiling and no upgrade", async () => {
    fakeApi({ plan: "paid", usedTokens: 1234567, limitTokens: null });
    expect(await screen.findByText("1,234,567 tokens this month · no limit")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Upgrade" })).toBeNull();
  });

  it("asks signed-out users to sign in for hosted models", async () => {
    const post = vi.spyOn(window.parent, "postMessage").mockImplementation(() => {});
    const { user } = fakeApi(new Error("Sign in to use hosted models."));
    await user.click(await screen.findByRole("button", { name: "Sign in" }));
    expect(post).toHaveBeenCalledWith({ type: "tiddly:open-sync" }, "*");
  });

  it("saves a key, then shows it as saved without revealing it", async () => {
    const { api, user } = fakeApi({ plan: "free", usedTokens: 0, limitTokens: 200000 });
    const openai = row("OpenAI");
    expect(await openai.findByText("Not set")).toBeTruthy();
    vi.mocked(api.keys!.status).mockResolvedValue(keyRows(["openai"]));
    await user.type(openai.getByLabelText("OpenAI API key"), "sk-1");
    await user.click(openai.getByRole("button", { name: "Save" }));
    expect(api.keys!.set).toHaveBeenCalledWith("openai", "sk-1", undefined);
    expect(await openai.findByText("Saved")).toBeTruthy();
    expect((openai.getByLabelText("OpenAI API key") as HTMLInputElement).value).toBe("");
  });

  it("saves a custom endpoint with its base URL and an optional key", async () => {
    const { api, user } = fakeApi({ plan: "free", usedTokens: 0, limitTokens: 200000 });
    const custom = row("Custom endpoint");
    await user.type(await custom.findByLabelText("Custom endpoint base URL"), "http://localhost:11434/v1");
    await user.click(custom.getByRole("button", { name: "Save" }));
    expect(api.keys!.set).toHaveBeenCalledWith("custom", "", "http://localhost:11434/v1");
  });

  it("tests and removes a saved key", async () => {
    const { api, user } = fakeApi({ plan: "free", usedTokens: 0, limitTokens: 200000 }, ["anthropic"]);
    const anthropic = row("Anthropic");
    await user.click(await anthropic.findByRole("button", { name: "Test" }));
    expect(await anthropic.findByText("Connected · 2 models")).toBeTruthy();
    vi.mocked(api.listModels!).mockRejectedValueOnce(new Error("HTTP 401: bad key"));
    await user.click(anthropic.getByRole("button", { name: "Test" }));
    expect(await anthropic.findByText("HTTP 401: bad key")).toBeTruthy();
    await user.click(anthropic.getByRole("button", { name: "Remove" }));
    expect(api.keys!.clear).toHaveBeenCalledWith("anthropic");
  });
});
