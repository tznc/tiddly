import path from "node:path";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki, typeInDraftTiddlerEditor, Verifier } from "./test-utils";
import { twPutTiddler } from "../src/lib/api";

describe("crud", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("create tiddler", async () => {
    render(<App />);
    await screen.findByText("Recent wikis");
    wiki = new TestWiki();
    const { iframeBody, iframeQueries, user } = await wiki.open();

    const viewBody = "VIEW_MODE_SMOKE_BODY_UNIQUE";

    const tidCountBefore = wiki.listTidBasenames().length;

    await user.click(iframeQueries.getByRole("button", { name: "New note" }));

    await typeInDraftTiddlerEditor(iframeBody, viewBody);

    const confirmButton = await iframeQueries.findByText("ok", {
      selector: "button *",
    });
    await user.click(confirmButton);

    await iframeQueries.findByText(viewBody);

    await waitFor(() => {
      expect(wiki!.listTidBasenames().length).toBe(tidCountBefore + 1);
      const onDisk = wiki!
        .listTidBasenames()
        .some((basename) =>
            Verifier.tiddlerContains(path.join(wiki!.tiddlersDir, basename), viewBody)
        );
      expect(onDisk).toBeTruthy();
    });
  });

  it("delete tiddler", async () => {
    render(<App />);
    wiki = new TestWiki();
    await twPutTiddler("ToDelete", { text: "some content to delete" });
    const {  iframeQueries, user } = await wiki.open();
    
    await user.click( await iframeQueries.findByText("All", { selector: "button *" })); 
    await user.click( await iframeQueries.findByTitle("More actions", { selector: "button" }));
    await user.click( await iframeQueries.findByTitle("Delete this tiddler", { selector: "button" }));
    await user.click( await iframeQueries.findByText("All", { selector: "button *" }));
    expect(iframeQueries.queryByText("ToDelete")).toBeNull();
    expect(iframeQueries.queryByText("some content to delete")).toBeNull();

    const onDisk = wiki!
    .listTidBasenames()
    .some((basename) =>
        Verifier.tiddlerContains(path.join(wiki!.tiddlersDir, basename), "some content to delete")
    );
  expect(onDisk).toBeFalsy();
  });
});
