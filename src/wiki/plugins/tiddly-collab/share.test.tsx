import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ShareButton } from "./share";

type BridgeHost = Omit<Window, "__TW_TAURI_BRIDGE__"> & {
  __TW_TAURI_BRIDGE__?: Record<string, unknown>;
};

const owner = {
  userId: "u-owner",
  role: "owner",
  displayName: "Olive Owner",
  email: "olive@example.com",
  isMe: true,
};
const editor = {
  userId: "u-gina",
  role: "editor",
  displayName: "Gina Google",
  email: "gina@example.com",
  isMe: false,
};

const number = "12345 67890 12345 67890 12345 67890 12345 67890 12345 67890 12345 67890";

const bridge = (overrides: Record<string, unknown> = {}) => {
  const b = {
    collab_members: vi.fn(async () => [owner, editor]),
    collab_wiki_invites: vi.fn(async () => [{ id: "i-1", email: "sam@example.com", role: "viewer", accepted: false }]),
    collab_invite: vi.fn(async () => "i-2"),
    collab_cancel_invite: vi.fn(async () => {}),
    collab_add_accepted: vi.fn(async () => null),
    collab_remove_member: vi.fn(async () => {}),
    sync_safety_number: vi.fn(async () => [number, false]),
    sync_confirm_identity: vi.fn(async () => null),
    ...overrides,
  };
  (window as BridgeHost).__TW_TAURI_BRIDGE__ = b;
  return b;
};

const open = async () => {
  const user = userEvent.setup();
  render(<ShareButton />);
  await user.click(screen.getByRole("button", { name: "Share" }));
  await screen.findByText("Gina Google");
  return user;
};

