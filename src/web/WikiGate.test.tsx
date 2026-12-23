import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { WikiGate } from "./WikiGate";

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const open = (found: Promise<boolean>) =>
  render(
    <WikiGate found={found}>
      <p>The wiki</p>
    </WikiGate>,
  );

describe("WikiGate", () => {
  it("opens a wiki this browser has", async () => {
    open(Promise.resolve(true));
    expect(await screen.findByText("The wiki")).toBeTruthy();
  });

  it("says a wiki is not in this browser, and never opens a blank one", async () => {
    vi.stubEnv("BASE_URL", "/somewhere/");
    open(Promise.resolve(false));
    expect(await screen.findByRole("heading", { name: "This wiki is not in this browser" })).toBeTruthy();
    expect(screen.queryByText("The wiki")).toBeNull();
    expect(screen.getByRole("link", { name: "Open this browser's wiki" }).getAttribute("href")).toBe("/somewhere/");
    expect(screen.getByRole("link", { name: "See your wikis" }).getAttribute("href")).toBe("/dashboard/");
  });

  it("opens as usual when it cannot look", async () => {
    open(Promise.reject(new Error("no storage")));
    expect(await screen.findByText("The wiki")).toBeTruthy();
  });
});
