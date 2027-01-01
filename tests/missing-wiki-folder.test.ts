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

describe("changes that are not saved", () => {
  const notice = { id: expect.stringMatching(/^not-saved-/) };
  const report = (...failed: [string, string][]) => {
    installTauriBridge();
    window.__TW_TAURI_BRIDGE__!.report_unsaved(failed);
  };
  beforeEach(() => {
    report();
    vi.clearAllMocks();
  });

  it("are said once, and again only for another note or reason, until all are saved", () => {
    report(["A", "disk full"]);
    report(["A", "disk full"]);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenLastCalledWith("Your last changes are not saved", expect.objectContaining(notice));
    report(["A", "disk full"], ["B", "disk full"]);
    report(["B", "disk full"]);
    expect(toast.error).toHaveBeenCalledTimes(2);
    report(["B", "Permission denied"]);
    expect(toast.error).toHaveBeenLastCalledWith(
      "Your last changes are not saved",
      expect.objectContaining({ description: expect.stringMatching(/^Permission denied\. Keep this window open/) }),
    );
    expect(toast.dismiss).not.toHaveBeenCalled();
    report();
    expect(toast.dismiss).toHaveBeenCalledWith(expect.stringMatching(/^not-saved-/));
  });

  it("are left to the missing-folder notice when that is the reason", () => {
    report(["A", GONE]);
    expect(toast.error).not.toHaveBeenCalled();
  });
});
