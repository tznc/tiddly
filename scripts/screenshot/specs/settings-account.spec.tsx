import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import App from "../../../src/App";
import { setCommandHandler } from "../../../tests/setup";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

const { auth } = vi.hoisted(() => {
  const listeners = new Set<(event: string, session: unknown) => void>();
  let session: unknown = null;
  return {
    auth: {
      onAuthStateChange: (listener: (event: string, session: unknown) => void) => {
        listeners.add(listener);
        listener("INITIAL_SESSION", session);
        return { data: { subscription: { unsubscribe: () => listeners.delete(listener) } } };
      },
      signIn: () => {
        session = { user: { id: "u-ada", email: "ada@example.com" } };
        for (const listener of listeners) listener("SIGNED_IN", session);
      },
    },
  };
});
vi.mock("../../../src/sync/auth", () => ({
  supabase: {
    auth,
    rpc: async () => ({
      data: [
        { wiki_id: "w1", slug: "garden", name: "Garden", owner_username: "ada" },
        { wiki_id: "w2", slug: "recipes", name: "Recipes", owner_username: "ada" },
      ],
      error: null,
    }),
  },
  supabaseConfig: {},
  connectAuth: () => () => {},
}));
vi.mock("../../../src/sync/realtime", () => ({ watchWiki: () => ({ stop: async () => {}, retrack: () => {} }) }));

it("captures the Settings Account tab signed out and signed in", async () => {
  setCommandHandler("sync_status", () => ({ signedIn: true, keysReady: true, linkedWikiId: "w1", pending: 0 }));
  setCommandHandler("sync_now", () => ({ pushed: 0, pulled: 0 }));
  const opened: unknown[] = [];
  setCommandHandler("open_synced_wiki", (args) => {
    opened.push(args?.remoteWikiId);
    return Promise.reject("This wiki is not on this device yet. Open a folder, then join it from the Sync panel.");
  });
  render(<App />);
  const wiki = new TestWiki();
  await wiki.open();
  const user = userEvent.setup();
  await act(async () => window.postMessage({ type: "tiddly:open-settings" }, "*"));
  const dialog = within(await screen.findByRole("dialog", { name: "Settings" }));
  await user.click(dialog.getByRole("tab", { name: "Account" }));
  await dialog.findByRole("button", { name: "Continue with Google" });
  await captureDocument(document, {
    name: "settings-account-01-signed-out",
    expectations: [
      "Account, with a person icon, is the first tab in the left rail and is selected.",
      "The pane says to sign in to open the wikis in your account, above a Continue with Google button with a one-colour Google G.",
    ],
  });

  await act(async () => auth.signIn());
  await user.click(
    await dialog.findByRole("button", { name: "Open Recipes" }).then(async (open) => {
      await captureDocument(document, {
        name: "settings-account-02-signed-in",
        expectations: [
          "ada@example.com is shown under Signed in as, with a Sign out button on the right.",
          "Cloud wikis lists Garden with an Opened badge in the secondary color and Recipes with an Open button.",
        ],
      });
      return open;
    }),
  );
  await screen.findByText(/This wiki is not on this device yet/);
  expect(opened).toEqual(["w2"]);
  expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull();
  wiki.disposeWikiShellIframe();
}, 90000);
