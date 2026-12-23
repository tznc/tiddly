import { useSyncExternalStore } from "react";

const mediaQueryHook = (media: string) => {
  const query = () =>
    typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(media) : undefined;
  const subscribe = (onChange: () => void) => {
    const list = query();
    list?.addEventListener("change", onChange);
    return () => list?.removeEventListener("change", onChange);
  };
  const matches = () => query()?.matches ?? false;
  return () => useSyncExternalStore(subscribe, matches, () => false);
};

/** True below Tailwind's `md` breakpoint. Inside the wiki iframe this is the iframe's own width. */
export const useIsMobile = mediaQueryHook("(max-width: 767px)");

/** Phones, narrow windows, and touch screens up to a landscape tablet. base.css repeats this query. */
const useIsCompact = mediaQueryHook("(max-width: 1023px), (max-width: 1279px) and (pointer: coarse)");

/** True where the sidebar fits beside a note but the inspector does not. */
export const useIsTablet = (): boolean => {
  const isMobile = useIsMobile();
  return useIsCompact() && !isMobile;
};
