import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import App from "../src/App";
import * as api from "../src/lib/api";

describe("startup error", () => {
  it("says at onboarding why the wiki did not open", async () => {
    const state = vi.spyOn(api, "getSharedAppState").mockResolvedValue({
      themeEnabled: true,
      dataRoot: "/data",
      platform: "desktop",
      onboarding: true,
      currentWiki: null,
      recentWikis: [],
      mobileWikis: [],
      startupError: "Could not open the wiki at /notes: File exists",
    });
    render(<App />);
    expect((await screen.findByRole("alert")).textContent).toContain("/notes: File exists");
    state.mockRestore();
  });

  it("says why the app did not start, and starts on a second try", async () => {
    const state = vi.spyOn(api, "getSharedAppState").mockRejectedValueOnce("state not managed").mockResolvedValueOnce({
      themeEnabled: true,
      dataRoot: "/data",
      platform: "desktop",
      onboarding: true,
      currentWiki: null,
      recentWikis: [],
      mobileWikis: [],
      startupError: null,
    });
    render(<App />);
    await screen.findByText("state not managed");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("button", { name: "Open Wiki…" });
    expect(screen.queryByText("state not managed")).toBeNull();
    state.mockRestore();
  });
});
