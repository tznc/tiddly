import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ supabase: null as object | null }));
vi.mock("../src/sync/auth", () => auth);

const nothing = () => {};
const openTab = async (tab?: string) => {
  vi.resetModules();
  const { default: SettingsDialog } = await import("../src/SettingsDialog");
  render(
    <SettingsDialog
      open
      tab={tab}
      onOpenChange={nothing}
      onPluginsChanged={nothing}
      onStorageChanged={nothing}
      onConvertExisting={async () => ({ converted: 0, kept: 0 })}
      onOpenAdvanced={nothing}
      onWikiChanged={nothing}
    />,
  );
  const dialog = await screen.findByRole("dialog", { name: "Settings" });
  return within(dialog).getByRole("tab", { selected: true }).textContent;
};
const client = { auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe: nothing } } }) } };

afterEach(cleanup);

it("opens on Account, the first tab", async () => {
  auth.supabase = client;
  expect(await openTab()).toBe("Account");
});

it("opens on the tab that was asked for", async () => {
  auth.supabase = client;
  expect(await openTab("plugins")).toBe("Plugins");
});

it("opens on Plugins in a build without accounts", async () => {
  auth.supabase = null;
  expect(await openTab()).toBe("Plugins");
});
