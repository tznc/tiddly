import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { openDesktopPath } from "../../../src/lib/api";
import { startFakeZotero } from "../../../tests/fake-zotero";
import { setCommandHandler } from "../../../tests/setup";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

const BIB = `@book{lee2020, author = {Lee, Ann}, title = {Writing with Sources}, date = {2020}}
@book{doe2019, author = {Doe, Jo}, title = {Notes}, date = {2019}}`;

type IframeTw = {
  $tw: { wiki: { getTiddlerText(title: string, fallback?: string): string } };
};

it("captures the citation settings dialog opened from the command palette", async () => {
  const zotero = await startFakeZotero([]);
  process.env.TIDDLY_ZOTERO_URL = zotero.url;
  const bib = join(
    mkdtempSync(join(tmpdir(), "tiddly-cite-qa-")),
    "library.bib",
  );
  writeFileSync(bib, BIB);
  // The native file dialog cannot open here; everything else is the real Rust side.
  setCommandHandler("pick_bibliography_files", () => [bib]);

  render(<App />);
  const wiki = new TestWiki();
  await openDesktopPath(wiki.rootPath);
  const { iframeDoc, iframeBody, iframeQueries, iframeWin, user } =
    await wiki.open();
  await user.click(
    await iframeQueries.findByRole("button", { name: "New note" }),
  );
  await waitFor(
    () => expect(iframeBody.querySelector(".ProseMirror")).toBeTruthy(),
    { timeout: 15000 },
  );

  await user.keyboard("{Meta>}k{/Meta}");
  await user.type(
    await iframeQueries.findByPlaceholderText(
      "Search, jump, or run a command…",
    ),
    "citation",
  );
  await user.click(
    await iframeQueries.findByRole("option", { name: /Citation settings/ }),
  );
  const dialog = await iframeQueries.findByRole("dialog", {
    name: "Citations",
  });
  await within(dialog).findByText("Zotero is running with Better BibTeX.");
  await captureDocument(iframeDoc, {
    name: "cite-settings-01-open",
    expectations: [
      "A 'Citations' dialog shows Zotero (switch off, 'Zotero is running with Better BibTeX.'), an empty Library files list with 'Add library file…', and Formatting.",
      "Citation style reads 'APA 7th edition'; the reference-list switch is off.",
    ],
  });

  await user.click(
    within(dialog).getByRole("button", { name: "Add library file…" }),
  );
  await within(dialog).findByText("2 sources");
  await user.click(
    within(dialog).getByRole("switch", { name: "Use Zotero on this computer" }),
  );
  await waitFor(() =>
    expect(
      within(dialog)
        .getByRole("switch", { name: "Use Zotero on this computer" })
        .getAttribute("aria-checked"),
    ).toBe("true"),
  );
  const style = within(dialog).getByLabelText(
    "Citation style",
  ) as HTMLSelectElement;
  await user.selectOptions(style, "ieee");
  expect(style.value).toBe("ieee");
  expect(
    (iframeWin as unknown as IframeTw).$tw.wiki.getTiddlerText(
      "$:/config/tiddly-cite/style",
      "",
    ),
  ).toBe("ieee");
  await captureDocument(iframeDoc, {
    name: "cite-settings-02-configured",
    expectations: [
      "Zotero's switch is on; the library file row shows the .bib path with '2 sources' and a Remove button.",
      "Citation style reads 'IEEE'.",
    ],
  });

  wiki.disposeWikiShellIframe();
  await zotero.close();
  delete process.env.TIDDLY_ZOTERO_URL;
}, 60000);
