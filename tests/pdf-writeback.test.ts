import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  openDesktopPath,
  pdfSyncAnnotations,
  twGetTiddler,
  twPutTiddler,
} from "../src/lib/api";
import type { AnnotSpec } from "../src/wiki/plugins/tiddly-pdf/writeback-core";
import { textPdf } from "../e2e/pdf-fixture";
import { TestWiki } from "./test-utils";

const spec = (id: string, contents: string): AnnotSpec => ({
  page: 0,
  subtype: "Highlight",
  rect: [72, 700, 300, 712],
  quadPoints: [[72, 712, 300, 712, 72, 700, 300, 700]],
  color: [0.29, 0.87, 0.5],
  contents,
  name: `tiddly:${id}`,
  author: "Tiddly",
});

describe("pdf_sync_annotations", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("writes annotations into the stored PDF, on disk, and replaces them on the next sync", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    await twPutTiddler("Paper.pdf", {
      type: "application/pdf",
      text: textPdf(2).toString("base64"),
    });

    await pdfSyncAnnotations("Paper.pdf", [spec("1", "First note")], "stamp-1");
    const onDisk = () =>
      readFileSync(join(wiki!.tiddlersDir, "Paper.pdf")).toString("latin1");
    expect(onDisk()).toContain("(tiddly:1)");
    expect(onDisk()).toContain("(First note)");
    expect((await twGetTiddler("Paper.pdf"))["tiddly-pdf-written"]).toBe(
      "stamp-1",
    );

    await pdfSyncAnnotations(
      "Paper.pdf",
      [spec("2", "Second note")],
      "stamp-2",
    );
    expect(onDisk()).toContain("(tiddly:2)");
    expect(onDisk()).not.toContain("(tiddly:1)");
    expect((await twGetTiddler("Paper.pdf")).type).toBe("application/pdf");
  });

  it("reports a PDF tiddler that does not exist", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    await expect(
      pdfSyncAnnotations("Missing.pdf", [], "x"),
    ).rejects.toBeTruthy();
  });
});
