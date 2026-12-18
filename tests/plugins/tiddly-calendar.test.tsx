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
    const captions = [...tabs.querySelectorAll("button")].map((b) => b.textContent);
    // Other plugins (e.g. tiddly-org's Agenda) may add their own tabs too.
    expect(captions[0]).toBe("Events");
    expect(captions).toContain("Probe");
    expect(iframeDoc.querySelector(".probe")).toBeNull();

    await user.click(await iframeQueries.findByText("Probe", { selector: "button" }));
    await waitFor(() => expect(iframeDoc.querySelector(".probe")?.textContent).toBe("probe content"));
    expect(iframeQueries.queryByText(/No events yet/)).toBeNull();
    expect(iframeDoc.querySelectorAll('[data-tiddly-part="calendar:view"]')).toHaveLength(1);

    await user.click(await iframeQueries.findByText("Events", { selector: "button" }));
    await iframeQueries.findByText(/No events yet/);
    expect(iframeDoc.querySelector(".probe")).toBeNull();
  }, 30000);
});
