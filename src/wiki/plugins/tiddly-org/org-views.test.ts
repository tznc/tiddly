// @vitest-environment node
import { createRequire } from "node:module";
import path from "node:path";
import { buildSync } from "esbuild";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { listPaletteCommands, matchesCommand } from "../tiddly-cmdk/commands";

const require = createRequire(import.meta.url);
const AGENDA = "$:/plugins/tiddly-app-org/ui/CalendarAgenda";
const CALENDAR = "$:/plugins/tiddly-app-calendar/ui/CalendarView";

type Tw = Record<string, unknown> & {
  boot: { argv: string[]; boot(callback: () => void): void };
  modules: { execute(title: string): unknown };
  hooks: {
    addHook(name: string, hook: (event: { navigateTo: string }) => unknown): void;
  };
};

describe("Org palette commands", () => {
  let tw: Tw;
  const opened: string[] = [];
  const followed: string[] = [];
  const find = (typed: string) =>
    listPaletteCommands(tw)
      .filter((command) => matchesCommand(command, typed))
      .map((command) => command.label);

  beforeAll(async () => {
    tw = require("tiddlywiki").TiddlyWiki() as Tw;
    tw.preloadTiddlers = [
      {
        title: "$:/plugins/tiddly-app-org/org.js",
        type: "application/javascript",
        "module-type": "library",
        text: buildSync({
          entryPoints: [path.join(__dirname, "index.ts")],
          bundle: true,
          format: "cjs",
          platform: "browser",
          write: false,
          external: ["$:/core/modules/widgets/widget.js"],
        }).outputFiles[0].text,
      },
    ];
    tw.boot.argv = ["--version"];
    await new Promise<void>((resolve) => tw.boot.boot(resolve));
    const window = new EventTarget();
    window.addEventListener("tiddly-shell:navigate-open-solo", (event) => {
      opened.push((event as CustomEvent<{ title: string }>).detail.title);
    });
    vi.stubGlobal("window", window);
    tw.hooks.addHook("th-navigating", (event) => {
      followed.push(event.navigateTo);
      return { ...event, navigateTo: CALENDAR };
    });
    tw.browser = {};
    tw.modules.execute("$:/plugins/tiddly-app-org/org.js");
  });

  it.each([
    ["todo", "Set task state…"],
    ["to do", "Set task state…"],
    ["done", "Set task state…"],
    ["due", "Set deadline…"],
    ["due", "Schedule…"],
    ["date", "Set deadline…"],
    ["agenda", "Open agenda"],
    ["org", "Open agenda"],
    ["board", "Open task board"],
    ["todo", "Open task board"],
  ])("finds a command for '%s': %s", (typed, label) => {
    expect(find(typed)).toContain(label);
  });

  it.each(["Open agenda", "Open task board"])("'%s' opens the Calendar page, with no note open", (label) => {
    const command = listPaletteCommands(tw).find((entry) => entry.label === label)!;
    expect(command.scope).toBe("app");
    command.run("");
    expect(followed.at(-1)).toBe(AGENDA);
    expect(opened.at(-1)).toBe(CALENDAR);
  });
});