describe("tiddly-collab share dialog", () => {
  afterEach(() => {
    cleanup();
    (window as BridgeHost).__TW_TAURI_BRIDGE__ = undefined;
  });

  it("lists members by name with their role and marks you", async () => {
    bridge();
    await open();
    const gina = screen.getByText("Gina Google").closest("li")!;
    expect(within(gina).getByText("gina@example.com")).toBeTruthy();
    expect(within(gina).getByText("Editor")).toBeTruthy();
    const me = screen.getByText("Olive Owner").closest("li")!;
    expect(within(me).getByText("Owner")).toBeTruthy();
    expect(within(me).getByText("You")).toBeTruthy();
  });

  it("says who may edit and who may only read", async () => {
    bridge();
    await open();
    expect(screen.getByText(/Editors can change it and viewers can only read it/)).toBeTruthy();
  });

  it("lets the owner invite by email with a role and cancel an open invite", async () => {
    const b = bridge();
    const user = await open();
    await user.type(screen.getByLabelText("Email"), "new@example.com");
    await user.selectOptions(screen.getByLabelText("Role"), "viewer");
    await user.click(screen.getByRole("button", { name: "Invite" }));
    expect(b.collab_invite).toHaveBeenCalledWith("new@example.com", "viewer");
    const pending = screen.getByText("sam@example.com").closest("li")!;
    expect(within(pending).getByText(/Waiting for them to accept/)).toBeTruthy();
    await user.click(within(pending).getByRole("button", { name: "Cancel invite" }));
    expect(b.collab_cancel_invite).toHaveBeenCalledWith("i-1");
  });

  it("says nothing when you say no to an invite in the app's own dialog", async () => {
    const b = bridge({ collab_invite: vi.fn(() => Promise.reject("declined: you did not confirm")) });
    const user = await open();
    await user.type(screen.getByLabelText("Email"), "new@example.com");
    await user.click(screen.getByRole("button", { name: "Invite" }));
    expect(b.collab_invite).toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  const accepted = vi.fn(async () => [
    { id: "i-1", email: "sam@example.com", role: "viewer", accepted: true, acceptedBy: "u-sam" },
  ]);
  const waitingInvite = async () => within((await screen.findByText("sam@example.com")).closest("li")!);

  it("adds one person only when the owner confirms their safety number, never on opening", async () => {
    const b = bridge({ collab_wiki_invites: accepted });
    const user = await open();
    const invite = await waitingInvite();
    expect(invite.getByText(/Accepted, waiting for you to add them/)).toBeTruthy();
    expect(b.collab_add_accepted).not.toHaveBeenCalled();
    await user.click(invite.getByRole("button", { name: "Compare and add" }));
    expect(await screen.findByText(/Compare this number with sam@example.com/)).toBeTruthy();
    await screen.findByText(number);
    expect(b.collab_add_accepted).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Numbers match, add" }));
    expect(b.collab_add_accepted).toHaveBeenCalledWith("u-sam", "viewer", number);
    expect(b.sync_confirm_identity).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Numbers match, add" })).toBeNull());
  });

  it("shows the new number instead of adding with one that changed", async () => {
    const sync_safety_number = vi.fn(async () => [number, false]);
    const collab_add_accepted = vi.fn(async () => ["44444", true]);
    bridge({ collab_wiki_invites: accepted, sync_safety_number, collab_add_accepted });
    const user = await open();
    await user.click((await waitingInvite()).getByRole("button", { name: "Compare and add" }));
    await screen.findByText(number);
    await user.click(screen.getByRole("button", { name: "Numbers match, add" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/changed since you opened it, so nobody was added/);
    expect(screen.getByText("44444")).toBeTruthy();
    expect(screen.getByText(/differs from the one you trusted before/)).toBeTruthy();
    expect(sync_safety_number).toHaveBeenCalledTimes(1);
  });

  it("reads the invites again when the add fails", async () => {
    const collab_wiki_invites = vi.fn(accepted);
    const collab_add_accepted = vi.fn(async () => {
      collab_wiki_invites.mockResolvedValue([]);
      throw "network: Could not reach the sync server.";
    });
    bridge({ collab_wiki_invites, collab_add_accepted });
    const user = await open();
    await user.click((await waitingInvite()).getByRole("button", { name: "Compare and add" }));
    await screen.findByText(number);
    await user.click(screen.getByRole("button", { name: "Numbers match, add" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Could not reach the sync server.");
    expect(screen.queryByText("sam@example.com")).toBeNull();
    expect(screen.queryByRole("button", { name: "Numbers match, add" })).toBeNull();
  });

  it("keeps the number on screen when you say no to an add in the app's own dialog", async () => {
    const collab_add_accepted = vi.fn(() => Promise.reject("declined: you did not confirm"));
    bridge({ collab_wiki_invites: accepted, collab_add_accepted });
    const user = await open();
    await user.click((await waitingInvite()).getByRole("button", { name: "Compare and add" }));
    await screen.findByText(number);
    await user.click(screen.getByRole("button", { name: "Numbers match, add" }));
    expect(collab_add_accepted).toHaveBeenCalled();
    expect(screen.getByText(number)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("removes a member only after the owner confirms", async () => {
    const b = bridge();
    const user = await open();
    const gina = screen.getByText("Gina Google").closest("li")!;
    await user.click(within(gina).getByRole("button", { name: "Remove" }));
    expect(b.collab_remove_member).not.toHaveBeenCalled();
    expect(screen.getByText(/loses access/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Remove Gina Google" }));
    expect(b.collab_remove_member).toHaveBeenCalledWith("u-gina");
  });

  it("shows a member's safety number and marks it verified", async () => {
    const b = bridge();
    const user = await open();
    const gina = screen.getByText("Gina Google").closest("li")!;
    await user.click(within(gina).getByRole("button", { name: "Safety number" }));
    expect(await screen.findByText(/12345 67890 12345/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Mark as verified" }));
    expect(b.sync_confirm_identity).toHaveBeenCalledWith(
      "u-gina",
      "12345 67890 12345 67890 12345 67890 12345 67890 12345 67890 12345 67890",
    );
    await waitFor(() => expect(screen.queryByRole("button", { name: "Mark as verified" })).toBeNull());
  });

  it("shows the new number instead of verifying one that changed", async () => {
    const b = bridge({
      sync_safety_number: vi.fn(async () => ["11111 22222 33333", false]),
      sync_confirm_identity: vi.fn(async (_userId: string, shown: string) =>
        shown === "44444 55555 66666" ? null : ["44444 55555 66666", false],
      ),
    });
    const user = await open();
    const gina = screen.getByText("Gina Google").closest("li")!;
    await user.click(within(gina).getByRole("button", { name: "Safety number" }));
    await screen.findByText("11111 22222 33333");
    await user.click(screen.getByRole("button", { name: "Mark as verified" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/changed since you opened it/);
    expect(screen.getByText("44444 55555 66666")).toBeTruthy();
    expect(screen.queryByText("11111 22222 33333")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Mark as verified" }));
    expect(b.sync_confirm_identity).toHaveBeenLastCalledWith("u-gina", "44444 55555 66666");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Mark as verified" })).toBeNull());
  });

  it("gives other members no invite form or remove buttons", async () => {
    bridge({
      collab_members: vi.fn(async () => [
        { ...owner, isMe: false },
        { ...editor, isMe: true },
      ]),
      collab_wiki_invites: vi.fn(async () => []),
    });
    await open();
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
  });

  it("never shows one person's safety number under another's name", async () => {
    const b = bridge({
      collab_members: vi.fn(async () => [owner, editor, { ...editor, userId: "u-bob", displayName: "Bob Stone" }]),
      sync_safety_number: vi.fn(async (userId: string) => {
        if (userId === "u-bob") throw "network: Could not reach the sync server.";
        return ["11111 22222 33333", false];
      }),
    });
    const user = await open();
    const row = (name: string) => within(screen.getByText(name).closest("li")!);
    await user.click(row("Gina Google").getByRole("button", { name: "Safety number" }));
    await screen.findByText("11111 22222 33333");
    await user.click(row("Bob Stone").getByRole("button", { name: "Safety number" }));
    await screen.findByRole("alert");
    expect(screen.queryByText("11111 22222 33333")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Mark as verified" }));
    expect(b.sync_confirm_identity).not.toHaveBeenCalled();
  });

  it("offers to set up sync for a wiki that is only on this device", async () => {
    bridge({
      collab_members: vi.fn(async () => {
        throw "not_linked: Sync is not enabled for this wiki.";
      }),
    });
    const post = vi.spyOn(window.parent, "postMessage").mockImplementation(() => {});
    const user = userEvent.setup();
    render(<ShareButton />);
    await user.click(screen.getByRole("button", { name: "Share" }));
    const setUp = await screen.findByRole("button", { name: "Set up sync" });
    expect(screen.queryByText("Loading members…")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(setUp);
    expect(post).toHaveBeenCalledWith({ type: "tiddly:open-sync" }, "*");
    expect(screen.queryByRole("dialog")).toBeNull();
    post.mockRestore();
  });

  it("stops loading when members cannot be read, and tries again on request", async () => {
    const collab_members = vi.fn(async () => [owner, editor]);
    collab_members.mockRejectedValueOnce("network: Could not reach the sync server.");
    bridge({ collab_members });
    const user = userEvent.setup();
    render(<ShareButton />);
    await user.click(screen.getByRole("button", { name: "Share" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Could not reach the sync server.");
    expect(screen.queryByText("Loading members…")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Gina Google")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
