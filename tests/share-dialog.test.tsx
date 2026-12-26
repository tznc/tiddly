import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const deepLink = vi.hoisted(() => ({ listener: null as ((urls: string[]) => void) | null }));
vi.mock("@tauri-apps/plugin-deep-link", () => ({
  getCurrent: vi.fn(async () => null),
  onOpenUrl: vi.fn(async (fn: (urls: string[]) => void) => {
    deepLink.listener = fn;
    return () => {};
  }),
}));
const toast = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { ShareDialog } from "../src/ShareDialog";
import { setFeatureEnabled } from "../src/lib/feature-flags";

const LINK = `tiddly://share?${new URLSearchParams({ url: "https://a.test/x", title: "A page", text: "words" })}`;
const posted = vi.fn();

beforeEach(async () => {
  render(
    <>
      <iframe aria-label="TiddlyWiki" />
      <ShareDialog />
    </>,
  );
  const frame = screen.getByLabelText<HTMLIFrameElement>("TiddlyWiki").contentWindow!;
  vi.spyOn(frame, "postMessage").mockImplementation(posted);
  await waitFor(() => expect(deepLink.listener).not.toBeNull());
});
afterEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});
const receive = (link: string) => act(() => deepLink.listener!([link]));

it("sends a shared page to the wiki only after a choice", async () => {
  setFeatureEnabled("browser", true);
  receive(LINK);
  await screen.findByText("https://a.test/x");
  expect(posted).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Save as note" }));
  expect(posted.mock.calls[0][0]).toMatchObject({ type: "tiddly:share", action: "save", url: "https://a.test/x" });

  posted.mockClear();
  receive(LINK);
  await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  expect(posted).not.toHaveBeenCalled();
});

it("says how to turn the browser on while it is off", () => {
  setFeatureEnabled("browser", false);
  receive(LINK);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(toast.info.mock.calls[0][0]).toContain("turn on Web browser in Settings > Plugins");
});
