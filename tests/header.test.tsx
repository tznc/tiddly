import { render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

/* The wiki header's controls. */
describe("header", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("draws a network graph on the Graph button", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries } = await wiki.open();
    const graph = await iframeQueries.findByLabelText("Graph view");
    expect(graph.querySelector("svg.lucide-waypoints")).toBeTruthy();
  }, 30000);
});
