// The wiki the demo records: a small "Field notes" wiki with the notes the
// landing page shows (Reading list, Le Guin, the Anarres glossary) and two
// rough journal notes. On camera the demo writes a third, an agent summarises
// them into Week 50, and a task card has an agent write the missing book notes.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Note = { title: string; tags?: string; text: string };

export const NOTES: Note[] = [
  {
    title: "Reading list",
    tags: "books inbox",
    text: "Started //The Dispossessed//. Notes go in [[Le Guin]] and the [[Anarres glossary]].\n\n!! Next up\n\n* The Left Hand of Darkness\n* Piranesi, from [[Ana]]\n* A Psalm for the Wild-Built",
  },
  { title: "Le Guin", tags: "books", text: "Reading notes, see the [[Anarres glossary]] for names and places." },
  { title: "Anarres glossary", tags: "books", text: "Pravic words, in the order they come up in [[The Dispossessed]]." },
  { title: "The Dispossessed", tags: "books", text: "By [[Le Guin]]. On the [[Reading list]]." },
  { title: "Ana", text: "Lends books. Owes me a copy of [[Piranesi]]." },
  { title: "Piranesi", tags: "books", text: "Borrowed from [[Ana]]." },
  { title: "Journal 9 December", tags: "Journal", text: "Lunch with Ana. She lent me Piranesi, give it back by Friday." },
  { title: "Journal 10 December", tags: "Journal", text: "Book club moved to Thursday. Finish chapters 1 to 4 of The Dispossessed first." },
];

const SYSTEM: Record<string, string> = {
  "$:/SiteTitle": "text: Field notes",
  "$:/DefaultTiddlers": "text: [[Reading list]]",
  "$:/StoryList": "list: [[Reading list]]",
};

const fileName = (title: string) => `${title.replace(/^\$:\//, "$__").replace(/[/\\:]/g, "_")}.tid`;

/** Writes the wiki into `dir`/tiddlers; a folder that is not empty opens as it is. */
export function seed(dir: string): void {
  const tiddlers = join(dir, "tiddlers");
  mkdirSync(tiddlers, { recursive: true });
  for (const { title, tags, text } of NOTES)
    writeFileSync(join(tiddlers, fileName(title)), `title: ${title}\n${tags ? `tags: ${tags}\n` : ""}type: text/vnd.tiddlywiki\n\n${text}\n`);
  for (const [title, field] of Object.entries(SYSTEM)) {
    const [name, value] = field.split(": ");
    const body = name === "text" ? `\n${value}\n` : "";
    writeFileSync(join(tiddlers, fileName(title)), `title: ${title}\n${name === "text" ? "" : `${name}: ${value}\n`}${body}`);
  }
}

/**
 * User settings for the agent CLI under `home`. A headless run cannot approve
 * shell commands, so they are denied up front and the agent reads and writes
 * the .tid files with its file tools.
 */
export function configureAgent(home: string): void {
  mkdirSync(join(home, ".claude"), { recursive: true });
  writeFileSync(join(home, ".claude", "settings.json"), `${JSON.stringify({ permissions: { deny: ["Bash"] } }, null, 2)}\n`);
}
