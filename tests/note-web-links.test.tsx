import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { openUrl } from "@tauri-apps/plugin-opener";
import App from "../src/App";
import { openNote, TestWiki } from "./test-utils";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

type TwWiki = { addTiddler(fields: Record<string, unknown>): void; getTiddlerText(title: string): string | undefined };
type TwWindow = Window & { $tw: { wiki: TwWiki } };

const URL = "https://site.invalid/x";
let wiki: TestWiki;

beforeEach(() => {
  localStorage.clear();
  vi.mocked(openUrl).mockClear();
  render(<App />);
  wiki = new TestWiki();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  wiki.disposeWikiShellIframe();
});

const openWith = async (fields: Record<string, string>) => {
  const session = await wiki.open();
  const { iframeWin, iframeQueries } = session;
  await iframeQueries.findByText("Changes are persisted in the selected wiki folder.");
  (iframeWin as unknown as TwWindow).$tw.wiki.addTiddler({ title: "Links", ...fields });
  openNote(iframeWin, "Links");
  return { ...session, link: await iframeQueries.findByRole("link", { name: "Plain" }) };
};

it("opens a web link of a note in the system browser", async () => {
  const { link, user } = await openWith({ type: "text/vnd.tiddlywiki", text: `[ext[Plain|${URL}]]` });
  await user.click(link);
  await waitFor(() => expect(openUrl).toHaveBeenCalledWith(URL));
});

it("opens a web link of a Markdown note, and leaves it alone while the note is edited", async () => {
  const { link, iframeDoc, user } = await openWith({ type: "text/x-markdown", text: `Read [Plain](${URL}).` });
  expect(link.closest("[contenteditable=true]")).toBeTruthy();
  await user.click(link);
  await waitFor(() => expect(openUrl).toHaveBeenCalledWith(URL));
  vi.mocked(openUrl).mockClear();
  iframeDoc.querySelector<HTMLElement>(".ProseMirror")!.focus();
  await user.click(link);
  expect(openUrl).not.toHaveBeenCalled();
});

it("opens a new browser tab on tiddly.app", async () => {
  const { link, user } = await openWith({ type: "text/vnd.tiddlywiki", text: `[ext[Plain|${URL}]]` });
  const opened = vi.spyOn(window, "open").mockReturnValue(null);
  vi.stubEnv("MODE", "web");
  await user.click(link);
  expect(opened).toHaveBeenCalledWith(URL, "_blank", "noopener,noreferrer");
});

it("opens a reference of a Markdown note in the browser pane", async () => {
  const ref = `${URL}#:~:text=words`;
  const { link, iframeWin, user } = await openWith({ type: "text/x-markdown", text: `Read [Plain](${ref}).` });
  await user.click(link);
  const { wiki } = (iframeWin as unknown as TwWindow).$tw;
  await waitFor(() => expect(wiki.getTiddlerText("$:/state/tiddly-browser/pane")).toBe(ref));
  expect(openUrl).not.toHaveBeenCalled();
});
