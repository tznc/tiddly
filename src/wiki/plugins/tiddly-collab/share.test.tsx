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
    collab_add_accepted: vi.fn(async () => ({ added: 0, changed: [], failed: [] })),
    collab_remove_member: vi.fn(async () => {}),
    sync_safety_number: vi.fn(async () => "12345 67890 12345 67890 12345 67890 12345 67890 12345 67890 12345 67890"),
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

  it("shares the key with invitees who accepted as soon as the owner opens it", async () => {
    const b = bridge({
      collab_wiki_invites: vi.fn(async () => [{ id: "i-1", email: "sam@example.com", role: "viewer", accepted: true }]),
      collab_add_accepted: vi.fn(async () => ({ added: 1, changed: [], failed: [] })),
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
    expect(b.sync_confirm_identity).toHaveBeenCalledWith(
      "u-gina",
      "12345 67890 12345 67890 12345 67890 12345 67890 12345 67890 12345 67890",
    );
    await waitFor(() => expect(screen.queryByRole("button", { name: "Mark as verified" })).toBeNull());
  });

  it("shows the new number instead of verifying one that changed", async () => {
    const b = bridge({
      sync_safety_number: vi.fn(async () => "11111 22222 33333"),
      sync_confirm_identity: vi.fn(async (_userId: string, shown: string) =>
        shown === "44444 55555 66666" ? null : "44444 55555 66666",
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
        return "11111 22222 33333";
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

  it("shows which invitee was held back by a changed safety number, and shares after it is verified", async () => {
    let verified = false;
    const b = bridge({
      collab_wiki_invites: vi.fn(async () => [
        {
          id: "i-1",
          email: "sam@example.com",
          role: "viewer",
          accepted: true,
          acceptedBy: "u-sam",
        },
      ]),
      collab_add_accepted: vi.fn(async () => ({
        added: 0,
        changed: verified ? [] : ["u-sam"],
        failed: [],
      })),
      sync_confirm_identity: vi.fn(async () => {
        verified = true;
        return null;
      }),
    });
    const user = await open();
    const invite = within((await screen.findByText(/Not shared: check the safety number/)).closest("li")!);
    await user.click(invite.getByRole("button", { name: "Safety number" }));
    expect(await screen.findByText(/Compare this number with sam@example.com/)).toBeTruthy();
    await screen.findByText(/12345 67890 12345/);
    await user.click(screen.getByRole("button", { name: "Mark as verified" }));
    expect(b.sync_confirm_identity).toHaveBeenCalledWith(
      "u-sam",
      "12345 67890 12345 67890 12345 67890 12345 67890 12345 67890 12345 67890",
    );
    await waitFor(() => expect(b.collab_add_accepted).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/Not shared/)).toBeNull();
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

  it("says it is inviting, then that no email was sent", async () => {
    let finish = () => {};
    bridge({
      collab_invite: vi.fn(() => new Promise<void>((done) => (finish = done))),
    });
    const user = await open();
    await user.type(screen.getByLabelText("Email"), "new@example.com");
    await user.click(screen.getByRole("button", { name: "Invite" }));
    expect(screen.getByRole("button", { name: "Inviting…" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("status").textContent).toBe("");
    finish();
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(
        "Invited new@example.com. Tiddly sends no email: ask them to open File > Sync…, sign in with this address and accept.",
      ),
    );
    expect(screen.getByLabelText("Email")).toHaveProperty("value", "");
  });

  it("shows a refused invite under the form and keeps the address", async () => {
    bridge({
      collab_invite: vi.fn(async () => {
        throw "network: Could not reach the sync server.";
      }),
    });
    const user = await open();
    const email = screen.getByLabelText("Email");
    await user.type(email, "new@example.com");
    await user.click(screen.getByRole("button", { name: "Invite" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Could not reach the sync server.");
    expect(email.closest("form")!.compareDocumentPosition(alert)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(email).toHaveProperty("value", "new@example.com");
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("cannot be told to keep a member whose removal is running", async () => {
    bridge({ collab_remove_member: vi.fn(() => new Promise<void>(() => {})) });
    const user = await open();
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await user.click(screen.getByRole("button", { name: "Remove Gina Google" }));
    expect(screen.getByRole("button", { name: "Removing…" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Keep" })).toHaveProperty("disabled", true);
  });

  it("scrolls to the safety number panel and focuses it", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    bridge();
    const user = await open();
    await user.click(screen.getByRole("button", { name: "Safety number" }));
    await screen.findByText(/12345 67890 12345/);
    const panel = screen.getByRole("group", { name: "Safety number" });
    expect(document.activeElement).toBe(panel);
    expect(scroll.mock.contexts).toContain(panel);
  });

  it("says an accepted invitee was not added, and tries again", async () => {
    let finish = () => {};
    const add = vi
      .fn()
      .mockRejectedValueOnce("network: Could not reach the sync server.")
      .mockImplementation(() => new Promise((done) => (finish = () => done({ added: 0, changed: [], failed: [] }))));
    bridge({
      collab_wiki_invites: vi.fn(async () => [{ id: "i-1", email: "sam@example.com", role: "viewer", accepted: true }]),
      collab_add_accepted: add,
    });
    const user = await open();
    const row = within((await screen.findByText(/Accepted\. Not added yet\./)).closest("li")!);
    await user.click(row.getByRole("button", { name: "Try again" }));
    await row.findByText(/sharing the key…/);
    expect(row.queryByRole("button", { name: "Try again" })).toBeNull();
    finish();
    await row.findByText(/Not added yet/);
    expect(add).toHaveBeenCalledTimes(2);
  });

  const accepted = (id: string, email: string, userId: string) => ({
    id,
    email,
    role: "viewer",
    accepted: true,
    acceptedBy: userId,
  });

  it("says on a person's row why they were not added", async () => {
    bridge({
      collab_wiki_invites: vi.fn(async () => [accepted("i-1", "sam@example.com", "u-sam")]),
      collab_add_accepted: vi.fn(async () => ({
        added: 0,
        changed: [],
        failed: [{ userId: "u-sam", reason: "one of their devices could not be verified." }],
      })),
    });
    await open();
    const sam = screen.getByText("sam@example.com").closest("li")!;
    expect(await within(sam).findByText("Not shared: one of their devices could not be verified.")).toBeTruthy();
    expect(within(sam).getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("marks an invite for someone who is already a member", async () => {
    bridge({ collab_wiki_invites: vi.fn(async () => [accepted("i-1", "gina@example.com", "u-gina")]) });
    await open();
    const invite = screen.getAllByText("gina@example.com")[1].closest("li")!;
    expect(within(invite).getByText(/Already a member/)).toBeTruthy();
    expect(within(invite).queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("cancels the member's leftover invite before removing them", async () => {
    const b = bridge({
      collab_wiki_invites: vi.fn(async () => [
        { id: "i-1", email: "gina@example.com", role: "viewer", accepted: false },
        { id: "i-2", email: "sam@example.com", role: "viewer", accepted: false },
      ]),
    });
    const user = await open();
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await user.click(screen.getByRole("button", { name: "Remove Gina Google" }));
    await waitFor(() => expect(b.collab_remove_member).toHaveBeenCalledWith("u-gina"));
    expect(b.collab_cancel_invite.mock.calls).toEqual([["i-1"]]);
  });
});
