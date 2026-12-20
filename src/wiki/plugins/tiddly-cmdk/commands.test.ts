import { describe, expect, it } from "vitest";

import { listPaletteCommands, registerPaletteCommands } from "./commands";

const command = (id: string, label = id) => ({ id, label, run: () => {} });

describe("palette command registry", () => {
  it("lists commands registered on the shared host object", () => {
    const host: Record<string, unknown> = {};
    registerPaletteCommands(host, [command("a"), command("b")]);
    expect(listPaletteCommands(host).map((c) => c.id)).toEqual(["a", "b"]);
  });

  it("replaces a command registered again under the same id", () => {
    const host: Record<string, unknown> = {};
    registerPaletteCommands(host, [command("a", "old")]);
    registerPaletteCommands(host, [command("a", "new")]);
    expect(listPaletteCommands(host).map((c) => c.label)).toEqual(["new"]);
  });
});
