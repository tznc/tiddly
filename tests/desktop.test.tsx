import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "../src/App";
import type { StartupState } from "../src/app/bridge";
import { emitEvent, emitEventToWebview, resetTauriMocks, setCommandHandler } from "./setup";

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  resetTauriMocks();
  vi.restoreAllMocks();
});

function desktopState(overrides: Partial<StartupState> = {}): StartupState {
  return {
    platform: "desktop",
    onboarding: true,
    currentWiki: null,
    recentWikis: [],
    mobileWikis: [],
    ...overrides,
  };
}

describe("desktop onboarding", () => {
  it("renders the onboarding page with recent wikis", async () => {
    setCommandHandler("get_startup_state", () =>
      desktopState({
        recentWikis: [
          {
            id: "desk-1",
            displayName: "Client Wiki",
            rootPath: "/Users/test/wiki",
            platform: "desktop",
          },
        ],
      }),
    );

    render(<App />);

    expect(await screen.findByText("Open a wiki folder")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open Wiki…" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Client Wiki/i })).toBeInTheDocument();
  });

  it("opens a recent wiki and mounts the iframe host", async () => {
    const activeState = desktopState({
      onboarding: false,
      currentWiki: {
        id: "desk-1",
        displayName: "Client Wiki",
        rootPath: "/Users/test/wiki",
        platform: "desktop",
      },
      recentWikis: [
        {
          id: "desk-1",
          displayName: "Client Wiki",
          rootPath: "/Users/test/wiki",
          platform: "desktop",
        },
      ],
    });

    setCommandHandler("get_startup_state", () =>
      desktopState({
        recentWikis: activeState.recentWikis,
      }),
    );
    setCommandHandler("open_recent_wiki", () => activeState);

    render(<App />);

    await userEvent.click(await screen.findByRole("button", { name: /Client Wiki/i }));

    expect(await screen.findByText("Client Wiki")).toBeInTheDocument();
    const frame = screen.getByTitle("TiddlyWiki");
    fireEvent.load(frame);
    await waitFor(() => {
      expect(screen.queryByText("Loading active wiki")).not.toBeInTheDocument();
    });
  });

  it("reacts to menu-driven state changes", async () => {
    setCommandHandler("get_startup_state", () =>
      desktopState({
        onboarding: false,
        currentWiki: {
          id: "desk-1",
          displayName: "Client Wiki",
          rootPath: "/Users/test/wiki",
          platform: "desktop",
        },
      }),
    );

    render(<App />);
    expect(await screen.findByText("Client Wiki")).toBeInTheDocument();

    emitEvent("app-state-changed", {
      platform: "desktop",
      onboarding: false,
      currentWiki: {
        id: "desk-2",
        displayName: "Research Wiki",
        rootPath: "/Users/test/research",
        platform: "desktop",
      },
      recentWikis: [],
      mobileWikis: [],
    } satisfies StartupState);

    expect(await screen.findByText("Research Wiki")).toBeInTheDocument();
  });

  it("ignores app-state-changed targeted at another webview (new window / emit_to)", async () => {
    setCommandHandler("get_startup_state", () =>
      desktopState({
        onboarding: false,
        currentWiki: {
          id: "desk-1",
          displayName: "Client Wiki",
          rootPath: "/Users/test/wiki",
          platform: "desktop",
        },
      }),
    );

    render(<App />);
    expect(await screen.findByText("Client Wiki")).toBeInTheDocument();

    emitEventToWebview("n1730000000000000000", "app-state-changed", {
      platform: "desktop",
      onboarding: true,
      currentWiki: null,
      recentWikis: [],
      mobileWikis: [],
    } satisfies StartupState);

    expect(screen.getByTitle("TiddlyWiki")).toBeInTheDocument();
    expect(screen.queryByText("Open a wiki folder")).not.toBeInTheDocument();
  });
});
