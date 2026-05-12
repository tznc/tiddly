import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "../src/App";
import type { SharedAppState } from "../src/lib/api";
import { resetTauriMocks, setCommandHandler } from "./setup";

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  resetTauriMocks();
  vi.restoreAllMocks();
});

function mobileState(overrides: Partial<SharedAppState> = {}): SharedAppState {
  const base: SharedAppState = {
    themeEnabled: true,
    dataRoot: "/mock/app-support",
    platform: "mobile",
    onboarding: false,
    currentWiki: {
      id: "mobile-1",
      displayName: "Field Notes",
      rootPath: "/app/wikis/field-notes",
      platform: "mobile",
    },
    recentWikis: [],
    mobileWikis: [
      {
        id: "mobile-1",
        displayName: "Field Notes",
        rootPath: "/app/wikis/field-notes",
        platform: "mobile",
      },
    ],
  };
  return { ...base, ...overrides };
}

describe("mobile drawer", () => {
  it("creates and switches mobile wikis from the drawer", async () => {
    const initialState = mobileState({
      mobileWikis: [
        {
          id: "mobile-1",
          displayName: "Field Notes",
          rootPath: "/app/wikis/field-notes",
          platform: "mobile",
        },
        {
          id: "mobile-2",
          displayName: "Recipes",
          rootPath: "/app/wikis/recipes",
          platform: "mobile",
        },
      ],
    });

    const switchedState = mobileState({
      currentWiki: {
        id: "mobile-2",
        displayName: "Recipes",
        rootPath: "/app/wikis/recipes",
        platform: "mobile",
      },
      mobileWikis: initialState.mobileWikis,
    });

    const createdState = mobileState({
      currentWiki: {
        id: "mobile-3",
        displayName: "Travel Notes",
        rootPath: "/app/wikis/travel-notes",
        platform: "mobile",
      },
      mobileWikis: [
        ...initialState.mobileWikis,
        {
          id: "mobile-3",
          displayName: "Travel Notes",
          rootPath: "/app/wikis/travel-notes",
          platform: "mobile",
        },
      ],
    });

    setCommandHandler("get_shared_app_state", () => initialState);
    setCommandHandler("switch_wiki", () => switchedState);
    setCommandHandler("create_mobile_wiki", () => createdState);
    vi.spyOn(window, "prompt").mockReturnValue("Travel Notes");

    render(<App />);

    expect(await screen.findByRole("heading", { name: "Field Notes" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Toggle wiki drawer" }));
    await userEvent.click(screen.getByRole("button", { name: /Recipes/i }));
    expect(await screen.findByRole("heading", { name: "Recipes" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "New Wiki" }));
    expect(await screen.findByRole("heading", { name: "Travel Notes" })).toBeInTheDocument();
  });
});
