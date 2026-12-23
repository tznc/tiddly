import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NoteLinks, openNotes } from "../src/NoteLinks";

describe("NoteLinks", () => {
  let frame: HTMLIFrameElement;
  let posted: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    window.history.replaceState(null, "", "/");
    frame = document.createElement("iframe");
    frame.setAttribute("aria-label", "TiddlyWiki");
    document.body.append(frame);
    posted = vi.fn();
    frame.contentWindow!.postMessage = posted as typeof window.postMessage;
  });
  afterEach(() => frame.remove());

  const fromWiki = (type: string) =>
    window.dispatchEvent(new MessageEvent("message", { data: { type }, source: frame.contentWindow }));

  it("gives a synced wiki the link that opens it on each device, and other wikis a link for this device", () => {
    const { rerender } = render(<NoteLinks wikiId="desktop-1" linkedWikiId={null} />);
    expect(window.__TIDDLY_WIKI_ADDRESS__).toBe("tiddly://local/desktop-1");
    rerender(<NoteLinks wikiId="desktop-1" linkedWikiId="0f0e0d0c-0b0a-4908-8706-050403020100" />);
    expect(window.__TIDDLY_WIKI_ADDRESS__).toBe("tiddly://wiki/0f0e0d0c-0b0a-4908-8706-050403020100");
  });

  it("hands the notes of a link to the wiki once, when it asks", () => {
    render(<NoteLinks wikiId="desktop-1" linkedWikiId={null} />);
    openNotes("#Ana");
    expect(posted).toHaveBeenCalledWith({ type: "tiddly:notes-waiting" }, "*");
    fromWiki("tiddly:request-notes");
    fromWiki("tiddly:request-notes");
    expect(posted.mock.calls.filter(([message]) => message.type === "tiddly:open-notes")).toEqual([
      [{ type: "tiddly:open-notes", hash: "#Ana" }, "*"],
    ]);
  });

  it("on the web, links to the page and opens the notes in its address", async () => {
    window.history.replaceState(null, "", "/app/?wiki=ana/books#Reading%20list");
    render(<NoteLinks wikiId="web" linkedWikiId={null} isWeb />);
    expect(window.__TIDDLY_WIKI_ADDRESS__).toBe(`${window.location.origin}/app/?wiki=ana/books`);
    fromWiki("tiddly:request-notes");
    expect(posted).toHaveBeenCalledWith({ type: "tiddly:open-notes", hash: "#Reading%20list" }, "*");
    expect(window.location.hash).toBe("");

    window.location.hash = "#Ana";
    await waitFor(() => expect(posted).toHaveBeenCalledWith({ type: "tiddly:notes-waiting" }, "*"));
    fromWiki("tiddly:request-notes");
    expect(posted).toHaveBeenLastCalledWith({ type: "tiddly:open-notes", hash: "#Ana" }, "*");
  });
});
