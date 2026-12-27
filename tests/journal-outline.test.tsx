import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

describe("/outline on a journal day not yet written", () => {
  let wiki: TestWiki | undefined;
  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("keeps the template tags and types into the first line", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeQueries, user, iframeWin } = await wiki.open();
    const $tw = (iframeWin as any).$tw;
    const doc = iframeBody.ownerDocument;
    const day = () => iframeBody.querySelector<HTMLElement>("section[data-day]");

    await user.click(await iframeQueries.findByText("Journal", { selector: "button *" }));
    await waitFor(() => expect(day()?.querySelector(".ProseMirror")).toBeTruthy());
    const editor = (day()!.querySelector(".ProseMirror") as any).editor;
    const title = $tw.utils.formatDateString(new Date(), "DDth MMM YYYY");
    expect($tw.wiki.getTiddler(title)).toBeUndefined();

    editor.view.focus();
    editor.commands.insertContent("/outline");
    const item = await waitFor(() => {
      const button = [...doc.querySelectorAll("button")].find((b) => b.textContent === "Outline");
      expect(button).toBeTruthy();
      return button!;
    });
    item.dispatchEvent(new (iframeWin as any).MouseEvent("mousedown", { bubbles: true, cancelable: true }));

    await waitFor(() => expect((doc.activeElement as HTMLElement).dataset.bulletId).toBeTruthy());
    const bullet = (doc.activeElement as HTMLElement).dataset.bulletId!;
    await waitFor(() => expect($tw.wiki.getTiddlerList(title)).toEqual([bullet]));
    expect($tw.wiki.getTiddler(title).fields.tags).toEqual(["Journal"]);
  });
});
