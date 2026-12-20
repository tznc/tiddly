import { describe, expect, it, vi } from "vitest";

import type { CiteItem, CiteRendered } from "../../bridge";
import { createCiteQueue } from "./render-queue";

const rendered = (groups: CiteItem[][]): CiteRendered => ({
  citations: groups.map((group) =>
    group.map((item) => `<${item.key}>`).join(""),
  ),
  bibliography: [],
  missing: groups
    .flat()
    .filter((item) => item.key === "nope")
    .map((item) => item.key),
  warning: groups.flat().some((item) => item.key === "saved")
    ? "Zotero is not running"
    : null,
});

describe("createCiteQueue", () => {
  it("renders all citations of one tiddler in one call, in order", async () => {
    const render = vi.fn(async (groups: CiteItem[][]) => rendered(groups));
    const queue = createCiteQueue(render);
    const first = queue.request("Note", [{ key: "a" }]);
    const second = queue.request("Note", [{ key: "b" }, { key: "nope" }]);
    expect(await first).toEqual({ html: "<a>", missing: [], warning: null });
    expect(await second).toEqual({
      html: "<b><nope>",
      missing: ["nope"],
      warning: null,
    });
    expect(render).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledWith([
      [{ key: "a" }],
      [{ key: "b" }, { key: "nope" }],
    ]);
  });

  it("keeps tiddlers apart", async () => {
    const render = vi.fn(async (groups: CiteItem[][]) => rendered(groups));
    const queue = createCiteQueue(render);
    await Promise.all([
      queue.request("One", [{ key: "a" }]),
      queue.request("Two", [{ key: "b" }]),
    ]);
    expect(render).toHaveBeenCalledTimes(2);
  });

  it("rejects every waiting citation when rendering fails", async () => {
    const queue = createCiteQueue(async () => {
      throw new Error("no bridge");
    });
    const results = await Promise.allSettled([
      queue.request("Note", [{ key: "a" }]),
      queue.request("Note", [{ key: "b" }]),
    ]);
    expect(results.map((result) => result.status)).toEqual([
      "rejected",
      "rejected",
    ]);
  });

  it("passes a Zotero warning to every citation of the call", async () => {
    const queue = createCiteQueue(async (groups) => rendered(groups));
    const [one, two] = await Promise.all([
      queue.request("Note", [{ key: "saved" }]),
      queue.request("Note", [{ key: "a" }]),
    ]);
    expect([one.warning, two.warning]).toEqual([
      "Zotero is not running",
      "Zotero is not running",
    ]);
  });
});
