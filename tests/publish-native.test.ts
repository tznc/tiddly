import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import { openDesktopPath, publishTiddlers, publishUpload, publishUploadProgress, twPutTiddler } from "../src/lib/api";
import { TestWiki } from "./test-utils";

const PIXEL = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 255, 254]);

/** publish_tiddlers / publish_upload, through the real Rust handlers. */
describe("publish commands", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("returns every tiddler with its text, system tiddlers included", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    await twPutTiddler("Home", { title: "Home", text: "Welcome", tags: "Docs" });
    await twPutTiddler("$:/SiteTitle", { title: "$:/SiteTitle", text: "My Notes" });

    const byTitle = Object.fromEntries((await publishTiddlers()).map((t) => [t.title, t]));
    expect(byTitle.Home).toMatchObject({ text: "Welcome", tags: "Docs" });
    expect(byTitle["$:/SiteTitle"]).toMatchObject({ text: "My Notes" });
  });

  it("returns images with their size but without their bytes", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    await twPutTiddler("Photo", {
      title: "Photo",
      type: "image/png",
      text: PIXEL.toString("base64"),
      caption: "Coast",
    });
    await twPutTiddler("Logo", { title: "Logo", type: "image/svg+xml", text: "<svg/>" });

    const byTitle = Object.fromEntries((await publishTiddlers()).map((t) => [t.title, t]));
    expect(byTitle.Photo).toMatchObject({ type: "image/png", caption: "Coast", _size: String(PIXEL.length) });
    expect(byTitle.Photo.text).toBeUndefined();
    expect(byTitle.Logo).toMatchObject({ type: "image/svg+xml", _size: "6" });
  });

  it("PUTs an image tiddler as the file it holds", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    await twPutTiddler("Photo", { title: "Photo", type: "image/png", text: PIXEL.toString("base64") });
    await twPutTiddler("Logo", { title: "Logo", type: "image/svg+xml", text: "<svg/>" });
    const received: Record<string, Buffer> = {};
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        received[`${req.url} ${req.headers["content-type"]}`] = Buffer.concat(chunks);
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      await publishUpload([
        { url: `${origin}/photo.png`, body: "", contentType: "image/png", tiddler: "Photo" },
        { url: `${origin}/logo.svg`, body: "", contentType: "image/svg+xml", tiddler: "Logo" },
      ]);
    } finally {
      server.close();
    }
    expect(received["/photo.png image/png"].equals(PIXEL)).toBe(true);
    expect(received["/logo.svg image/svg+xml"].toString()).toBe("<svg/>");
  });

  it("PUTs each file to its URL with its content type", async () => {
    const received: { url: string; type: string; body: string }[] = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        received.push({ url: `${req.method} ${req.url}`, type: String(req.headers["content-type"]), body });
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    try {
      await publishUpload([
        { url: `http://127.0.0.1:${port}/w/a/v1/index.html`, body: "<p>hi</p>", contentType: "text/html" },
        { url: `http://127.0.0.1:${port}/w/a/v1/style.css`, body: "p{}", contentType: "text/css" },
      ]);
    } finally {
      server.close();
    }
    expect(received.sort((a, b) => a.url.localeCompare(b.url))).toEqual([
      { url: "PUT /w/a/v1/index.html", type: "text/html", body: "<p>hi</p>" },
      { url: "PUT /w/a/v1/style.css", type: "text/css", body: "p{}" },
    ]);
    expect(await publishUploadProgress()).toEqual({ done: 2, total: 2 });
  });
});
