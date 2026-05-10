declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    addTiddler(tiddler: unknown): void;
  };
};

export function readMarkdownFromFields(fields: Record<string, unknown> | undefined): string {
  return String(fields?.text ?? "");
}

export function writeMarkdownToDraft(draftTitle: string, markdown: string, tags: string): void {
  const existing = $tw.wiki.getTiddler(draftTitle);
  if (!existing) return;
  const updates: Record<string, string> = {
    text: markdown,
    type: "text/x-markdown",
    tags,
  };
  $tw.wiki.addTiddler(new $tw.Tiddler(existing, updates));
}

export function createDebouncedSaver(
  save: () => void,
  delayMs: number,
): { schedule: () => void; clear: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    schedule() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(save, delayMs);
    },
    clear() {
      if (!timer) return;
      clearTimeout(timer);
      timer = null;
    },
  };
}

