import { useSyncExternalStore } from "react";

const phoneQuery = () =>
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(max-width: 767px)")
    : undefined;

const subscribe = (onChange: () => void) => {
  const query = phoneQuery();
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
};

const isPhoneWidth = () => phoneQuery()?.matches ?? false;

/** True below Tailwind's `md` breakpoint. Inside the wiki iframe this is the iframe's own width. */
export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribe, isPhoneWidth, () => false);
}
