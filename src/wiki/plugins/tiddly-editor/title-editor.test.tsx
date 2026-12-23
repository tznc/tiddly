import { fireEvent, render, screen } from "@testing-library/react";
import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { TitleEditor } from "./title-editor";

const require = createRequire(import.meta.url);
interface Tw {
  boot: { argv: string[]; boot(done: () => void): void };
  wiki: {
    addTiddler(fields: Record<string, string>): void;
    getTiddler(title: string): { fields: Record<string, unknown> };
    getTiddlerText(title: string): string;
    relinkTiddler(from: string, to: string, options: Record<string, boolean>): void;
  };
}

let tw: Tw;

beforeEach(async () => {
  vi.stubGlobal("window", undefined);
  tw = require("tiddlywiki").TiddlyWiki() as Tw;
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  vi.unstubAllGlobals();
  vi.stubGlobal("$tw", tw);
});
afterEach(() => vi.unstubAllGlobals());

it("tells plugins about a new title, and leaves other notes' tags alone", () => {
  tw.wiki.addTiddler({ title: "Old", text: "body" });
  tw.wiki.addTiddler({ title: "Tagged", tags: "Old" });
  const relink = vi.spyOn(tw.wiki, "relinkTiddler");
  const onRenamed = vi.fn();
  render(<TitleEditor onRenamed={onRenamed} tiddlerTitle="Old" />);
  const title = screen.getByText("Old");
  title.textContent = "New";
  fireEvent.blur(title);
  expect(tw.wiki.getTiddlerText("New")).toBe("body");
  expect(relink.mock.calls[0].slice(0, 2)).toEqual(["Old", "New"]);
  expect(tw.wiki.getTiddler("Tagged").fields.tags).toEqual(["Old"]);
  expect(onRenamed).toHaveBeenCalledWith("Old", "New", true);
});
