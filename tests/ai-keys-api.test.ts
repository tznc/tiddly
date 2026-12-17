import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn(async () => undefined);
vi.mock("../src/lib/tauri-invoke", () => ({ tauriInvoke: invoke }));

const { aiClearKey, aiKeyStatus, aiSetKey, aiTestConnection } = await import("../src/lib/api");

describe("BYOK key wrappers", () => {
  beforeEach(() => invoke.mockClear());

  it("map to the shell key commands with camelCase args", async () => {
    await aiSetKey("custom", "", "http://localhost:11434/v1");
    await aiClearKey("openai");
    await aiKeyStatus();
    await aiTestConnection("anthropic");
    expect(invoke.mock.calls).toEqual([
      ["ai_set_key", { provider: "custom", key: "", baseUrl: "http://localhost:11434/v1" }],
      ["ai_clear_key", { provider: "openai" }],
      ["ai_key_status"],
      ["ai_test_connection", { provider: "anthropic" }],
    ]);
  });
});
