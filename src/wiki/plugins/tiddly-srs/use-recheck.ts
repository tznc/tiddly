import { useEffect } from "react";

import type { Review } from "./deck";

/** Reloads when the next card comes due, and each minute until then so the times stay true. */
export function useRecheck(review: Review | null, reload: () => void): void {
  useEffect(() => {
    if (!review || (!review.firstSoon && !review.heldNew)) return;
    const wait = review.firstSoon ? review.firstSoon.getTime() - Date.now() : 60_000;
    const timer = setTimeout(reload, Math.min(60_000, wait));
    return () => clearTimeout(timer);
  }, [review, reload]);
}
