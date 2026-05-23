import { render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twPutTiddler } from "../../src/lib/api";
import { TestWiki } from "../test-utils";

describe("home integration", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("navigates to Home and shows user note in home river", async () => {
    render(<App />);
    wiki = new TestWiki();

    const { iframeQueries, user } = await wiki.open();
    const title = "Home Visible Note";
    await twPutTiddler(title, { text: "home listing marker", tags: "[[project]]" });
    await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));

    const homeButton = (await iframeQueries.findByText("Home", { selector: "button *" })).closest("button");
    expect(homeButton?.className ?? "").toContain("active");
    await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
    expect((await iframeQueries.findAllByText(title)).length).toBeGreaterThan(0);
  });
});
