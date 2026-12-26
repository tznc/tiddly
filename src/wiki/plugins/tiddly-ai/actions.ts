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

/** The types whose text reads as text, by the name the prompt gives their markup. Other notes hold data. */
const MARKUP: Record<string, string> = {
  "": "TiddlyWiki wikitext",
  "text/vnd.tiddlywiki": "TiddlyWiki wikitext",
  "text/x-markdown": "Markdown",
  "text/markdown": "Markdown",
  "text/x-org": "Org",
  "text/plain": "plain text",
};

const OUTLINE_WIDGET = /<\$tiddly-bullets-outline\b[^>]*>(?:\s*<\/\$tiddly-bullets-outline>)?/;

type GetNote = (title: string) => Fields | undefined;

/** The bullets of an outline as a list, each with the text of its page. A page appears once, so a loop ends. */
const outlineLines = (list: unknown, getNote: GetNote, indent = "", seen = new Set<string>()): string[] =>
  parseTags(list).flatMap((title) => {
    if (seen.has(title)) return [];
    seen.add(title);
    const note = getNote(title);
    const readable = String(note?.type ?? "") in MARKUP;
    const text = readable
      ? String(note?.text ?? "")
          .replace(OUTLINE_WIDGET, "")
          .trim()
      : "";
    return [
      `${indent}- ${title}`,
      ...(text ? text.split("\n").map((line) => `${indent}  ${line}`) : []),
      ...outlineLines(note?.list, getNote, `${indent}  `, seen),
    ];
  });

export const buildActionPrompt = (id: AiActionId, fields: Fields, getNote: GetNote = () => undefined): string => {
  const markup = MARKUP[String(fields.type ?? "")];
  if (!markup) throw new Error("AI actions work on text notes only.");
  let text = String(fields.text ?? "");
  if (OUTLINE_WIDGET.test(text)) {
    if (id === "rewrite") throw new Error("Improve writing does not work on outline notes.");
    const [before, ...after] = text.split(OUTLINE_WIDGET);
    text = before + outlineLines(fields.list, getNote).join("\n") + after.join("");
  }
  const tiddler = `Tiddler "${String(fields.title ?? "")}", written in ${markup}:\n\n${text}`;
  switch (id) {
    case "summarize":
      return `Summarize this tiddler in one or two sentences.\n\n${tiddler}`;
    case "rewrite":
      return `Rewrite this tiddler's text to be clearer and more concise. Keep its meaning, its ${markup} markup and its links. Do not put the reply in a code block.\n\n${tiddler}`;
    case "tags": {
      const existing = parseTags(fields.tags).join(", ") || "none";
      return `Suggest up to 5 short tags for this tiddler, as a comma-separated list. Existing tags: ${existing}.\n\n${tiddler}`;
    }
  }
};

/** A reply wrapped in one code fence, without it. A note that starts with a fence keeps its own. */
const stripFence = (reply: string, original: unknown): string =>
  /^\s*(```|~~~)/.test(String(original ?? ""))
    ? reply
    : reply.replace(/^(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n?\1$/, "$2").trim();

/**
 * The tags in a reply, without preambles and list, bold or link marks. No system tag gets through:
 * note text can steer the reply, and `$:/tags/AgentTask` would start an agent. No bracket either,
 * because `]]` inside one tag splits it into several in the tags field.
 */
const suggestedTags = (reply: string): string[] =>
  reply
    .split("\n")
    .filter((line) => !/:[*_'\s]*$/.test(line))
    .flatMap((line) => line.split(","))
    .map((part) =>
      part
        // A carriage return or U+2028 would split the tag in the saved tags field.
        .replace(/\s+/g, " ")
        .trim()
        .replace(/^(?:(?:[-*+•]+|\d+[.)]|!+)\s+|#+\s*)+/, "")
        .replace(/\[([^[\]]*)\]\([^)]*\)/g, "$1")
        .replace(/\[\[([^[\]|]*)(?:\|[^[\]]*)?\]\]/g, "$1")
        .replace(/\*\*|__|''|`|[[\]]/g, "")
        .replace(/^(?:suggested )?tags:/i, "")
        .replace(/^[\s*_"]+|[\s*_".]+$/g, ""),
    )
    .filter((tag) => tag && !tag.startsWith("$:/"));

/** The reply without the code fence a model may wrap it in. */
export const cleanReply = (fields: Fields, reply: string): string => {
  const text = stripFence(reply.trim(), fields.text);
  if (!text) throw new Error("The AI reply was empty.");
  return text;
};

/** `text` as a quote in the note's markup. `>` quotes in Markdown and in wikitext. */
const quote = (text: string, type: unknown): string => {
  const lines = text.split("\n").filter((line) => line.trim());
  return type === "text/x-org"
    ? ["#+begin_quote", ...lines, "#+end_quote"].join("\n")
    : lines.map((line) => `> ${line}`).join("\n");
};

/** Turns the model's reply into the field updates to save on the tiddler. */
export const applyActionResult = (id: AiActionId, fields: Fields, reply: string): Fields => {
  const text = cleanReply(fields, reply);
  if (id === "summarize") return { text: `${quote(text, fields.type)}\n\n${String(fields.text ?? "")}` };
  if (id === "rewrite") return { text };
  const tags = parseTags(fields.tags);
  const seen = new Set(tags.map((tag) => tag.toLowerCase()));
  let added = 0;
  for (const tag of suggestedTags(text)) {
    if (added === 5 || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    tags.push(tag);
    added++;
  }
  return { tags };
};
