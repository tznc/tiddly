import { afterEach, describe, expect, it, vi } from "vitest";

import { REFERENCE_TAG } from "./config";

type Listener = (changes: Record<string, { deleted?: boolean }>) => void;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("tiddly-cite startup", () => {
  it("strips private fields from a reference tiddler that the syncer loads after boot", async () => {
    vi.useFakeTimers();
    let listener: Listener = () => {};
    const addTiddler = vi.fn();
    const fields = { title: "@gone", tags: REFERENCE_TAG, "cite-csl": '{"id":"gone","note":"secret"}' };
    vi.stubGlobal("$tw", {
      wiki: {
        getTiddler: () => ({ getFieldStrings: () => fields }),
        getTiddlerText: () => "",
        filterTiddlers: () => [],
        addEventListener: (_type: string, added: Listener) => (listener = added),
        addTiddler,
      },
      Tiddler: class {
        constructor(tiddler: object) {
          Object.assign(this, tiddler);
        }
      },
    });
    const plugin = (await import("./startup")) as unknown as { startup: () => void };
    plugin.startup();

    listener({ "@gone": {} });

    expect(addTiddler).toHaveBeenCalledWith(expect.objectContaining({ "cite-csl": '{"id":"gone"}' }));
  });
});
