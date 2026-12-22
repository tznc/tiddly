export type AiActionId = "summarize" | "rewrite" | "tags";

export const AI_ACTIONS: { id: AiActionId; label: string }[] = [
  { id: "summarize", label: "Summarize" },
  { id: "rewrite", label: "Improve writing" },
  { id: "tags", label: "Suggest tags" },
];

/** Keeps the toolbar actions text-only: the menu writes the reply into the tiddler itself. */
export const ACTION_SYSTEM_PROMPT =
  "Reply with only the requested output, with no preamble or explanation. Do not use tools or edit files.";

type Fields = Record<string, unknown>;

/** Parses a tags field: an array (TiddlyWiki's in-memory form) or a list string like `a [[b c]]`. */
const parseTags = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value !== "string") return [];
  return Array.from(value.matchAll(/\[\[([^\]]+)\]\]|(\S+)/g), (match) => match[1] ?? match[2]);
};

export const buildActionPrompt = (id: AiActionId, fields: Fields): string => {
  const tiddler = `Tiddler "${String(fields.title ?? "")}":\n\n${String(fields.text ?? "")}`;
  switch (id) {
    case "summarize":
      return `Summarize this tiddler in one or two sentences.\n\n${tiddler}`;
    case "rewrite":
      return `Rewrite this tiddler's text to be clearer and more concise. Keep its meaning, markup and links.\n\n${tiddler}`;
    case "tags": {
      const existing = parseTags(fields.tags).join(", ") || "none";
      return `Suggest up to 5 short tags for this tiddler, as a comma-separated list. Existing tags: ${existing}.\n\n${tiddler}`;
    }
  }
};

/** Turns the model's reply into the field updates to save on the tiddler. */
export const applyActionResult = (id: AiActionId, fields: Fields, reply: string): Fields => {
  const text = reply.trim();
  if (!text) throw new Error("The AI reply was empty.");
  if (id === "summarize") return { summary: text };
  if (id === "rewrite") return { text };
  const tags = parseTags(fields.tags);
  const seen = new Set(tags.map((tag) => tag.toLowerCase()));
  for (const tag of text
    .split(/[,\n]/)
    .map((part) => part.trim())
    .filter(Boolean)) {
    if (seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    tags.push(tag);
  }
  return { tags };
};
