import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Tabs, TabsTrigger } from "./tabs";

afterEach(cleanup);

describe("TabsTrigger", () => {
  it("tells which view is on", () => {
    render(
      <Tabs>
        <TabsTrigger active>Day</TabsTrigger>
        <TabsTrigger active={false}>Week</TabsTrigger>
      </Tabs>,
    );
    expect(screen.getByRole("button", { name: "Day", pressed: true })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Week", pressed: false })).toBeTruthy();
  });

  it("leaves a button with the tab role to aria-selected", () => {
    render(
      <TabsTrigger active role="tab" aria-selected>
        Members
      </TabsTrigger>,
    );
    expect(screen.getByRole("tab", { name: "Members" }).hasAttribute("aria-pressed")).toBe(false);
  });
});
