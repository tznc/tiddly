import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const deepLink = vi.hoisted(() => ({
  current: null as string[] | null,
  listener: null as ((urls: string[]) => void) | null,
}));
vi.mock("@tauri-apps/plugin-deep-link", () => ({
  getCurrent: vi.fn(async () => deepLink.current),
  onOpenUrl: vi.fn(async (fn: (urls: string[]) => void) => {
    deepLink.listener = fn;
    return () => {};
  }),
}));

import { parseShareLink, parseWikiLink, useWikiDeepLinks } from "../src/deep-link";

const ID = "0f0e0d0c-0b0a-4908-8706-050403020100";
const LINK = { id: ID, isSynced: true, hash: "" };

describe("parseWikiLink", () => {
  it("reads the wiki id from tiddly://wiki/<id>", () => {
    expect(parseWikiLink(`tiddly://wiki/${ID}`)).toEqual(LINK);
    expect(parseWikiLink(`tiddly://wiki/${ID.toUpperCase()}/`)).toEqual(LINK);
  });

  it("reads the notes of a permalink, also to a wiki that is only on this device", () => {
    expect(parseWikiLink(`tiddly://wiki/${ID}#Reading%20list`)).toEqual({ ...LINK, hash: "#Reading%20list" });
    expect(parseWikiLink("tiddly://local/desktop-20260101-abcdef12#Ana:Ana%20Plan")).toEqual({
      id: "desktop-20260101-abcdef12",
      isSynced: false,
      hash: "#Ana:Ana%20Plan",
    });
  });

  it("ignores other links", () => {
    expect(parseWikiLink("tiddly://auth/callback?code=x")).toBeNull();
    expect(parseWikiLink("tiddly://wiki/not-a-uuid")).toBeNull();
    expect(parseWikiLink("tiddly://local/../secrets")).toBeNull();
    expect(parseWikiLink(`https://tiddly.app/wiki/${ID}`)).toBeNull();
  });
});

describe("parseShareLink", () => {
  const share = (params: Record<string, string>) => parseShareLink(`tiddly://share?${new URLSearchParams(params)}`);

  it("reads a page with its title and quoted text", () => {
    expect(share({ url: "https://a.test/x?y=1#z", title: "A", text: "words" })).toEqual({
      url: "https://a.test/x?y=1#z",
      title: "A",
      text: "words",
    });
  });

  it("finds the address in text, as Android browsers share it", () => {
    expect(share({ text: '"some words"\n https://a.test/x#:~:text=some%20words' })).toEqual({
      url: "https://a.test/x#:~:text=some%20words",
      title: "",
      text: "some words",
    });
  });

  it("takes web addresses only, and no other links", () => {
    expect(share({ url: "file:///etc/passwd", text: "javascript:x" })?.url).toBe("");
    expect(parseShareLink("tiddly://auth/callback?url=https://a.test")).toBeNull();
    expect(parseShareLink("https://share?url=https://a.test")).toBeNull();
  });
});

describe("useWikiDeepLinks", () => {
  beforeEach(() => {
    deepLink.current = null;
    deepLink.listener = null;
  });

  it("opens the wiki from the link that started the app", async () => {
    deepLink.current = [`tiddly://wiki/${ID}`];
    const open = vi.fn();
    renderHook(() => useWikiDeepLinks(open));
    await waitFor(() => expect(open).toHaveBeenCalledWith(LINK));
  });

  it("opens the wiki from a link sent to the running app, and skips sign-in links", async () => {
    const open = vi.fn();
    renderHook(() => useWikiDeepLinks(open));
    await waitFor(() => expect(deepLink.listener).not.toBeNull());
    deepLink.listener!(["tiddly://auth/callback?code=x", `tiddly://wiki/${ID}`]);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(LINK);
  });
});
