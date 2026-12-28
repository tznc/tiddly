import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import App from "../src/App";
import { bridge } from "../src/wiki/bridge";
import { emitEvent } from "./setup";
import { TestWiki } from "./test-utils";

let wiki: TestWiki | undefined;

afterEach(() => {
  wiki?.disposeWikiShellIframe();
  vi.restoreAllMocks();
});

const recordInertAtFocus = () => {
  const wasInert: boolean[] = [];
  const focus = HTMLElement.prototype.focus;
  vi.spyOn(HTMLIFrameElement.prototype, "focus").mockImplementation(function (this: HTMLIFrameElement) {
    wasInert.push(this.hasAttribute("inert"));
    focus.call(this);
  });
  return wasInert;
};

const openHeld = async () => {
  let list = () => {};
  const listed = new Promise<void>((resolve) => (list = resolve));
  const getSkinny = bridge.tw_get_skinny_tiddlers;
  const skinny = vi.spyOn(bridge, "tw_get_skinny_tiddlers").mockImplementation(() => listed.then(getSkinny));
  render(<App />);
  wiki = new TestWiki();
  const opened = wiki.open();
  await waitFor(() => expect(skinny).toHaveBeenCalled(), { timeout: 10_000 });
  return { list, opened, iframe: screen.getByLabelText("TiddlyWiki") as HTMLIFrameElement };
};

it("gives the keyboard to the wiki only once its loading cover is off", async () => {
  const wasInert = recordInertAtFocus();
  const { list, opened, iframe } = await openHeld();
  expect(iframe.hasAttribute("inert")).toBe(true);
  expect(wasInert).toEqual([]);
  list();
  await opened;
  await waitFor(() => expect(document.activeElement).toBe(iframe));
  expect(wasInert).not.toContain(true);
}, 40000);

it("leaves the focus in a dialog that is open when the cover lifts, then gives it to the wiki", async () => {
  const { list, opened, iframe } = await openHeld();
  act(() => emitEvent("open-settings", null));
  const dialog = await screen.findByRole("dialog");
  await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  list();
  await opened;
  await waitFor(() => expect(iframe.hasAttribute("inert")).toBe(false));
  expect(dialog.contains(document.activeElement)).toBe(true);
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(iframe));
}, 40000);

it("gives the keyboard back to the wiki when a shell dialog closes", async () => {
  render(<App />);
  wiki = new TestWiki();
  const { iframe } = await wiki.open();
  act(() => emitEvent("open-settings", null));
  const dialog = await screen.findByRole("dialog");
  await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(iframe));
}, 40000);
