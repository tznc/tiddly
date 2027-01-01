import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

const PAGE = "$:/plugins/user/reading-list/page";
const DRAFT = {
  name: "Reading list",
  source: "export default () => <p>Books</p>;",
  sidebar: true,
  assets: [],
  notes: [],
};

describe("the page of a plugin from the Workshop", () => {
  let wiki: TestWiki;

  beforeEach(() => {
    render(<App />);
    wiki = new TestWiki();
  });
  afterEach(() => wiki.disposeWikiShellIframe());

  const openPage = async (disabledPlugins: string[]) => {
    const search = `?disabledPlugins=${encodeURIComponent(JSON.stringify(disabledPlugins))}`;
    const opened = await wiki.open({ search });
    const { iframeBody, iframeQueries, user } = opened;
    await iframeQueries.findByTitle("More actions", { selector: "button" });
    const view = iframeBody.ownerDocument.defaultView as unknown as Window & {
      $tw: { wiki: { addTiddler: (fields: Record<string, string>) => void } };
      CustomEvent: typeof CustomEvent;
    };
    view.$tw.wiki.addTiddler({ title: PAGE, caption: "Reading list", text: "Books" });
    view.$tw.wiki.addTiddler({ title: "$:/config/Tiddly/Workshop/reading-list", text: JSON.stringify(DRAFT) });
    const show = (title: string) =>
      view.dispatchEvent(new view.CustomEvent("tiddly-shell:navigate-open-solo", { detail: { title } }));
    show(PAGE);
    const frame = () => iframeBody.querySelector(`.tc-tiddler-frame[data-tiddler-title="${PAGE}"]`);
    await waitFor(() => expect(frame()).not.toBeNull());
    const buttons = () => [...frame()!.querySelectorAll<HTMLElement>(".tc-tiddler-controls button")];
    const names = () => buttons().map((button) => button.textContent?.trim() || button.title);
    return { user, iframeQueries, frame, buttons, names };
  };

  it("has one button, which opens its code, and no menu that saves a copy over it", async () => {
    const { user, iframeQueries, frame, buttons, names } = await openPage([]);
    expect(names()).toEqual(["Edit in Workshop"]);
    await user.click(buttons()[0]);
    await iframeQueries.findByLabelText("Plugin preview");
    expect(iframeQueries.getByRole("heading", { name: "Reading list" })).toBeTruthy();
    expect(frame()).toBeNull();
  });

  it("has no button to a Workshop that is off", async () => {
    const { names } = await openPage(["$:/plugins/tiddly-app-workshop"]);
    expect(names()).toEqual([]);
  });
});
