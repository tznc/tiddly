import { afterEach, describe, expect, it, vi } from "vitest";

import {
  applyThemeMode,
  applyThemeModeClass,
  followThemePreference,
  resolveDarkModeFromStorage,
  storedThemeExplicit,
  subscribeSystemDarkMode,
} from "./theme-mode";

function mockMatchMedia(matches: boolean) {
  const mql = {
    matches,
    media: "(prefers-color-scheme: dark)",
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  };
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => mql),
  );
  return mql;
}

describe("theme-mode", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe("storedThemeExplicit", () => {
    it('maps "true" to light and "false" to dark', () => {
      expect(storedThemeExplicit("true")).toBe("light");
      expect(storedThemeExplicit("false")).toBe("dark");
    });

    it("treats missing or unknown as follow-system", () => {
      expect(storedThemeExplicit(null)).toBeNull();
      expect(storedThemeExplicit("")).toBeNull();
      expect(storedThemeExplicit("auto")).toBeNull();
    });
  });

  describe("resolveDarkModeFromStorage", () => {
    it("follows prefers-color-scheme when storage is unset", () => {
      mockMatchMedia(true);
      expect(resolveDarkModeFromStorage(null)).toBe(true);
      mockMatchMedia(false);
      expect(resolveDarkModeFromStorage(null)).toBe(false);
    });

    it('forces light when storage is "true" regardless of OS', () => {
      mockMatchMedia(true);
      expect(resolveDarkModeFromStorage("true")).toBe(false);
    });

    it('forces dark when storage is "false" regardless of OS', () => {
      mockMatchMedia(false);
      expect(resolveDarkModeFromStorage("false")).toBe(true);
    });
  });

  describe("subscribeSystemDarkMode", () => {
    it("invokes listener when the media query changes", () => {
      const listeners: Array<() => void> = [];
      const mql = {
        matches: false,
        media: "(prefers-color-scheme: dark)",
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn((_event: string, cb: () => void) => {
          listeners.push(cb);
        }),
        removeEventListener: vi.fn((_event: string, cb: () => void) => {
          const i = listeners.indexOf(cb as () => void);
          if (i !== -1) listeners.splice(i, 1);
        }),
        dispatchEvent: vi.fn(),
      };
      vi.stubGlobal(
        "matchMedia",
        vi.fn(() => mql),
      );

      const listener = vi.fn();
      const unsub = subscribeSystemDarkMode(listener);
      expect(listener).not.toHaveBeenCalled();

      mql.matches = true;
      listeners.forEach((fn) => fn());
      expect(listener).toHaveBeenCalledWith(true);

      unsub();
      expect(mql.removeEventListener).toHaveBeenCalled();
    });
  });

  describe("applyThemeModeClass", () => {
    it("sets the dark class and data-theme together, so the design tokens follow the app's choice", () => {
      const doc = document.implementation.createHTMLDocument("t");
      applyThemeModeClass(true, doc);
      expect(doc.documentElement.classList.contains("dark")).toBe(true);
      expect(doc.documentElement.dataset.theme).toBe("dark");
      applyThemeModeClass(false, doc);
      expect(doc.documentElement.classList.contains("dark")).toBe(false);
      expect(doc.documentElement.dataset.theme).toBe("light");
    });
  });

  describe("applyThemeMode", () => {
    it("themes the parent window's document too, so the shell around the wiki never stays light", () => {
      const iframe = document.createElement("iframe");
      document.body.appendChild(iframe);
      const inner = iframe.contentWindow as Window;
      applyThemeMode(true, inner);
      expect(inner.document.documentElement.dataset.theme).toBe("dark");
      expect(document.documentElement.classList.contains("dark")).toBe(true);
      expect(document.documentElement.dataset.theme).toBe("dark");
      applyThemeMode(false, inner);
      expect(document.documentElement.dataset.theme).toBe("light");
      iframe.remove();
    });

    it("themes only its own document when it has no parent", () => {
      applyThemeMode(true, window);
      expect(document.documentElement.dataset.theme).toBe("dark");
      applyThemeMode(false, window);
    });
  });

  describe("followThemePreference", () => {
    afterEach(() => localStorage.clear());

    it("applies the saved choice to the document", () => {
      mockMatchMedia(false);
      localStorage.setItem("tiddly-theme-enabled", "false");
      const doc = document.implementation.createHTMLDocument("t");
      followThemePreference(doc)();
      expect(doc.documentElement.dataset.theme).toBe("dark");
    });

    it("follows system changes while no choice is saved", () => {
      const mql = mockMatchMedia(false);
      const doc = document.implementation.createHTMLDocument("t");
      const stop = followThemePreference(doc);
      expect(doc.documentElement.dataset.theme).toBe("light");
      const handler = mql.addEventListener.mock.calls[0][1] as () => void;
      mql.matches = true;
      handler();
      expect(doc.documentElement.dataset.theme).toBe("dark");
      stop();
    });
  });
});
