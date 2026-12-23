import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useIsCompact, useIsMobile } from "./use-mobile";

const stubViewport = (phone: boolean) => {
  const listeners = new Set<() => void>();
  const mql = {
    matches: phone,
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  };
  vi.stubGlobal("matchMedia", (query: string) => {
    expect(query).toBe("(max-width: 767px)");
    return mql;
  });
  return {
    listeners,
    resize: (next: boolean) => {
      mql.matches = next;
      listeners.forEach((listener) => listener());
    },
  };
};

afterEach(() => vi.unstubAllGlobals());

it("is right on the first render, so the desktop layout never flashes on a phone", () => {
  stubViewport(true);
  const renders: boolean[] = [];
  renderHook(() => renders.push(useIsMobile()));
  expect(renders[0]).toBe(true);
});

it("follows the viewport across the breakpoint and stops listening on unmount", () => {
  const viewport = stubViewport(false);
  const { result, unmount } = renderHook(() => useIsMobile());
  expect(result.current).toBe(false);
  act(() => viewport.resize(true));
  expect(result.current).toBe(true);
  unmount();
  expect(viewport.listeners.size).toBe(0);
});

it("is false where matchMedia is missing", () => {
  vi.stubGlobal("matchMedia", undefined);
  expect(renderHook(() => useIsMobile()).result.current).toBe(false);
});

it("counts phones, narrow windows and touch tablets as compact", () => {
  const isCompact = (matching: string[]) => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.split(", ").some((part) => matching.includes(part)),
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    return renderHook(() => useIsCompact()).result.current;
  };
  expect(isCompact(["(max-width: 1023px)"])).toBe(true);
  expect(isCompact(["(max-width: 1279px) and (pointer: coarse)"])).toBe(true);
  expect(isCompact([])).toBe(false);
});
