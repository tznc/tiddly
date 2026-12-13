export const THEME_TIDDLER_TITLE = "$:/theme";
export const TIDDLY_THEME_TITLE = "$:/themes/tiddly-theme";
export const THEME_MODE_STORAGE_KEY = "tiddly-theme-enabled";

/** Explicit user choice from localStorage; null means follow OS (`prefers-color-scheme`). */
export const storedThemeExplicit = (rawValue: string | null): "light" | "dark" | null => {
  if (rawValue === "true") return "light";
  if (rawValue === "false") return "dark";
  return null;
};

export const isDarkModeFromStorage = (rawValue: string | null): boolean =>
  rawValue === "false";

export const systemPrefersDark = (): boolean => {
  if (typeof window === "undefined") return false;
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    return false;
  }
};

/** Effective dark mode: explicit `"true"` / `"false"` wins; otherwise OS preference. */
export const resolveDarkModeFromStorage = (rawValue: string | null): boolean => {
  const explicit = storedThemeExplicit(rawValue);
  if (explicit === "light") return false;
  if (explicit === "dark") return true;
  return systemPrefersDark();
};

export const readDarkModePreference = (): boolean => {
  if (typeof localStorage === "undefined") return systemPrefersDark();
  let raw: string | null;
  try {
    raw = localStorage.getItem(THEME_MODE_STORAGE_KEY);
  } catch {
    raw = null;
  }
  return resolveDarkModeFromStorage(raw);
};

/** Subscribe to OS light/dark changes; call only when storage is not explicit. */
export const subscribeSystemDarkMode = (listener: (isDark: boolean) => void): (() => void) => {
  if (typeof window === "undefined") return () => {};
  let mql: MediaQueryList;
  try {
    mql = window.matchMedia("(prefers-color-scheme: dark)");
  } catch {
    return () => {};
  }
  const handler = () => listener(mql.matches);
  if (typeof mql.addEventListener === "function") {
    mql.addEventListener("change", handler);
    return () => mql.removeEventListener("change", handler);
  }
  mql.addListener(handler);
  return () => mql.removeListener(handler);
};

export const applyThemeModeClass = (isDark: boolean, targetDocument?: Document): void => {
  const doc = targetDocument ?? document;
  doc.documentElement.classList.toggle("dark", isDark);
  // design/tokens.css switches on data-theme, the same attribute the website uses.
  doc.documentElement.dataset.theme = isDark ? "dark" : "light";
};

/** Theme this window and, when it runs inside the app shell, the shell's document too. */
export const applyThemeMode = (isDark: boolean, win: Window = window): void => {
  applyThemeModeClass(isDark, win.document);
  if (win.parent === win) return;
  try {
    applyThemeModeClass(isDark, win.parent.document);
  } catch {
    // A cross-origin parent is not the app shell.
  }
};

/** Apply the saved light/dark choice to a document, and follow the OS while none is saved. */
export const followThemePreference = (doc: Document = document): (() => void) => {
  applyThemeModeClass(readDarkModePreference(), doc);
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(THEME_MODE_STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (storedThemeExplicit(raw) !== null) return () => {};
  return subscribeSystemDarkMode((isDark) => applyThemeModeClass(isDark, doc));
};
