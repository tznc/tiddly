import { render, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { babelSettingsSet, openDesktopPath, twGetTiddler, twPutTiddler } from "../../../src/lib/api";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

type TwStub = {
  wiki: {
    getTiddler(title: string): unknown;
    addTiddler(tiddler: unknown): void;
  };
  Tiddler: new (...parts: unknown[]) => unknown;
};

const NOTE = "Disk use:\n\n```sh :results output\necho from the editor\n```\n";

it("captures the editor code block header line, Run and results", async () => {
  render(<App />);
  const wiki = new TestWiki();
  await openDesktopPath(wiki.rootPath);
  await babelSettingsSet(true);
  await twPutTiddler("Editor script", { text: NOTE, type: "text/x-markdown" });
  const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
  Object.assign(iframeWin, {
    IntersectionObserver: class AllOnScreenObserver {
      constructor(private report: (entries: { isIntersecting: boolean }[]) => void) {}
      observe = () => this.report([{ isIntersecting: true }]);
      disconnect = () => {};
    },
  });
  const tw = (iframeWin as unknown as { $tw: TwStub }).$tw;
  await waitFor(() => expect(tw.wiki.getTiddler("Editor script")).toBeTruthy(), { timeout: 15000 });
  tw.wiki.addTiddler(
    new tw.Tiddler(tw.wiki.getTiddler("$:/StoryList"), {
      list: "[[Editor script]]",
    }),
  );

  const args = (await iframeQueries.findByRole("textbox", {
    name: "Header args",
  })) as HTMLInputElement;
  expect(args.value).toBe(":results output");
  expect(
    (
      (await iframeQueries.findByRole("textbox", {
        name: "Language",
      })) as HTMLInputElement
    ).value,
  ).toBe("sh");
  await captureDocument(iframeDoc, {
    name: "babel-editor-01-header-line",
    expectations: [
      "The code block in the editor has a header line with 'sh', ':results output' and a Run button.",
      "The code 'echo from the editor' is below the header line.",
    ],
  });

  await user.click(await iframeQueries.findByRole("button", { name: "Run" }));
  const confirm = await iframeQueries.findByRole("dialog", {
    name: "Run this code block?",
  });
  await user.click(within(confirm).getByRole("button", { name: "Run once" }));
  await waitFor(
    async () => expect((await twGetTiddler("Editor script")).text).toContain("```results\nfrom the editor\n```"),
    { timeout: 15000 },
  );
  await waitFor(() => expect(iframeQueries.getAllByRole("textbox", { name: "Language" }).length).toBe(2));
  await captureDocument(iframeDoc, {
    name: "babel-editor-02-results",
    expectations: [
      "A second code block with language 'results' shows 'from the editor' under the sh block.",
      "The results block has no Run button.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 90000);
