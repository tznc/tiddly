import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twGetTiddler, twPutTiddler } from "../../src/lib/api";
import { TestWiki } from "../test-utils";

describe("all integration", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("shows all user tiddlers in the All view", async () => {
    render(<App />);
    wiki = new TestWiki();

    const { iframeQueries, user } = await wiki.open();
    await twPutTiddler("All View Note A", { text: "alpha" });
    await twPutTiddler("All View Note B", { text: "beta", tags: "project" });
    await user.click(await iframeQueries.findByText("All", { selector: "button *" }));

    await waitFor(async () => {
      const story = await twGetTiddler("$:/StoryList");
      expect(String(story?.list ?? "")).toContain("All View Note A");
      expect(String(story?.list ?? "")).toContain("All View Note B");
    });
  }, 15000);
});
