import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import App from "../src/App";
import { twPutTiddler } from "../src/lib/api";
import { resetTauriMocks, setCommandHandler } from "./setup";
import { TestWiki } from "./test-utils";

const calls: Record<string, unknown>[] = [];
vi.mock("@tauri-apps/plugin-deep-link", () => ({
  getCurrent: vi.fn(async () => null),
  onOpenUrl: vi.fn(async () => () => {}),
}));
vi.mock("../src/sync/auth", async (importOriginal) => {
  const table = (rows: unknown) => ({
    select: () => ({
      maybeSingle: async () => ({ data: rows, error: null }),
      order: async () => ({ data: [], error: null }),
    }),
  });
  return {
    ...(await importOriginal<object>()),
    supabase: {
      auth: {
        getSession: async () => ({ data: { session: { access_token: "t" } } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      },
      from: (name: string) => table(name === "usernames" ? { username: "alice" } : null),
      rpc: async () => ({ data: null, error: null }),
      functions: {
        invoke: async (_fn: string, { body }: { body: Record<string, unknown> }) => {
          calls.push(body);
          if (body.action === "begin") return { data: { wikiId: "w1", version: "v1" }, error: null };
          if (body.action === "sign")
            return {
              data: { urls: Object.fromEntries((body.paths as string[]).map((p) => [p, `https://r2.test/${p}`])) },
              error: null,
            };
          return { data: { url: "https://pub.tiddly.app/alice/notes/" }, error: null };
        },
      },
    },
  };
});

afterEach(() => {
  calls.length = 0;
  cleanup();
  resetTauriMocks();
});

it("opens from the wiki, previews the real tiddlers and publishes them", async () => {
  const uploads: { url: string; body: string }[] = [];
  setCommandHandler("publish_upload", (args) => {
    uploads.push(...(args as { files: { url: string; body: string }[] }).files);
    return null;
  });
  render(<App />);
  const wiki = new TestWiki();
  const session = await wiki.open();
  await twPutTiddler("Public Note", { title: "Public Note", text: "Visible to all" });
  await twPutTiddler("Diary", { title: "Diary", text: "keep out", tags: "private" });

  window.postMessage({ type: "tiddly:open-publish" }, "*");
  const dialog = await screen.findByRole("dialog", { name: "Publish to the web" });
  const pub = await within(dialog).findByRole("list", { name: "Will be public" });
  expect(within(pub).getByText("Public Note")).toBeTruthy();
  expect(within(pub).queryByText("Diary")).toBeNull();

  await userEvent.setup().click(within(dialog).getByRole("button", { name: "Publish" }));
  await within(dialog).findByRole("link", { name: "https://pub.tiddly.app/alice/notes/" });

  expect(calls.map((c) => c.action)).toEqual(["begin", "sign", "commit"]);
  const page = uploads.find((u) => u.url === "https://r2.test/public-note/index.html");
  expect(page?.body).toContain("Visible to all");
  expect(uploads.some((u) => u.body.includes("keep out"))).toBe(false);
  session.iframe && wiki.disposeWikiShellIframe();
}, 90000);

it("publishes exactly the notes the preview lists after the dialog is reopened", async () => {
  const uploads: { url: string; body: string }[] = [];
  setCommandHandler("publish_upload", (args) => {
    uploads.push(...(args as { files: { url: string; body: string }[] }).files);
    return null;
  });
  render(<App />);
  const wiki = new TestWiki();
  await wiki.open();
  await twPutTiddler("Diary", { title: "Diary", text: "dear diary", tags: "private" });
  await twPutTiddler("Plans", { title: "Plans", text: "secret plans", tags: "internal" });
  const user = userEvent.setup();

  window.postMessage({ type: "tiddly:open-publish" }, "*");
  const tags = await screen.findByLabelText<HTMLInputElement>("Leave out tiddlers tagged");
  await user.clear(tags);
  await user.type(tags, "internal");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  window.postMessage({ type: "tiddly:open-publish" }, "*");
  const pub = await screen.findByRole("list", { name: "Will be public" });
  expect(screen.getByLabelText<HTMLInputElement>("Leave out tiddlers tagged").value).toBe("internal");
  expect(within(pub).getByText("Diary")).toBeTruthy();
  expect(within(pub).queryByText("Plans")).toBeNull();

  await twPutTiddler("Late Note", { title: "Late Note", text: "written after the preview" });
  await user.click(screen.getByRole("button", { name: "Publish" }));
  await screen.findByRole("link", { name: "https://pub.tiddly.app/alice/notes/" });
  const site = uploads.map((u) => u.body).join("\n");
  expect(site).toContain("dear diary");
  expect(site).not.toContain("secret plans");
  expect(site).not.toContain("written after the preview");
  wiki.disposeWikiShellIframe();
}, 90000);
