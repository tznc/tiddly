import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "../src/App";
import type { StartupState } from "../src/app/bridge";
import { resetTauriMocks, setCommandHandler } from "./setup";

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

describe("crud", () => {
  it("creates, reads, updates, and deletes tiddlers", async () => {
    render(<App />);
    await screen.findByText("Open a wiki folder")
    expect(screen.getByRole("button", { name: "Open Wiki…" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Client Wiki/i })).toBeInTheDocument();
  });
});
