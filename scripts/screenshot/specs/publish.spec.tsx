import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, it, vi } from "vitest";

import App from "../../../src/App";
import { twPutTiddler } from "../../../src/lib/api";
import { TestWiki } from "../../../tests/test-utils";

import type { PublishOptions, PublishResult } from "../../../src/publish/client";
import type { PublishedWiki } from "../../../src/publish/deps";
import { PublishDialog, type PublishProgress } from "../../../src/publish/PublishDialog";
import { selectTiddlers } from "../../../src/publish/site";
import { captureDocument } from "../capture";

afterEach(cleanup);

vi.mock("@tauri-apps/plugin-deep-link", () => ({
  getCurrent: vi.fn(async () => null),
  onOpenUrl: vi.fn(async () => () => {}),
}));
vi.mock("../../../src/sync/auth", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: {} } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    from: (name: string) => ({
      select: () => ({
        maybeSingle: async () => ({ data: name === "usernames" ? { username: "alice" } : null, error: null }),
        order: async () => ({ data: [], error: null }),
      }),
    }),
  },
}));

const TIDDLERS = [
  { title: "Home", text: "" },
  { title: "Getting Started", text: "" },
  { title: "Reading List", text: "" },
  { title: "Secret Plan", text: "", tags: "private" },
  { title: "Draft of 'Home'", text: "", "draft.of": "Home" },
  { title: "$:/StoryList", text: "" },
];

const Harness = ({ gate }: { gate: Promise<void> }) => {
  const [username, setUsername] = useState<string | null>(null);
  const [selection, setSelection] = useState(selectTiddlers(TIDDLERS, ["private"]));
  const [progress, setProgress] = useState<PublishProgress | null>(null);
  const [result, setResult] = useState<PublishResult | null>(null);
  const [published, setPublished] = useState<PublishedWiki[]>([]);
  return (
    <PublishDialog
      open
      onOpenChange={() => {}}
      signedIn
      username={username}
      wikiName="Garden Notes"
      defaultHome="Home"
      defaultSlug="notes"
      published={published}
      selection={selection}
      progress={progress}
      result={result}
      error={null}
      onSignIn={() => {}}
      onClaim={async (name) => setUsername(name)}
      onPreview={(tags) => setSelection(selectTiddlers(TIDDLERS, tags))}
      onPublish={async (o: PublishOptions) => {
        setProgress({ step: "uploading", done: 4, total: 7 });
        await gate;
        setProgress(null);
        setResult({
          url: `https://pub.tiddly.app/${username}/${o.slug}/`,
          appOnly: ["Garden Sketch", "This Week"],
        });
        setPublished([
          { slug: o.slug, mode: o.mode, publishedAt: "2026-12-18T00:00:00Z", sizeBytes: 9000, live: true },
        ]);
      }}
      onUnpublish={async () => setPublished([])}
    />
  );
};

it("captures claiming a username, previewing and publishing", async () => {
  const user = userEvent.setup();
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  render(<Harness gate={gate} />);

  await user.type(await screen.findByLabelText("Username"), "alice");
  await captureDocument(document, {
    name: "publish-01-claim",
    expectations: [
      "A 'Publish to the web' dialog asks for a username, with 'alice' typed in the Username field.",
      "A Claim button sits under a hint about 3–30 lowercase letters, digits and hyphens.",
    ],
  });

  await user.click(screen.getByRole("button", { name: "Claim" }));
  await screen.findByText("3 tiddlers will be public");
  await captureDocument(document, {
    name: "publish-02-preview",
    expectations: [
      "The dialog shows the address pub.tiddly.app/alice/notes/, the Pages / Interactive TiddlyWiki choice, and a 'Leave out tiddlers tagged' field holding 'private'.",
      "A bordered box says '3 tiddlers will be public' and lists Getting Started, Home and Reading List; 'Secret Plan' is not in that list.",
      "A Publish button is at the bottom.",
    ],
  });

  await user.click(screen.getByRole("button", { name: "Publish" }));
  await screen.findByText("Uploading 4 of 7 files…");
  await captureDocument(document, {
    name: "publish-03-uploading",
    expectations: ["'Uploading 4 of 7 files…' shows above a disabled Publish button."],
  });

  release();
  await screen.findByRole("link", { name: "https://pub.tiddly.app/alice/notes/" });
  await captureDocument(document, {
    name: "publish-04-live",
    expectations: [
      "'Live at https://pub.tiddly.app/alice/notes/' shows as a link, and a box below it says which tiddlers show a note: Garden Sketch and This Week.",
      "The button now reads Republish, and 'Your published wikis' lists pub.tiddly.app/alice/notes/ as a link with Copy link and Unpublish buttons.",
    ],
  });
}, 60000);

it("captures the Publish dialog over a real wiki", async () => {
  render(<App />);
  const wiki = new TestWiki();
  await wiki.open();
  await twPutTiddler("$:/SiteTitle", { title: "$:/SiteTitle", text: "Garden Notes" });
  await twPutTiddler("Tomatoes", { title: "Tomatoes", text: "Stake them early." });
  await twPutTiddler("Seed Budget", { title: "Seed Budget", text: "$40", tags: "private" });

  window.postMessage({ type: "tiddly:open-publish" }, "*");
  const dialog = await screen.findByRole("dialog", { name: "Publish to the web" });
  await within(dialog).findByText("Tomatoes", { selector: "li" });
  await userEvent.setup().click(within(dialog).getByText(/left out/));
  await within(dialog).findByText(/Seed Budget/);
  await captureDocument(document, {
    name: "publish-05-real-wiki",
    expectations: [
      "The Publish dialog sits over the open wiki, with the address pub.tiddly.app/alice/garden-notes/.",
      "'Tomatoes' is in the public list; the expanded 'left out' list shows 'Seed Budget — excluded tag: private' and system tiddlers.",
    ],
  });
  wiki.disposeWikiShellIframe();
}, 90000);
