import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { twPutTiddler } from "../src/lib/api";
import { TestWiki, waitForTiddlerSynced } from "./test-utils";

type CiteWindow = Window & {
  $tw: {
    utils: { formatDateString(date: Date, template: string): string };
    wiki: {
      addTiddler(tiddler: Record<string, unknown>): void;
      getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    };
  };
};

const CSL = JSON.stringify({ id: "lee2020", type: "book", title: "Writing to Think", author: [{ family: "Lee" }] });
const PDF = { type: "application/pdf", text: "JVBERi0xLjQKJSVFT0Y=" };

describe("cite source page", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  async function openWiki() {
    render(<App />);
    wiki = new TestWiki();
    const opened = await wiki.open();
    const { $tw } = opened.iframeWin as unknown as CiteWindow;
    await twPutTiddler("@lee2020", { tags: "$:/tags/Reference", "cite-key": "lee2020", "cite-csl": CSL, text: "" });
    await waitForTiddlerSynced(opened.iframeWin, "@lee2020");
    const note = (title: string) =>
      opened.iframeBody.querySelector<HTMLElement>(`.tc-tiddler-frame[data-tiddler-title="${title}"]`);
    return { ...opened, $tw, note };
  }

  it("shows the source above the notes and links the PDF only on the Link button", async () => {
    const { iframeWin, user, $tw, note } = await openWiki();
    await twPutTiddler("Alpha.pdf", PDF);
    await twPutTiddler("Beta.pdf", PDF);
    await waitForTiddlerSynced(iframeWin, "Beta.pdf");
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["@lee2020"] });

    const panel = await waitFor(() => {
      const found = note("@lee2020")?.querySelector<HTMLElement>(".tiddly-cite-source-panel");
      expect(found).toBeTruthy();
      return found as HTMLElement;
    });
    const editor = await waitFor(() => {
      const found = note("@lee2020")?.querySelector(".ProseMirror");
      expect(found).toBeTruthy();
      return found as Element;
    });
    expect(panel.compareDocumentPosition(editor) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect([...panel.querySelectorAll("h3")].at(-1)?.textContent).toBe("Your notes");

    const select = () => panel.querySelector("select") as HTMLSelectElement;
    const link = () => [...panel.querySelectorAll("button")].find((button) => button.textContent === "Link");
    const linked = () => $tw.wiki.getTiddler("@lee2020")?.fields["cite-pdf"];
    const sheet = document.head.appendChild(document.createElement("style"));
    sheet.textContent = $tw.wiki.getTiddler("$:/plugins/tiddly-app-cite/styles")?.fields.text as string;
    const styledByPluginRulesAlone = () => {
      const copy = document.body.appendChild(document.importNode(link() as HTMLButtonElement, true));
      const { opacity, cursor } = getComputedStyle(copy);
      copy.remove();
      return [opacity, cursor];
    };
    expect(link()?.disabled).toBe(true);
    expect(styledByPluginRulesAlone()).toEqual(["0.5", "default"]);
    await user.selectOptions(select(), "Alpha.pdf");
    await waitFor(() => expect(link()?.disabled).toBe(false));
    expect(styledByPluginRulesAlone()).toEqual(["", "pointer"]);
    sheet.remove();
    await user.selectOptions(select(), "Beta.pdf");
    expect(linked()).toBeUndefined();

    await user.click(link() as HTMLButtonElement);
    await waitFor(() => expect(linked()).toBe("Beta.pdf"));
    await waitFor(() => expect(panel.querySelector(".tiddly-cite-source-pdf")?.textContent).toContain("Beta.pdf"));
  });

  it("lists the references under an entry on the Journal page and keeps them while re-rendering", async () => {
    const { iframeWin, iframeBody, iframeQueries, user, $tw } = await openWiki();
    $tw.wiki.addTiddler({ title: "$:/config/tiddly-cite/auto-bibliography", text: "yes" });
    const today = $tw.utils.formatDateString(new Date(), "DDth MMM YYYY");
    await twPutTiddler(today, { tags: "Journal", type: "text/x-markdown", text: "Read [@lee2020] today." });
    await waitForTiddlerSynced(iframeWin, today);

    await user.click(await iframeQueries.findByText("Journal", { selector: "button *" }));
    await iframeQueries.findByText(/Writing to [Tt]hink/);

    const answers: ((html: string) => void)[] = [];
    const bridge = (iframeWin as unknown as { __TW_TAURI_BRIDGE__: { cite_render: unknown } }).__TW_TAURI_BRIDGE__;
    bridge.cite_render = () => new Promise((resolve) => answers.push((html) => resolve({ bibliography: [{ html }] })));
    const entries = () => [...iframeBody.querySelectorAll(".tiddly-bibliography-entry")].map((el) => el.textContent);
    const type = async (text: string) => {
      const calls = answers.length;
      $tw.wiki.addTiddler({ ...$tw.wiki.getTiddler(today)?.fields, text });
      await waitFor(() => expect(answers.length).toBeGreaterThan(calls));
    };

    await type("Read [@lee2020] today and");
    expect(entries()).toEqual([expect.stringMatching(/Writing to [Tt]hink/)]);
    await type("Read [@lee2020] today and tomorrow");
    answers[1]("newer");
    answers[0]("older");
    await waitFor(() => expect(entries()).toEqual(["newer"]));

    $tw.wiki.addTiddler({ ...$tw.wiki.getTiddler(today)?.fields, text: "Read nothing." });
    await waitFor(() => expect(entries()).toEqual([]));
  });
});
