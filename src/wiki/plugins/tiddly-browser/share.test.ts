import { beforeEach, expect, it } from "vitest";
import type { FakeTiddler } from "../tiddly-canvas/test-wiki";
import { readBrowser } from "./browser-state";
import { installShare } from "./share";
import { installWiki } from "./test-wiki";

let store: Map<string, FakeTiddler>;
beforeEach(() => {
  store = installWiki();
});

const shareAsTheShell = (data: object) =>
  window.dispatchEvent(new MessageEvent("message", { source: window, data: { type: "tiddly:share", ...data } }));

it("opens a shared page, saves one as a note, and takes web pages only", () => {
  installShare();
  shareAsTheShell({ action: "open", url: "file:///etc/passwd" });
  expect(readBrowser()).toBeNull();
  shareAsTheShell({ action: "open", url: "https://a.test/" });
  expect(readBrowser()?.href).toBe("https://a.test/");
  shareAsTheShell({ action: "save", url: "https://a.test/", title: "Shared", text: "<$button/>" });
  expect(store.get("Shared")?.fields.text).toContain("[ext[Shared|https://a.test/]]");
  expect(store.get("Shared")?.fields.text).not.toContain("<$button");
  expect(store.get("$:/StoryList")?.fields.list).toEqual(["Shared"]);
});
