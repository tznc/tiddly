import { afterEach, describe, expect, it, vi } from "vitest";
import { scanPlugin } from "./run";

const TITLE = "$:/plugins/user/demo";
const pack = (code: string) => ({
  title: TITLE,
  text: JSON.stringify({ tiddlers: { [`${TITLE}/a.js`]: { type: "application/javascript", text: code } } }),
});

describe("scanPlugin", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("checks new content again and remembers content it has checked", async () => {
    const first = scanPlugin(pack("1"));
    expect(scanPlugin(pack("1"))).toBe(first);
    expect(await first).toEqual([]);
    expect(await scanPlugin(pack("eval(x)"))).toMatchObject([{ kind: "code", tiddler: `${TITLE}/a.js`, line: 1 }]);
  });

  it("stops a check that takes too long, and tries again next time", async () => {
    vi.useFakeTimers();
    const terminate = vi.fn();
    vi.stubGlobal(
      "Worker",
      class extends EventTarget {
        postMessage() {}
        terminate = terminate;
      },
    );
    const scan = scanPlugin(pack("stuck"));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await scan).toMatchObject([{ kind: "unchecked", detail: "took too long" }]);
    expect(terminate).toHaveBeenCalledOnce();
    expect(scanPlugin(pack("stuck"))).not.toBe(scan);
  });

  it("reports a plugin as unchecked when the check cannot start", async () => {
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          throw new Error("Failed to construct 'Worker'");
        }
      },
    );
    expect(await scanPlugin(pack("blocked"))).toMatchObject([
      { kind: "unchecked", detail: "the check could not start" },
    ]);
  });
});
