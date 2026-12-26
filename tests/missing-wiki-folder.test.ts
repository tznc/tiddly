// @vitest-environment jsdom
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), dismiss: vi.fn() } }));

import { installTauriBridge } from "../src/wiki/bridge";

const GONE = "Cannot find the wiki folder /w/tiddlers. Nothing was deleted. Put the folder back to save changes.";

describe("a missing wiki folder", () => {
  beforeEach(() => vi.clearAllMocks());

  it("is said in the shell until a rescan finds the folder again", async () => {
    installTauriBridge();
    const bridge = window.__TW_TAURI_BRIDGE__!;
    invoke.mockRejectedValue(GONE);
    await expect(bridge.tw_get_skinny_tiddlers()).rejects.toBe(GONE);
    await expect(bridge.tw_put_tiddler("A", {})).rejects.toBe(GONE);
    expect(toast.error).toHaveBeenCalledTimes(2);
    expect(toast.error).toHaveBeenLastCalledWith(GONE, { id: "wiki-folder", duration: Infinity });

    invoke.mockResolvedValue([]);
    await bridge.tw_get_skinny_tiddlers();
    expect(toast.dismiss).toHaveBeenCalledWith("wiki-folder");
  });

  it("leaves other errors to their callers", async () => {
    installTauriBridge();
    invoke.mockRejectedValue("No wiki is currently open");
    await expect(window.__TW_TAURI_BRIDGE__!.tw_get_skinny_tiddlers()).rejects.toBe("No wiki is currently open");
    expect(toast.error).not.toHaveBeenCalled();
  });
});
