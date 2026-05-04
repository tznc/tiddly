import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetTauriMocks, setCommandHandler } from "./setup";
import type { StartupState } from "../src/app/bridge";

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  resetTauriMocks();
  vi.restoreAllMocks();
});

function desktopWikiState(): StartupState {
  return {
    platform: "desktop",
    onboarding: false,
    currentWiki: {
      id: "desk-1",
      displayName: "Test Wiki",
      rootPath: "/mock/wiki",
      platform: "desktop",
    },
    recentWikis: [],
    mobileWikis: [],
  };
}

describe("bridge install timing", () => {
  it("sets window.__TW_TAURI_BRIDGE__ at module scope before any component mounts", async () => {
    // The import of Wiki.tsx runs installTauriBridge() at module scope.
    // Importing it here is sufficient — window.__TW_TAURI_BRIDGE__ must already be set.
    await import("../src/Wiki");
    expect(window.__TW_TAURI_BRIDGE__).toBeDefined();
  });

  it("injects the bridge into the iframe contentWindow via the ref callback, before onLoad fires", async () => {
    const { default: App } = await import("../src/App");
    const { createElement } = await import("react");

    setCommandHandler("get_startup_state", () => desktopWikiState());

    render(createElement(App));
    await screen.findByText("Test Wiki");

    const frame = screen.getByTitle("TiddlyWiki") as HTMLIFrameElement;
    // The ref callback runs synchronously when the element is committed, before load.
    // We can verify the bridge is present without triggering onLoad.
    expect(frame.contentWindow?.__TW_TAURI_BRIDGE__).toBeDefined();
  });

  it("reinstalls the parent bridge after cleanup on wiki switch", async () => {
    const { default: App } = await import("../src/App");
    const { createElement } = await import("react");

    const state1: StartupState = {
      platform: "desktop",
      onboarding: false,
      currentWiki: { id: "desk-1", displayName: "Wiki A", rootPath: "/mock/a", platform: "desktop" },
      recentWikis: [],
      mobileWikis: [],
    };
    const state2: StartupState = {
      platform: "desktop",
      onboarding: false,
      currentWiki: { id: "desk-2", displayName: "Wiki B", rootPath: "/mock/b", platform: "desktop" },
      recentWikis: [],
      mobileWikis: [],
    };

    setCommandHandler("get_startup_state", () => state1);
    const { unmount } = render(createElement(App));
    await screen.findByText("Wiki A");
    expect(window.__TW_TAURI_BRIDGE__).toBeDefined();

    unmount();
    // After unmount, cleanup runs removeTauriBridge.
    // A fresh render (simulating wiki switch) must reinstall.

    setCommandHandler("get_startup_state", () => state2);
    render(createElement(App));
    await screen.findByText("Wiki B");
    expect(window.__TW_TAURI_BRIDGE__).toBeDefined();
  });

  it("bridge on contentWindow is still present after onLoad fires", async () => {
    const { default: App } = await import("../src/App");
    const { createElement } = await import("react");

    setCommandHandler("get_startup_state", () => desktopWikiState());
    render(createElement(App));
    await screen.findByText("Test Wiki");

    const frame = screen.getByTitle("TiddlyWiki") as HTMLIFrameElement;
    fireEvent.load(frame);

    expect(frame.contentWindow?.__TW_TAURI_BRIDGE__).toBeDefined();
  });
});
