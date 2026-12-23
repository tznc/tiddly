import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PublishDialog, type PublishDialogProps } from "../src/publish/PublishDialog";

const tiddlers = [
  { title: "Home" },
  { title: "Getting Started", tags: "drafts" },
  { title: "$:/StoryList" },
  { title: "Secret Plan", tags: "private" },
];
const props = (over: Partial<PublishDialogProps> = {}): PublishDialogProps => ({
  open: true,
  onOpenChange: vi.fn(),
  signedIn: true,
  username: "alice",
  wikiName: "Garden Notes",
  defaultSlug: "notes",
  saved: null,
  ownSlugs: ["notes"],
  conflict: null,
  published: [],
  snapshot: { tiddlers, defaultHome: () => "" },
  progress: null,
  result: null,
  error: null,
  onSignIn: vi.fn(),
  onClaim: vi.fn(async () => {}),
  onPublish: vi.fn(async () => {}),
  onUnpublish: vi.fn(async () => {}),
  onReplace: vi.fn(),
  onKeep: vi.fn(),
  ...over,
});

afterEach(cleanup);

describe("PublishDialog", () => {
  it("asks a signed-out user to sign in", async () => {
    const p = props({ signedIn: false, username: null });
    render(<PublishDialog {...p} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Sign in to publish" }));
    expect(p.onSignIn).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  });

  it("claims a username before anything else", async () => {
    const p = props({ username: null });
    render(<PublishDialog {...p} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Username"), "alice");
    await user.click(screen.getByRole("button", { name: "Claim" }));
    expect(p.onClaim).toHaveBeenCalledWith("alice");
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  });

  it("shows exactly what will be public and what is left out", () => {
    render(<PublishDialog {...props()} />);
    const pub = screen.getByRole("list", { name: "Will be public" });
    expect(
      within(pub)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["Getting Started", "Home"]);
    expect(screen.getByText("2 tiddlers will be public")).toBeTruthy();
    expect(screen.getByText(/Secret Plan/).textContent).toContain("excluded tag: private");
    expect(screen.getByText("pub.tiddly.app/alice/notes/")).toBeTruthy();
  });

  it("says which images go along, when the wiki has any", () => {
    const { rerender } = render(<PublishDialog {...props()} />);
    const line = "An image is public only if one of these tiddlers shows it.";
    expect(screen.queryByText(line)).toBeNull();
    const snapshot = { tiddlers: [...tiddlers, { title: "Photo", type: "image/png" }], defaultHome: () => "" };
    rerender(<PublishDialog {...props({ snapshot })} />);
    expect(screen.getByText(line)).toBeTruthy();
  });

  it("previews and publishes with the same excluded tags", async () => {
    const p = props();
    render(<PublishDialog {...p} />);
    const user = userEvent.setup();
    const tags = screen.getByLabelText("Leave out tiddlers tagged");
    const listed = () =>
      within(screen.getByRole("list", { name: "Will be public" }))
        .getAllByRole("listitem")
        .map((li) => li.textContent);
    await user.clear(tags);
    expect(listed()).toEqual(["Getting Started", "Home", "Secret Plan"]);
    await user.type(tags, "private, drafts");
    expect(listed()).toEqual(["Home"]);
    await user.click(screen.getByRole("button", { name: "Publish" }));
    expect(p.onPublish).toHaveBeenCalledWith({
      slug: "notes",
      mode: "static",
      excludeTags: ["private", "drafts"],
      home: "",
    });
  });

  it("waits for the preview before it can publish", () => {
    render(<PublishDialog {...props({ snapshot: null })} />);
    expect(screen.getByText("Reading your tiddlers…")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Will be public" })).toBeNull();
    expect((screen.getByRole("button", { name: "Publish" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("publishes with the chosen slug and mode", async () => {
    const p = props();
    render(<PublishDialog {...p} />);
    const user = userEvent.setup();
    await user.clear(screen.getByLabelText("Address"));
    await user.type(screen.getByLabelText("Address"), "my-notes");
    await user.click(screen.getByRole("radio", { name: /Interactive TiddlyWiki/ }));
    await user.click(screen.getByRole("button", { name: "Publish" }));
    expect(p.onPublish).toHaveBeenCalledWith({
      slug: "my-notes",
      mode: "interactive",
      excludeTags: ["private"],
      home: "",
    });
  });

  it("refuses an invalid address", async () => {
    const p = props();
    render(<PublishDialog {...p} />);
    const user = userEvent.setup();
    const address = screen.getByLabelText("Address");
    expect(address.getAttribute("aria-invalid")).toBe("false");
    await user.clear(address);
    expect(screen.getByText("Enter an address.")).toBeTruthy();
    await user.type(address, "Bad Slug!");
    expect((screen.getByRole("button", { name: "Publish" }) as HTMLButtonElement).disabled).toBe(true);
    expect(address.getAttribute("aria-invalid")).toBe("true");
    const why = document.getElementById(address.getAttribute("aria-describedby")!);
    expect(why?.textContent).toBe("Use only the letters a to z, digits and hyphens, with no spaces.");
  });

  it("shows progress, then the public URL", () => {
    const { rerender } = render(<PublishDialog {...props({ progress: { step: "uploading", done: 3, total: 7 } })} />);
    expect(screen.getByText("Uploading 3 of 7 files…")).toBeTruthy();
    const url = "https://pub.tiddly.app/alice/notes/";
    rerender(<PublishDialog {...props({ result: { url, appOnly: [] } })} />);
    expect(screen.getByRole("link", { name: url })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Have a note on the site" })).toBeNull();
  });

  it("names the tiddlers with parts that only work in the app", () => {
    const url = "https://pub.tiddly.app/alice/notes/";
    render(<PublishDialog {...props({ result: { url, appOnly: ["Agenda", "Sketch"] } })} />);
    const affected = screen.getByRole("list", { name: "Have a note on the site" });
    expect(
      within(affected)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["Agenda", "Sketch"]);
  });

  it("lists published wikis and unpublishes after confirming", async () => {
    const p = props({
      published: [{ slug: "notes", mode: "static", publishedAt: "2026-12-18T00:00:00Z", sizeBytes: 2048, live: true }],
    });
    render(<PublishDialog {...p} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Unpublish notes" }));
    await user.click(await screen.findByRole("button", { name: "Unpublish" }));
    expect(p.onUnpublish).toHaveBeenCalledWith("notes");
  });

  it("names the open wiki", () => {
    render(<PublishDialog {...props()} />);
    expect(screen.getByRole("dialog").textContent).toContain("This makes Garden Notes public.");
  });

  it("offers a home page, and forgets a choice that is left out", async () => {
    const p = props({ snapshot: { tiddlers, defaultHome: () => "Home" } });
    render(<PublishDialog {...p} />);
    const home = screen.getByLabelText("Home page") as HTMLSelectElement;
    expect([...home.options].map((o) => o.text)).toEqual(["A list of all tiddlers", "Getting Started", "Home"]);
    expect(home.value).toBe("Home");

    const user = userEvent.setup();
    await user.selectOptions(home, "Getting Started");
    await user.click(screen.getByRole("button", { name: "Publish" }));
    expect(p.onPublish).toHaveBeenLastCalledWith(expect.objectContaining({ home: "Getting Started" }));

    await user.type(screen.getByLabelText("Leave out tiddlers tagged"), ", drafts");
    expect(home.value).toBe("Home");
  });

  it("says when a first upload never went live, and offers to remove it", async () => {
    const p = props({
      published: [{ slug: "notes", mode: "static", publishedAt: null, sizeBytes: 0, live: false }],
    });
    render(<PublishDialog {...p} />);
    expect(screen.getByText(/Not live yet/)).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button", { name: "Republish" })).toBeNull();
    expect(screen.getByRole("button", { name: "Publish" })).toBeTruthy();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Remove notes" }));
    expect((await screen.findByRole("alertdialog")).textContent).toContain("Nothing is online there");
    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(p.onUnpublish).toHaveBeenCalledWith("notes");
  });

  it("waits for the wiki's tiddlers before it can publish", () => {
    render(<PublishDialog {...props({ snapshot: null })} />);
    expect(screen.getByText("Reading your tiddlers…")).toBeTruthy();
    expect((screen.getByLabelText("Leave out tiddlers tagged") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Publish" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("starts from the wiki's saved settings", async () => {
    const saved = { slug: "trips", mode: "interactive" as const, excludeTags: ["private", "drafts"], home: "Home" };
    const p = props({ saved });
    render(<PublishDialog {...p} />);
    expect((screen.getByLabelText("Leave out tiddlers tagged") as HTMLInputElement).value).toBe("private, drafts");
    await userEvent.setup().click(screen.getByRole("button", { name: "Publish" }));
    expect(p.onPublish).toHaveBeenCalledWith(saved);
  });

  it("keeps the tags that were typed when it opens again, so no note turns public unseen", async () => {
    const p = props();
    const { rerender } = render(<PublishDialog {...p} />);
    await userEvent.setup().type(screen.getByLabelText("Leave out tiddlers tagged"), ", drafts");
    rerender(<PublishDialog {...p} open={false} />);
    rerender(<PublishDialog {...p} />);
    expect((screen.getByLabelText("Leave out tiddlers tagged") as HTMLInputElement).value).toBe("private, drafts");
  });

  it("asks before it replaces a site that this device did not publish", async () => {
    const p = props({ conflict: { slug: "notes" } });
    render(<PublishDialog {...p} />);
    const ask = await screen.findByRole("alertdialog", { name: "Replace the site at notes?" });
    expect(ask.textContent).toContain("It was not published from Garden Notes on this device.");
    const user = userEvent.setup();
    await user.click(within(ask).getByRole("button", { name: "Replace site" }));
    expect(p.onReplace).toHaveBeenCalled();
    expect(p.onPublish).not.toHaveBeenCalled();
  });

  it("links each live address and copies it", async () => {
    const live = { mode: "static" as const, publishedAt: "2026-12-18T00:00:00Z", sizeBytes: 1, live: true };
    render(
      <PublishDialog
        {...props({
          result: { url: "https://pub.tiddly.app/alice/notes/", appOnly: [] },
          published: [
            { slug: "notes", ...live },
            { slug: "trips", ...live },
          ],
        })}
      />,
    );
    const trips = screen.getByRole("link", { name: "pub.tiddly.app/alice/trips/" });
    expect(trips.getAttribute("href")).toBe("https://pub.tiddly.app/alice/trips/");
    expect(trips.getAttribute("target")).toBe("_blank");

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Copy link: trips" }));
    expect(await navigator.clipboard.readText()).toBe("https://pub.tiddly.app/alice/trips/");
    expect(screen.getByRole("button", { name: "Copied: trips" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Copy link: notes" })).toHaveLength(2);
  });
});
