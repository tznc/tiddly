import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

describe("files that cannot be read", () => {
  it("names a file that was left out", async () => {
    render(<App />);
    const wiki = new TestWiki();
    mkdirSync(wiki.tiddlersDir, { recursive: true });
    writeFileSync(join(wiki.tiddlersDir, "Latin.tid"), Buffer.from("title: Caf\xe9\n\ncaf\xe9", "latin1"));
    await wiki.open();

    await screen.findByText(/Cannot read .*Latin\.tid: .*left as it is/);
    wiki.disposeWikiShellIframe();
  }, 40000);
});
