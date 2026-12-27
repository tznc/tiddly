import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

describe("the tags of a tree or a board", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it.each(["$:/tags/TreeRoot", "$:/tags/Board"])("leave out %s, and keep it when others change", async (hidden) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    const { wiki: store } = (iframeWin as unknown as { $tw: any }).$tw;
    const draft = "Draft of 'Plan'";
    store.addTiddler({ title: "Plan", text: "x", tags: [hidden, "home"] });
    store.addTiddler({
      title: draft,
      text: "x",
      tags: [hidden, "home"],
      "draft.of": "Plan",
      "draft.title": "Plan",
    });
    store.addTiddler({ title: "$:/StoryList", list: `[[${draft}]]` });

    const field = await waitFor(() => {
      const frame = iframeBody.querySelector<HTMLElement>(`[data-tiddler-title="${draft}"]`)!;
      return within(frame).getByRole("combobox", { name: /Tags/ });
    });
    const frame = field.closest<HTMLElement>("[data-tiddler-title]")!;
    expect(within(frame).getByText("home")).toBeTruthy();
    expect(frame.textContent).not.toContain(hidden.split("/").at(-1));

    await user.type(field, "work{Enter}");
    await waitFor(() => expect(store.getTiddler(draft).fields.tags).toEqual([hidden, "home", "work"]));
    await user.clear(field);
    await user.type(field, hidden.slice(-5));
    expect(within(iframeBody).queryByRole("option", { name: hidden })).toBeNull();
  });
});
