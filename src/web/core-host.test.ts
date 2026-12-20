import { describe, expect, it, vi } from "vitest";
import { serveCore } from "./core-host";

const core = (answer: (cmd: string) => string = () => "null") => ({
  invoke: vi.fn((cmd: string, _args: string) => answer(cmd)),
  exportFiles: vi.fn(() => '{"tiddlers/A.tid":"x"}'),
});

describe("serveCore", () => {
  it("answers a request with the core's JSON result", async () => {
    const wiki = core(() => '{"ok":1}');
    const handle = serveCore(async () => wiki, vi.fn());
    await expect(
      handle({ id: 7, cmd: "tw_get_status", args: "{}" }),
    ).resolves.toEqual({
      id: 7,
      result: '{"ok":1}',
    });
    expect(wiki.invoke).toHaveBeenCalledWith("tw_get_status", "{}");
  });

  it("answers a refusal with its message", async () => {
    const handle = serveCore(
      async () =>
        core(() => {
          throw new Error("nope");
        }),
      vi.fn(),
    );
    await expect(handle({ id: 1, cmd: "x", args: "{}" })).resolves.toEqual({
      id: 1,
      error: "nope",
    });
  });

  it("saves the wiki folder after a write, not after a read", async () => {
    const save = vi.fn(async () => {});
    const handle = serveCore(async () => core(), save);
    await handle({ id: 1, cmd: "tw_get_tiddler", args: "{}" });
    expect(save).not.toHaveBeenCalled();
    await handle({ id: 2, cmd: "tw_put_tiddler", args: "{}" });
    await handle({ id: 3, cmd: "tw_delete_tiddler", args: "{}" });
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledWith('{"tiddlers/A.tid":"x"}');
  });

  it("loads the core once", async () => {
    const load = vi.fn(async () => core());
    const handle = serveCore(load, vi.fn());
    await Promise.all([
      handle({ id: 1, cmd: "a", args: "{}" }),
      handle({ id: 2, cmd: "b", args: "{}" }),
    ]);
    expect(load).toHaveBeenCalledOnce();
  });
});
