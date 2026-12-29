import { beforeEach, expect, it } from "vitest";
import type { FakeTiddler } from "../tiddly-canvas/test-wiki";
import { readBrowser } from "./browser-state";
import { notesCiting } from "./notes";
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

it("keeps wikitext in a shared address out of the note, which the page still finds", () => {
  const url = "https://a.test/x?q=]]<$button>Press</$button>{{Secret}}#:~:text=a%20b";
  shareAsTheShell({ action: "save", url, title: "Link" });
  shareAsTheShell({ action: "save", url, title: "Quote", text: "words" });
  const safe = "https://a.test/x?q=%5D%5D%3C$button%3EPress%3C/$button%3E%7B%7BSecret%7D%7D#:~:text=a%20b";
  expect(store.get("Link")?.fields.text).toBe(`[ext[Link|${safe}]]\n`);
  expect(store.get("Quote")?.fields.text).toContain(`[ext[Quote|${safe}]]`);
  expect(notesCiting(url).map(({ title }) => title)).toEqual(["Link", "Quote"]);
});

it("keeps a password in a shared address out of the note", () => {
  installShare();
  shareAsTheShell({ action: "save", url: "https://sam:test-password@a.test/x", title: "Secret" });
  expect(store.get("Secret")?.fields.text).toContain("https://a.test/x");
  expect(store.get("Secret")?.fields.text).not.toContain("test-password");
});

it("opens the note of a saved page at the bottom in the bottom style", () => {
  for (const name of ["Inside", "Outside"]) {
    const title = `$:/config/Navigation/openLinkFrom${name}River`;
    store.set(title, { fields: { title, text: "bottom" } });
  }
  store.set("$:/StoryList", { fields: { title: "$:/StoryList", list: ["Other"] } });
  installShare();
  shareAsTheShell({ action: "save", url: "https://a.test/", title: "Shared", text: "" });
  expect((store.get("$:/StoryList")?.fields.list as string[])[0]).toBe("Other");
});
