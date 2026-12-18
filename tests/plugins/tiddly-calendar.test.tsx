import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twPutTiddler } from "../../src/lib/api";
import { anchorTag } from "../../src/wiki/plugins/anchors";
import { TestWiki, waitForTiddlerSynced } from "../test-utils";

describe("calendar views anchor", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("shows no tab bar when no plugin adds a view", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, user } = await wiki.open();
    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    await iframeQueries.findByText("New event");
    expect(iframeDoc.querySelector('[data-tiddly-part="calendar:tabs"]')).toBeNull();
  }, 30000);

  it("adds a tab per tagged tiddler, named by its caption, next to Events", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
    await twPutTiddler("Probe view", {
      tags: `[[${anchorTag("calendar-views")}]]`,
      caption: "Probe",
      text: '<span class="probe">probe content</span>',
    });
    await waitForTiddlerSynced(iframeWin, "Probe view");

    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    const tabs = await waitFor(() => {
      const el = iframeDoc.querySelector('[data-tiddly-part="calendar:tabs"]');
      if (!el) throw new Error("no tabs");
      return el;
    });
    expect([...tabs.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Events", "Probe"]);
    expect(iframeDoc.querySelector(".probe")).toBeNull();

    await user.click(await iframeQueries.findByText("Probe", { selector: "button" }));
    await waitFor(() => expect(iframeDoc.querySelector(".probe")?.textContent).toBe("probe content"));
    expect(iframeQueries.queryByText(/No events yet/)).toBeNull();

    await user.click(await iframeQueries.findByText("Events", { selector: "button" }));
    await iframeQueries.findByText(/No events yet/);
    expect(iframeDoc.querySelector(".probe")).toBeNull();
  }, 30000);
});
