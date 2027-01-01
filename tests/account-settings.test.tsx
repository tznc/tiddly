import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { account, status, syncSignOut, openUrl } = vi.hoisted(() => ({
  account: {
    session: null as { user: { id: string; email: string } } | null,
    rpc: vi.fn(),
    signOut: vi.fn(async () => ({ error: null })),
    signInWithOAuth: vi.fn(async () => ({ data: { url: "https://accounts.example/consent" }, error: null })),
  },
  status: { signedIn: true, keysReady: true, linkedWikiId: "w-garden" as string | null, pending: 0 },
  syncSignOut: vi.fn(async () => {}),
  openUrl: vi.fn(async () => {}),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));
vi.mock("../src/lib/api", () => ({ syncSignOut }));
vi.mock("../src/sync/SyncProvider", () => ({ useSync: () => ({ state: { status } }) }));
vi.mock("../src/sync/auth", () => ({
  supabase: {
    rpc: account.rpc,
    auth: {
      signOut: account.signOut,
      signInWithOAuth: account.signInWithOAuth,
      onAuthStateChange: (listener: (event: string, session: unknown) => void) => {
        listener("INITIAL_SESSION", account.session);
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
    },
  },
}));

const { AccountSettings } = await import("../src/sync/AccountSettings");

const row = (id: string, name: string) => ({ wiki_id: id, slug: name.toLowerCase(), name, owner_username: "ada" });

describe("AccountSettings", () => {
  const posted = vi.spyOn(window, "postMessage").mockImplementation(() => {});
  const onLeave = vi.fn();
  const show = () => {
    render(<AccountSettings onLeave={onLeave} />);
    return userEvent.setup();
  };

  beforeEach(() => {
    vi.clearAllMocks();
    account.session = { user: { id: "u-ada", email: "ada@example.com" } };
    account.rpc.mockResolvedValue({ data: [row("w-notes", "Notes"), row("w-garden", "Garden")], error: null });
    status.keysReady = true;
  });
  afterEach(cleanup);

  it("signs in with Google, and lists no wikis before that", async () => {
    account.session = null;
    const user = show();
    await user.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(openUrl).toHaveBeenCalledWith("https://accounts.example/consent");
    expect(await screen.findByText(/Finish signing in in your browser/)).toBeTruthy();
    expect(account.rpc).not.toHaveBeenCalled();
  });

  it("says why sign-in did not start", async () => {
    account.session = null;
    account.signInWithOAuth.mockRejectedValueOnce(new Error("No connection"));
    const user = show();
    await user.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect((await screen.findByRole("alert")).textContent).toBe("No connection");
  });

  it("shows the account, and opens one of its wikis once the dialog is closed", async () => {
    const user = show();
    expect(screen.getByText("ada@example.com")).toBeTruthy();
    const items = await screen.findAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual(["GardenOpen now", "NotesOpen"]);
    await user.click(within(items[1]).getByRole("button", { name: "Open Notes" }));
    expect(onLeave).toHaveBeenCalled();
    expect(posted).toHaveBeenCalledWith({ type: "tiddly:open-wiki", id: "w-notes" }, "*");
  });

  it("asks to set up the keys that the wikis need", async () => {
    status.keysReady = false;
    const user = show();
    await user.click(await screen.findByRole("button", { name: "Set up sync" }));
    expect(posted).toHaveBeenCalledWith({ type: "tiddly:open-sync" }, "*");
  });

  it("does not show an account without wikis when the list cannot load", async () => {
    account.rpc.mockResolvedValue({ data: null, error: { message: "offline" } });
    show();
    expect((await screen.findByRole("alert")).textContent).toBe("Your cloud wikis could not be loaded.");
    expect(screen.queryByText(/No cloud wikis yet/)).toBeNull();
  });

  it("removes this device's key before it signs out", async () => {
    const user = show();
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(account.signOut).toHaveBeenCalled());
    expect(syncSignOut.mock.invocationCallOrder[0]).toBeLessThan(account.signOut.mock.invocationCallOrder[0]);
  });
});
