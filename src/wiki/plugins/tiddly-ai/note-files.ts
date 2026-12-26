/** As `get_markdown_storage` reports it: `supported` is false for Obsidian vaults and Logseq graphs. */
export interface NoteStorage {
  enabled: boolean;
  supported: boolean;
}

declare const window: Window & {
  __TW_TAURI_BRIDGE__?: { get_markdown_storage?: () => Promise<NoteStorage> };
};

export const readNoteStorage = () => {
  const read = window.__TW_TAURI_BRIDGE__?.get_markdown_storage;
  if (!read) throw new Error("AI bridge is unavailable: get_markdown_storage API is missing.");
  return read();
};

const CARD_FIELDS = ["agent-status: todo", "agent-provider: claude"];
const TAG = "$:/tags/AgentTask";

/** Where the open wiki keeps its notes, and how to write a task card file there. */
export const noteFiles = ({ enabled, supported }: NoteStorage): { notes: string; card: string } => {
  const system = "a `$:/` title prefix is written as `$__` in the file name";
  if (!supported) {
    return {
      notes:
        "You are working inside an Obsidian vault (it has .obsidian/) or a Logseq graph (it has logseq/). " +
        "Each note is a Markdown file named <title>.md: in a vault anywhere in the folder, with its fields in YAML " +
        "front matter; in a graph in pages/ or journals/, with its fields as `key:: value` lines at the top. " +
        `Edit that file to change a note, and never add a .tid for it. Only \`$:/\` system tiddlers are .tid files (${system}).`,
      card: [
        "A task card is a note with a self-contained brief. In an Obsidian vault it is <Task title>.md:",
        `---\ntags: ["${TAG}"]\n${CARD_FIELDS.join("\n")}\n---\n<brief>`,
        "In a Logseq graph it is pages/<Task title>.md:",
        `tags:: ${TAG}\n${CARD_FIELDS.join("\n").replaceAll(":", "::")}\n\n<brief>`,
      ].join("\n\n"),
    };
  }
  const header = ["title: <Task title>", `tags: ${TAG}`, ...CARD_FIELDS].join("\n");
  if (enabled) {
    return {
      notes:
        "You are working inside a TiddlyWiki folder with Markdown storage on. A Markdown note is tiddlers/<title>.md " +
        "(the text only) with its other fields in <title>.md.meta; other tiddlers are .tid files " +
        `(${system}). Edit the file a note already has. Never add a .tid for a note that has a .md file: it replaces ` +
        "the note. Write a new note as <title>.md plus a <title>.md.meta with `title:` and `type: text/x-markdown`.",
      card: [
        "A task card is two files. tiddlers/<Task title>.md holds a self-contained brief in Markdown, and " +
          "tiddlers/<Task title>.md.meta holds these lines:",
        `${header}\ntype: text/x-markdown`,
      ].join("\n\n"),
    };
  }
  return {
    notes:
      "You are working inside a TiddlyWiki folder. Each tiddler is a .tid file in tiddlers/ " +
      `(${system}). Edit .tid files directly when asked to change tiddlers. A note that is already a .md file ` +
      "(fields in <title>.md.meta) is edited there; never add a .tid for it.",
    card: [
      "A task card is a file tiddlers/<Task title>.tid with these header lines, a blank line, then a " +
        "self-contained brief:",
      header,
    ].join("\n\n"),
  };
};
