import { useSyncExternalStore } from "react";

const STORAGE_KEY = "tiddly-sidebar-shown";
const listeners = new Set<() => void>();

const readStored = (): boolean => {
  try {
    return localStorage.getItem(STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
};

let shown = readStored();

/** Shows or hides the tablet sidebar. This device keeps the choice, as it keeps light or dark. */
export const setSidebarShown = (next: boolean): void => {
  shown = next;
  try {
    localStorage.setItem(STORAGE_KEY, String(next));
  } catch {
    // Storage is blocked: the choice lasts until the page reloads.
  }
  listeners.forEach((listener) => listener());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The header and the sidebar are separate React roots, so they share this instead of a context. */
export const useSidebarShown = (): boolean => useSyncExternalStore(subscribe, () => shown);
