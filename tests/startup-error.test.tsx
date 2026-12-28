import { render, screen } from "@testing-library/react";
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
});
