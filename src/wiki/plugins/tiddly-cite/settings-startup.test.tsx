import { afterEach, expect, it, vi } from "vitest";

import { listPaletteCommands } from "../tiddly-cmdk/commands";

afterEach(() => vi.unstubAllGlobals());

it("offers Citation settings as an app command, with no note open too", async () => {
  const tw: Record<string, unknown> = {};
  vi.stubGlobal("$tw", tw);
  const moduleExports = (await import("./settings-startup")) as unknown as { startup: () => void };
  moduleExports.startup();
  expect(listPaletteCommands(tw)).toMatchObject([{ label: "Citation settings", scope: "app" }]);
});
