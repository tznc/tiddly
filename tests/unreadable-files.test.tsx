import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import App from "../src/App";
import * as api from "../src/lib/api";
import { TestWiki } from "./test-utils";

describe("files that cannot be read", () => {
  it("says at onboarding why the wiki did not open", async () => {
    const state = vi.spyOn(api, "getSharedAppState").mockResolvedValue({
      themeEnabled: true,
      dataRoot: "/data",
      platform: "desktop",
      onboarding: true,
      currentWiki: null,
      recentWikis: [],
      mobileWikis: [],
      startupError: "Could not open the wiki at /notes: File exists",
    });
    render(<App />);
    expect((await screen.findByRole("alert")).textContent).toContain("/notes: File exists");
    state.mockRestore();
  });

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
