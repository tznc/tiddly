import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { it } from "vitest";
import App from "../../../src/App";
import { setCommandHandler } from "../../../tests/setup";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

const price = (input: number, output: number, cacheWrite: number | null, cacheRead: number | null) => ({
  input,
  output,
  cacheWrite,
  cacheRead,
});
const markup = (p: ReturnType<typeof price>) => ({
  input: p.input * 1.1,
  output: p.output * 1.1,
  cacheWrite: p.cacheWrite === null ? null : p.cacheWrite * 1.1,
  cacheRead: p.cacheRead === null ? null : p.cacheRead * 1.1,
});
const model = (id: string, provider: string, tier: string, locked: boolean, list: ReturnType<typeof price>) => ({
  id,
  provider,
  tier,
  locked,
  list,
  tiddly: markup(list),
});
const MODELS = [
  model("claude-haiku-5-5", "anthropic", "sync", false, price(0.1, 0.5, 0.125, 0.01)),
  model("claude-sonnet-5-5", "anthropic", "sync", false, price(2, 10, 2.5, 0.1)),
  model("claude-opus-5-5", "anthropic", "sync", false, price(4, 20, 5, 0.2)),
  model("claude-fable-5-2", "anthropic", "pro", true, price(8, 40, 10, 0.2)),
  model("gpt-6-luna", "openai", "sync", false, price(0.1, 0.5, null, 0.01)),
  model("gpt-6.1-terra", "openai", "sync", false, price(1, 5, null, 0.05)),
  model("gpt-6.2-sol", "openai", "sync", false, price(2, 10, null, 0.1)),
  model("gpt-6.3-astra", "openai", "pro", true, price(8, 40, null, 0.4)),
];

// The keychain and signed-in Supabase calls are not available in the harness, so the AI
// commands are stubbed. The Settings dialog is shell chrome, so the outer document is captured.
it("captures the Settings AI tab: free plan, Sync spend meter, price table and keys", async () => {
  let usage: Record<string, unknown> = {
    plan: "free",
    usedTokens: 0,
    billedUsd: 0,
    spendLimitUsd: null,
    includedUsd: 0,
    resetsAt: null,
  };
  setCommandHandler("ai_usage", () => usage);
  setCommandHandler("ai_hosted_models", () => MODELS);
  setCommandHandler("ai_key_status", () =>
    ["anthropic", "openai", "openrouter", "custom"].map((provider) => ({
      provider,
      configured: provider === "anthropic",
      baseUrl: null,
    })),
  );

  render(<App />);
  const wiki = new TestWiki();
  await wiki.open();
  const user = userEvent.setup();
  const openAi = async () => {
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { data: { type: "tiddly:open-settings", tab: "ai" } }));
    });
    return within(await screen.findByRole("dialog", { name: "Settings" }));
  };

  let dialog = await openAi();
  await dialog.findByText("Hosted AI needs the Sync or Pro plan. Your own keys below still work.");
  await dialog.findByRole("table", { name: "Model prices" });
  await captureDocument(document, {
    name: "settings-ai-01-free",
    expectations: [
      "The Settings dialog has an AI tab selected in the left rail, below Plugins and Appearance.",
      "Under Tiddly AI, a line says hosted AI needs the Sync or Pro plan, with a See plans button on the right.",
      "A Model prices table lists models with Tiddly prices and smaller grey provider prices; OpenAI cache write cells show a dash.",
    ],
  });
  await user.keyboard("{Escape}");

  usage = {
    ...usage,
    plan: "sync",
    usedTokens: 812000,
    billedUsd: 3.25,
    spendLimitUsd: 10,
    resetsAt: "2027-01-05T00:00:00+00:00",
  };
  dialog = await openAi();
  await dialog.findByText("$3.25 of $10.00 this month · resets Jan 5");
  await captureDocument(document, {
    name: "settings-ai-02-sync",
    expectations: [
      "Under Tiddly AI, a thin progress bar about one third full, '$3.25 of $10.00 this month · resets Jan 5' and a Manage billing button.",
      "A grey line under it says calls stop at the monthly limit and the limit is changed on tiddly.app.",
    ],
  });

  // The capture serializes the DOM, which drops scroll offsets: grow the dialog upward to show the pane's end.
  const pane = dialog.getByRole("tabpanel");
  const content = pane.closest<HTMLElement>("[role=dialog]")!;
  content.style.height = "auto";
  content.style.top = "auto";
  content.style.bottom = "16px";
  content.style.translate = "-50% 0";
  pane.style.overflow = "visible";
  await captureDocument(document, {
    name: "settings-ai-03-keys",
    expectations: [
      "The bottom of the AI pane: the last price rows, then Your API keys lists Anthropic with a Saved badge and Test and Remove buttons, and OpenAI, OpenRouter and Custom endpoint as Not set.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 90000);
