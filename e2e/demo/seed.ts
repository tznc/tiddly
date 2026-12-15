// The wiki the demo records: a small "Field notes" wiki with the notes the
// landing page shows (Reading list, Le Guin, the Anarres glossary), linked to
// each other so the graph has something to draw.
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
  { title: "Journal 3 December", tags: "Journal", text: "Started a glossary page for the new book: [[Anarres glossary]]." },
  { title: "Journal 11 December", tags: "Journal", text: "Lunch with [[Ana]]. Moved [[Piranesi]] up the [[Reading list]]." },
];

/** Calendar events are tiddlers too: two in the coming days, so the Calendar view has an agenda. */
function events(now: Date): { title: string; fields: Record<string, string>; text: string }[] {
  const day = (offset: number, time: string) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${time}:00`;
  };
  return [
    { title: "Lunch with Ana", fields: { "calendar-start": day(1, "12:30"), "calendar-end": day(1, "13:30"), "calendar-location": "Corner café" }, text: "Bring [[Piranesi]]." },
    { title: "Book club: The Dispossessed", fields: { "calendar-start": day(3, "19:00"), "calendar-end": day(3, "21:00") }, text: "Chapters 1 to 4. See [[Le Guin]]." },
  ];
}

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
  for (const { title, fields, text } of events(new Date())) {
    const header = Object.entries(fields).map(([name, value]) => `${name}: ${value}\n`).join("");
    writeFileSync(join(tiddlers, fileName(title)), `title: ${title}\ntags: CalendarEvent\n${header}type: text/vnd.tiddlywiki\n\n${text}\n`);
  }
  for (const [title, field] of Object.entries(SYSTEM)) {
    const [name, value] = field.split(": ");
    const body = name === "text" ? `\n${value}\n` : "";
    writeFileSync(join(tiddlers, fileName(title)), `title: ${title}\n${name === "text" ? "" : `${name}: ${value}\n`}${body}`);
  }
}
