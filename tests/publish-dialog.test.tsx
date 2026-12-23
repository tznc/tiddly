import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PublishDialog, type PublishDialogProps } from "../src/publish/PublishDialog";

const props = (over: Partial<PublishDialogProps> = {}): PublishDialogProps => ({
  open: true,
  onOpenChange: vi.fn(),
  signedIn: true,
  username: "alice",
  defaultSlug: "notes",
  published: [],
  tiddlers: [
    { title: "Home" },
    { title: "Getting Started", tags: "drafts" },
    { title: "$:/StoryList" },
    { title: "Secret Plan", tags: "private" },
  ],
  progress: null,
  result: null,
  error: null,
  onSignIn: vi.fn(),
  onClaim: vi.fn(async () => {}),
  onPublish: vi.fn(async () => {}),
  onUnpublish: vi.fn(async () => {}),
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
    });
  });

  it("waits for the preview before it can publish", () => {
    render(<PublishDialog {...props({ tiddlers: null })} />);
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
    expect(p.onPublish).toHaveBeenCalledWith({ slug: "my-notes", mode: "interactive", excludeTags: ["private"] });
  });

  it("refuses an invalid address", async () => {
    const p = props();
    render(<PublishDialog {...p} />);
    const user = userEvent.setup();
    await user.clear(screen.getByLabelText("Address"));
    await user.type(screen.getByLabelText("Address"), "Bad Slug!");
    expect((screen.getByRole("button", { name: "Publish" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows progress, then the public URL", () => {
    const { rerender } = render(<PublishDialog {...props({ progress: { step: "uploading", done: 3, total: 7 } })} />);
    expect(screen.getByText("Uploading 3 of 7 files…")).toBeTruthy();
    rerender(<PublishDialog {...props({ result: "https://pub.tiddly.app/alice/notes/" })} />);
    expect(screen.getByRole("link", { name: "https://pub.tiddly.app/alice/notes/" })).toBeTruthy();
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
});
