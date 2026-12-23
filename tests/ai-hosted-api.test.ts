import { describe, expect, it, vi } from "vitest";

const invoke = vi.fn(async () => undefined);
vi.mock("../src/lib/tauri-invoke", () => ({ tauriInvoke: invoke }));

const { aiHostedModels, aiUsage } = await import("../src/lib/api");

describe("hosted AI wrappers", () => {
  it("map to the shell usage and catalogue commands", async () => {
    await aiUsage();
    await aiHostedModels();
    expect(invoke.mock.calls).toEqual([["ai_usage"], ["ai_hosted_models"]]);
  });
});
