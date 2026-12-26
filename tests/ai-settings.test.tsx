import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiUsage, HostedModel } from "../src/lib/api";

const api = vi.hoisted(() => ({
  aiUsage: vi.fn(),
  aiHostedModels: vi.fn(),
  aiKeyStatus: vi.fn(),
  aiSetKey: vi.fn(async () => {}),
  aiClearKey: vi.fn(async () => {}),
  aiTestConnection: vi.fn(async () => ["m1", "m2"]),
}));
vi.mock("../src/lib/api", () => api);
const opener = vi.hoisted(() => ({ openUrl: vi.fn(async () => {}) }));
vi.mock("@tauri-apps/plugin-opener", () => opener);

const { AiSettings } = await import("../src/AiSettings");

const FREE: AiUsage = {
  plan: "free",
  usedTokens: 0,
  billedUsd: 0,
  spendLimitUsd: null,
  includedUsd: 0,
  resetsAt: null,
};
const SYNC: AiUsage = {
  ...FREE,
  plan: "sync",
  billedUsd: 3.25,
  spendLimitUsd: 10,
  resetsAt: "2027-01-05T00:00:00+00:00",
};
const price = (input: number, output: number, cacheWrite: number | null, cacheRead: number | null) => ({
  input,
  output,
  cacheWrite,
  cacheRead,
});
const MODELS: HostedModel[] = [
  {
    id: "claude-sonnet-5-5",
    provider: "anthropic",
    tier: "sync",
    locked: false,
    list: price(2, 10, 2.5, 0.1),
    tiddly: price(2.2, 11, 2.75, 0.11),
  },
  {
    id: "gpt-6.3-astra",
    provider: "openai",
    tier: "pro",
    locked: true,
    list: price(8, 40, null, 0.4),
    tiddly: price(8.8, 44, null, 0.44),
  },
];
const keyRows = (configured: string[] = [], customUrl = "http://localhost:11434/v1") =>
  (["anthropic", "openai", "openrouter", "custom"] as const).map((provider) => ({
    provider,
    configured: configured.includes(provider),
    baseUrl: provider === "custom" && configured.includes(provider) ? customUrl : null,
  }));

const setup = (usage: AiUsage | Error, configured: string[] = []) => {
  api.aiUsage.mockImplementation(async () => {
    if (usage instanceof Error) throw usage;
    return usage;
  });
  api.aiHostedModels.mockResolvedValue(MODELS);
  api.aiKeyStatus.mockResolvedValue(keyRows(configured));
  render(<AiSettings />);
  return userEvent.setup();
};

const keyRow = (name: string) => within(screen.getByRole("group", { name }));

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("AI settings tab", () => {
  it("tells free users hosted AI needs a paid plan and links to pricing", async () => {
    const user = setup(FREE);
    expect(
      await screen.findByText("Hosted AI needs the Sync or Pro plan. Your own keys below still work."),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "See plans" }));
    expect(opener.openUrl).toHaveBeenCalledWith("https://tiddly.app/pricing/");
  });

  it("meters paid spend against the limit and manages billing on the web", async () => {
    const user = setup(SYNC);
    expect(await screen.findByText("$3.25 of $10.00 this month · resets Jan 5")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("33");
    await user.click(screen.getByRole("button", { name: "Manage billing" }));
    expect(opener.openUrl).toHaveBeenCalledWith("https://tiddly.app/account/");
  });

  it("asks signed-out users to sign in", async () => {
    const post = vi.spyOn(window, "postMessage").mockImplementation(() => {});
    const user = setup(new Error("Sign in to use hosted models."));
    await user.click(await screen.findByRole("button", { name: "Sign in" }));
    expect(post).toHaveBeenCalledWith({ type: "tiddly:open-sync" }, "*");
  });

  it("shows other usage errors with a retry instead of asking to sign in", async () => {
    const user = setup(new Error("Request failed: no network"));
    expect(await screen.findByText("Request failed: no network")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    api.aiUsage.mockResolvedValue(SYNC);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("progressbar")).toBeTruthy();
    expect(api.aiHostedModels).toHaveBeenCalledTimes(2);
  });

  it("shows the saved custom URL and saves a new key on its own", async () => {
    const user = setup(FREE, ["custom"]);
    const custom = keyRow("Custom endpoint");
    const url = custom.getByLabelText("Custom endpoint base URL") as HTMLInputElement;
    await vi.waitFor(() => expect(url.value).toBe("http://localhost:11434/v1"));
    expect(custom.getByPlaceholderText("Saved. Leave empty to keep it")).toBeTruthy();
    await user.clear(url);
    await user.type(url, "http://localhost:8080/v1");
    expect(custom.queryByPlaceholderText("Saved. Leave empty to keep it")).toBeNull();
    await user.clear(url);
    await user.type(url, "http://localhost:11434/v2");
    expect(custom.getByPlaceholderText("Saved. Leave empty to keep it")).toBeTruthy();
    await user.type(custom.getByLabelText("Custom endpoint API key"), "k2");
    await user.click(custom.getByRole("button", { name: "Save" }));
    expect(api.aiSetKey).toHaveBeenCalledWith("custom", "k2", "http://localhost:11434/v2");
  });

  it("lists each model's Tiddly and provider price per token type", async () => {
    setup(SYNC);
    const table = await screen.findByRole("table", { name: "Model prices" });
    const sonnet = within(within(table).getByRole("row", { name: /claude-sonnet-5-5/ }));
    expect(sonnet.getAllByRole("cell").map((c) => c.textContent)).toEqual([
      "claude-sonnet-5-5Sync",
      "$2.20$2.00",
      "$11.00$10.00",
      "$2.75$2.50",
      "$0.11$0.10",
    ]);
    const astra = within(within(table).getByRole("row", { name: /gpt-6.3-astra/ }));
    expect(astra.getAllByRole("cell").map((c) => c.textContent)).toEqual([
      "gpt-6.3-astraPro",
      "$8.80$8.00",
      "$44.00$40.00",
      "—",
      "$0.44$0.40",
    ]);
  });

  it("saves, tests and removes your own API key", async () => {
    const user = setup(FREE);
    const openai = keyRow("OpenAI");
    expect(await openai.findByText("Not set")).toBeTruthy();
    api.aiKeyStatus.mockResolvedValue(keyRows(["openai"]));
    await user.type(openai.getByLabelText("OpenAI API key"), "sk-1");
    await user.click(openai.getByRole("button", { name: "Save" }));
    expect(api.aiSetKey).toHaveBeenCalledWith("openai", "sk-1", undefined);
    expect(await openai.findByText("Saved")).toBeTruthy();
    await user.click(openai.getByRole("button", { name: "Test" }));
    expect(await openai.findByText("Connected · 2 models")).toBeTruthy();
    await user.click(openai.getByRole("button", { name: "Remove" }));
    expect(api.aiClearKey).toHaveBeenCalledWith("openai");
  });
});
