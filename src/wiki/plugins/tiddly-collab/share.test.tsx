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

const bridge = (overrides: Record<string, unknown> = {}) => {
  const b = {
    collab_members: vi.fn(async () => [owner, editor]),
    collab_wiki_invites: vi.fn(async () => [{ id: "i-1", email: "sam@example.com", role: "viewer", accepted: false }]),
    collab_invite: vi.fn(async () => "i-2"),
    collab_cancel_invite: vi.fn(async () => {}),
    collab_add_accepted: vi.fn(async () => 0),
    collab_remove_member: vi.fn(async () => {}),
    sync_safety_number: vi.fn(async () => "12345 67890 12345 67890 12345 67890 12345 67890 12345 67890 12345 67890"),
    sync_confirm_identity: vi.fn(async () => {}),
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

  it("shares the key with invitees who accepted as soon as the owner opens it", async () => {
    const b = bridge({
      collab_wiki_invites: vi.fn(async () => [{ id: "i-1", email: "sam@example.com", role: "viewer", accepted: true }]),
      collab_add_accepted: vi.fn(async () => 1),
    });
    await open();
    await waitFor(() => expect(b.collab_add_accepted).toHaveBeenCalled());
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
    expect(b.sync_confirm_identity).toHaveBeenCalledWith("u-gina");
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

  it("warns when a member's safety number changed", async () => {
    bridge({
      collab_wiki_invites: vi.fn(async () => [{ id: "i-1", email: "sam@example.com", role: "viewer", accepted: true }]),
      collab_add_accepted: vi.fn(async () => {
        throw "identity_changed: The safety number with u-gina changed. Compare it before sharing or removing devices.";
      }),
    });
    await open();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/safety number .* changed/i);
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
