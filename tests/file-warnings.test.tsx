import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

describe("files that share a title", () => {
  it("tells the user where the different file went", async () => {
    render(<App />);
    const wiki = new TestWiki();
    mkdirSync(wiki.tiddlersDir, { recursive: true });
    writeFileSync(join(wiki.tiddlersDir, "Note.tid"), "title: Note\n\nTID BODY");
    writeFileSync(join(wiki.tiddlersDir, "Note.md"), "MD BODY");
    await wiki.open();

    await screen.findByText(/"Note" was in two files that differ\..*conflicts\/Note\./);
    expect(existsSync(join(wiki.tiddlersDir, "..", "conflicts"))).toBe(true);
    wiki.disposeWikiShellIframe();
  }, 40000);
});
