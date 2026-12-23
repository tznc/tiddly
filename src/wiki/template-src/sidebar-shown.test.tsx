import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => localStorage.clear());

const loadPage = async () => {
  vi.resetModules();
  return import("./sidebar-shown");
};

it("shows the sidebar until it is hidden, and remembers that after a reload", async () => {
  const first = await loadPage();
  const { result } = renderHook(() => first.useSidebarShown());
  expect(result.current).toBe(true);
  act(() => first.setSidebarShown(false));
  expect(result.current).toBe(false);

  const second = await loadPage();
  expect(renderHook(() => second.useSidebarShown()).result.current).toBe(false);
});
