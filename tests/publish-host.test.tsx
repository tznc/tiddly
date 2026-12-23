import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import App from "../src/App";
import { subwikiAdd, subwikiSwitch, twPutTiddler } from "../src/lib/api";
import { resetTauriMocks, setCommandHandler } from "./setup";
import { TestWiki } from "./test-utils";

const calls: Record<string, unknown>[] = [];
let published: Record<string, unknown>[] = [];
vi.mock("@tauri-apps/plugin-deep-link", () => ({
  getCurrent: vi.fn(async () => null),
  onOpenUrl: vi.fn(async () => () => {}),
}));
vi.mock("../src/sync/auth", async (importOriginal) => {
  const table = (rows: unknown) => ({
    select: () => ({
      maybeSingle: async () => ({ data: rows, error: null }),
      order: async () => ({ data: published, error: null }),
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
          const slug = String(calls.filter((c) => c.action === "begin").at(-1)?.slug);
          if (body.action === "commit") published = [{ slug, mode: "static", current_version: "v1" }];
          return { data: { url: `https://pub.tiddly.app/alice/${slug}/` }, error: null };
        },
      },
    },
  };
});

afterEach(() => {
  cleanup();
  calls.length = 0;
  localStorage.clear();
  vi.unstubAllGlobals();
  published = [];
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

  const user = userEvent.setup();
  await user.clear(within(dialog).getByLabelText("Address"));
  await user.type(within(dialog).getByLabelText("Address"), "notes");
  await user.click(within(dialog).getByRole("button", { name: "Publish" }));
  await within(dialog).findByRole("link", { name: "https://pub.tiddly.app/alice/notes/" });

  expect(calls.map((c) => c.action)).toEqual(["begin", "sign", "commit"]);
  const page = uploads.find((u) => u.url === "https://r2.test/public-note/index.html");
  expect(page?.body).toContain("Visible to all");
  expect(uploads.some((u) => u.body.includes("keep out"))).toBe(false);
  session.iframe && wiki.disposeWikiShellIframe();
}, 90000);

it("proposes an address and a home page, and says when the first upload fails", async () => {
  setCommandHandler("publish_upload", () => {
    published = [
      { slug: "notizen-fur-arzte", mode: "static", published_at: null, size_bytes: 0, current_version: null },
    ];
    throw new Error("The connection was lost");
  });
  render(<App />);
  const wiki = new TestWiki();
  await wiki.open();
  await twPutTiddler("$:/SiteTitle", { title: "$:/SiteTitle", text: "Notizen für Ärzte 日本" });
  await twPutTiddler("Tomatoes", { title: "Tomatoes", text: "Stake them early." });

  window.postMessage({ type: "tiddly:open-publish" }, "*");
  const dialog = await screen.findByRole("dialog", { name: "Publish to the web" });
  await within(dialog).findByText("Notizen für Ärzte 日本");
  expect((within(dialog).getByLabelText("Address") as HTMLInputElement).value).toBe("notizen-fur-arzte");
  const home = within(dialog).getByLabelText("Home page") as HTMLSelectElement;
  expect([...home.options].map((o) => o.value)).toEqual(["", "GettingStarted", "Tomatoes"]);
  expect(home.value).toBe("");

  await userEvent.setup().click(within(dialog).getByRole("button", { name: "Publish" }));
  expect((await within(dialog).findByRole("alert")).textContent).toContain("The connection was lost");
  await within(dialog).findByText(/Not live yet/);
  expect(within(dialog).queryByRole("button", { name: "Republish" })).toBeNull();
  wiki.disposeWikiShellIframe();
}, 90000);

it("names the sub wiki that is open", async () => {
  render(<App />);
  const wiki = new TestWiki();
  await wiki.open();
  const recipes = await subwikiAdd("Recipes", `${wiki.rootPath}/recipes`);
  await subwikiSwitch(recipes.id);

  window.postMessage({ type: "tiddly:open-publish" }, "*");
  const dialog = await screen.findByRole("dialog", { name: "Publish to the web" });
  await within(dialog).findByText("Recipes");
  expect((within(dialog).getByLabelText("Address") as HTMLInputElement).value).toBe("recipes");
  wiki.disposeWikiShellIframe();
}, 90000);

it("remembers each wiki's settings, and asks before one wiki replaces another's site", async () => {
  setCommandHandler("publish_upload", () => null);
  vi.stubGlobal("fetch", async () => new Response("/* core */"));
  const begun = () => calls.filter((c) => c.action === "begin").length;
  const user = userEvent.setup();
  const openDialog = async (wiki: TestWiki, title: string) => {
    await wiki.open();
    await twPutTiddler("$:/SiteTitle", { title: "$:/SiteTitle", text: title });
    window.postMessage({ type: "tiddly:open-publish" }, "*");
    const dialog = await screen.findByRole("dialog", { name: "Publish to the web" });
    await within(dialog).findByText(title);
    await within(dialog).findByRole("list", { name: "Will be public" });
    return within(dialog);
  };
  const fill = async (field: HTMLElement, text: string) => {
    await user.clear(field);
    await user.type(field, text);
  };
  render(<App />);
  const trips = new TestWiki();
  const garden = new TestWiki();

  let dialog = await openDialog(trips, "Trip Log");
  await fill(dialog.getByLabelText("Address"), "journal");
  await fill(dialog.getByLabelText("Leave out tiddlers tagged"), "private, drafts");
  await user.click(dialog.getByRole("radio", { name: /Interactive/ }));
  await user.click(dialog.getByRole("button", { name: "Publish" }));
  await user.click(await dialog.findByRole("button", { name: "Republish" }));
  await waitFor(() => expect(calls.filter((c) => c.action === "commit")).toHaveLength(2));

  dialog = await openDialog(garden, "Garden Notes");
  expect((dialog.getByLabelText("Address") as HTMLInputElement).value).toBe("garden-notes");
  expect((dialog.getByLabelText("Leave out tiddlers tagged") as HTMLInputElement).value).toBe("private");
  await fill(dialog.getByLabelText("Address"), "journal");
  await user.click(dialog.getByRole("button", { name: "Publish" }));
  let ask = await screen.findByRole("alertdialog", { name: "Replace the site at journal?" });
  expect(ask.textContent).toContain("Trip Log");
  await user.click(within(ask).getByRole("button", { name: "Cancel" }));
  expect(begun()).toBe(2);

  await user.click(dialog.getByRole("button", { name: "Publish" }));
  ask = await screen.findByRole("alertdialog");
  await user.click(within(ask).getByRole("button", { name: "Replace site" }));
  await dialog.findByRole("button", { name: "Republish" });
  expect(begun()).toBe(3);

  dialog = await openDialog(trips, "Trip Log");
  expect((dialog.getByLabelText("Address") as HTMLInputElement).value).toBe("journal");
  expect((dialog.getByLabelText("Leave out tiddlers tagged") as HTMLInputElement).value).toBe("private, drafts");
  expect(dialog.getByRole("radio", { name: /Interactive/ }).getAttribute("aria-checked")).toBe("true");
  expect(dialog.queryByRole("button", { name: "Republish" })).toBeNull();
  trips.disposeWikiShellIframe();
  garden.disposeWikiShellIframe();
}, 120000);
