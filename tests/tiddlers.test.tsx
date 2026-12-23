import path from "node:path";
import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki, Verifier, WITHOUT_TRASH } from "./test-utils";
import { twPutTiddler } from "../src/lib/api";

describe("crud", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("create tiddler", async () => {
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();

    const viewBody = "VIEW_MODE_SMOKE_BODY_UNIQUE";
    const title = "CreateViaApi";

    const tidCountBefore = wiki.listTidBasenames().length;
    await twPutTiddler(title, { text: `# Heading\n\n${viewBody}`, type: "text/x-markdown" });

    await waitFor(() => {
      expect(wiki!.listTidBasenames().length).toBe(tidCountBefore + 1);
      const onDisk = wiki!
        .listTidBasenames()
        .some((basename) => Verifier.tiddlerContains(path.join(wiki!.tiddlersDir, basename), viewBody));
      expect(onDisk).toBeTruthy();
    });
  });

  it("delete tiddler", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await wiki.open(WITHOUT_TRASH);
    await twPutTiddler("ToDelete", { text: "some content to delete" });

    await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
    await user.click(await iframeQueries.findByText("ToDelete"));
    await user.click(await iframeQueries.findByRole("button", { name: "Open" }));
    await user.click(await iframeQueries.findByTitle("More actions", { selector: "button" }));
    iframeWin.confirm = () => false;
    await user.click(await iframeQueries.findByTitle("Delete this tiddler", { selector: "button" }));
    await user.click(await iframeQueries.findByRole("button", { name: "Delete note" }));
    await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
    await waitFor(() => {
      expect(iframeQueries.queryByText("ToDelete")).toBeNull();
      expect(iframeQueries.queryByText("some content to delete")).toBeNull();
      const onDisk = wiki!
        .listTidBasenames()
        .some((basename) => Verifier.tiddlerContains(path.join(wiki!.tiddlersDir, basename), "some content to delete"));
      expect(onDisk).toBeFalsy();
    });
  });

  it("renders sidebar buttons", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody } = await wiki.open();
    const sidebar = iframeBody.querySelector('[data-slot="sidebar"]');
    expect(sidebar).toBeTruthy();
    const sidebarText = sidebar?.textContent ?? "";

    expect(sidebarText).toContain("Home");
    expect(sidebarText).toContain("Inbox");
    expect(sidebarText).toContain("Journal");
    expect(sidebarText).toContain("All");
    expect(sidebarText).toContain("Trash");
    expect(sidebarText).toContain("Settings");
    expect(sidebarText).not.toContain("Archive");
  });
});
