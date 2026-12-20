/**
 * Batches the citations of one tiddler into a single `cite_render` call, so numbering and
 * disambiguation ("2024a") are computed across the whole tiddler, in document order.
 */
import type { CiteItem, CiteRendered } from "../../bridge";

export interface RenderedCitation {
  html: string;
  missing: string[];
  /** Set when Zotero could not be asked and saved copies were used instead. */
  warning: string | null;
}

interface Waiting {
  items: CiteItem[];
  resolve: (value: RenderedCitation) => void;
  reject: (reason: unknown) => void;
}

export const createCiteQueue = (
  render: (groups: CiteItem[][]) => Promise<CiteRendered>,
) => {
  const pending = new Map<string, Waiting[]>();

  const flush = async (scope: string) => {
    const waiting = pending.get(scope) ?? [];
    pending.delete(scope);
    try {
      const result = await render(waiting.map((entry) => entry.items));
      const missing = new Set(result.missing);
      waiting.forEach((entry, index) =>
        entry.resolve({
          html: result.citations[index] ?? "",
          missing: entry.items
            .map((item) => item.key)
            .filter((key) => missing.has(key)),
          warning: result.warning ?? null,
        }),
      );
    } catch (error) {
      for (const entry of waiting) entry.reject(error);
    }
  };

  const request = (scope: string, items: CiteItem[]) =>
    new Promise<RenderedCitation>((resolve, reject) => {
      const waiting = pending.get(scope);
      if (waiting) {
        waiting.push({ items, resolve, reject });
        return;
      }
      pending.set(scope, [{ items, resolve, reject }]);
      queueMicrotask(() => void flush(scope));
    });

  return { request };
};
