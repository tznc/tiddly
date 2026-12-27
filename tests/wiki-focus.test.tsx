import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import App from "../src/App";
import { emitEvent } from "./setup";
import { TestWiki } from "./test-utils";

let wiki: TestWiki | undefined;

afterEach(() => wiki?.disposeWikiShellIframe());

it("gives the keyboard to the wiki once it has loaded", async () => {
  render(<App />);
  wiki = new TestWiki();
  const { iframe } = await wiki.open();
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
