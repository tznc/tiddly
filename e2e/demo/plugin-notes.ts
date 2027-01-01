// The notes behind the home page's plugin screenshots (plugin-shots.ts): the
// demo's "Field notes" wiki, plus what each plugin needs to have something to show.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileName, NOTES } from "./seed.ts";

export type Fields = Record<string, string>;

const pad = (n: number) => String(n).padStart(2, "0");
/** `days` from today, as the calendar and Org-mode write a local date. */
export const day = (days: number): string => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** A title in the default journal format, such as `11th December 2026`. */
export const journalTitle = (days: number): string => {
  const d = new Date(`${day(days)}T12:00:00`);
  const n = d.getDate();
  const suffix = n > 3 && n < 21 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${suffix} ${d.toLocaleString("en", { month: "long" })} ${d.getFullYear()}`;
};

const event = (title: string, days: number, start: string, end: string): Fields => ({
  title,
  tags: "CalendarEvent",
  "calendar-start": `${day(days)}T${start}:00`,
  "calendar-end": `${day(days)}T${end}:00`,
  text: "",
});

const card = (title: string, parent: string, order: string): Fields => ({
  title,
  "tree-root": "Talk outline",
  "tree-parent": parent,
  "tree-order": order,
  text: title,
});

const zettel = (title: string, stage: string, id: string, text: string): Fields => ({
  title,
  tags: "Zettel",
  "note-stage": stage,
  "zettel-id": id,
  text,
});

const shape = (id: string, type: string, x: number, y: number, extra: object = {}) => ({
  id,
  type,
  x,
  y,
  width: 170,
  height: 80,
  angle: 0,
  strokeColor: "#5b3f8c",
  backgroundColor: "#e5dbff",
  fillStyle: "solid",
  strokeWidth: 2,
  strokeStyle: "solid",
  roughness: 1,
  opacity: 100,
  groupIds: [],
  frameId: null,
  roundness: null,
  seed: 7,
  version: 1,
  versionNonce: 1,
  isDeleted: false,
  boundElements: null,
  updated: 1,
  link: null,
  locked: false,
  ...extra,
});
const label = (id: string, x: number, y: number, text: string) =>
  shape(id, "text", x, y, {
    height: 25,
    text,
    originalText: text,
    fontSize: 20,
    fontFamily: 1,
    textAlign: "left",
    verticalAlign: "top",
    containerId: null,
    lineHeight: 1.25,
    autoResize: true,
    strokeColor: "#1e1e1e",
    backgroundColor: "transparent",
  });
const arrow = (id: string, x: number, y: number) =>
  shape(id, "arrow", x, y, {
    width: 90,
    height: 0,
    points: [
      [0, 0],
      [90, 0],
    ],
    lastCommittedPoint: null,
    startBinding: null,
    endBinding: null,
    startArrowhead: null,
    endArrowhead: "arrow",
  });

const SENTENCE = "The settlers named each thing again, so that no word could belong to an owner.";
/** The web page in the Web browser shot, and the quote from it. */
export const WEB_PAGE = {
  url: "http://moon-almanac.example/anarres",
  html: `<!doctype html><title>How Anarres got its words</title><style>
    body{margin:0;padding:28px 40px;font:17px/1.6 Georgia,serif;background:#f3f7fb;color:#1b2a3a}
    h1{margin:0 0 12px;font-size:28px;line-height:1.2} p{margin:0 0 12px;max-width:34em}
  </style><h1>How Anarres got its words</h1>
  <p>Pravic was made in a hurry, by people on a ship. ${SENTENCE}</p>
  <p>A child on Anarres says “the mother”, not “my mother”.</p>`,
  ref: `http://moon-almanac.example/anarres#:~:text=${encodeURIComponent(SENTENCE)}`,
};

export const PLUGIN_NOTES: Fields[] = [
  {
    title: "Words without owners",
    tags: "books",
    text: `<<<\n${SENTENCE}\n\n[ext[How Anarres got its words|${WEB_PAGE.ref}]]\n<<<\n`,
  },
  {
    title: "Le Guin's worlds",
    tags: "books",
    text: "!! Anarres\n\nA dry moon with ''no owners''. See the [[Anarres glossary]].\n\n* Map the settlements\n* List the syndicates\n\n!! Places\n\n|!Place |!Known for |\n|Abbenay |The largest town |\n|The Dust |Four years of drought |",
  },
  {
    title: "Book club",
    tags: "$:/tags/Board",
    text: "! To read\n\n* [[Piranesi]]\n* [[The Left Hand of Darkness]] before Thursday\n\n! Reading\n\n* [[The Dispossessed]]\n\n! Discussed\n\n* [[Le Guin]]\n",
  },
  event("Reading group", 0, "18:00", "19:30"),
  event("Lunch with Ana", 1, "12:30", "13:30"),
  event("Library returns", 3, "10:00", "10:30"),
  event("Glossary review", -2, "15:00", "16:00"),
  { title: "Return Piranesi to Ana", todo: "TODO", priority: "A", deadline: day(1), text: "" },
  { title: "Finish chapter 4", todo: "NEXT", scheduled: day(0), text: "" },
  { title: "Water the plants", todo: "TODO", scheduled: `${day(0)} +1w`, text: "" },
  { title: "Draft the talk", todo: "TODO", priority: "B", deadline: day(4), text: "" },
  { title: "Talk outline", tags: "$:/tags/TreeRoot", text: "" },
  card("Why Anarres?", "Talk outline", "1"),
  card("The language", "Talk outline", "2"),
  card("Closing question", "Talk outline", "3"),
  card("No owners", "Why Anarres?", "1"),
  card("A dry moon", "Why Anarres?", "2"),
  card("Words for work and play", "The language", "1"),
  {
    title: "Talk map",
    tags: "$:/tags/Canvas",
    type: "application/json",
    text: JSON.stringify({ "Le Guin": "0,0", "The Dispossessed": "290,40", "Anarres glossary": "60,210" }),
  },
  {
    title: "Pravic flashcards",
    text: "What is Pravic? :: The language of Anarres\n\nWho invented Pravic? :: Farigv",
  },
  zettel("Shared words shape shared work", "permanent", "202612110941", "Pravic has one word for work and play."),
  zettel("Le Guin on utopia", "literature", "202612101120", "An ambiguous utopia. See [[The Dispossessed]]."),
  zettel("Is a dictionary a map?", "fleeting", "202612090815", "Ask Ana."),
  {
    title: "From notes to talk",
    type: "application/vnd.excalidraw+json",
    text: JSON.stringify({
      type: "excalidraw",
      version: 2,
      source: "tiddly",
      elements: [
        shape("a", "rectangle", 0, 0),
        shape("b", "ellipse", 270, 0, { backgroundColor: "#ffe8cc" }),
        shape("c", "rectangle", 540, 0, { backgroundColor: "#d3f9d8" }),
        arrow("d", 175, 40),
        arrow("e", 445, 40),
        label("f", 50, 28, "Notes"),
        label("g", 325, 28, "Draft"),
        label("h", 600, 28, "Talk"),
      ],
      appState: {},
      files: {},
    }),
  },
  {
    title: "Talk plan",
    text: "<$tiddly-bullets-outline/>",
    list: "[[Open with the moon]] [[Read the wall passage]] [[Questions]]",
  },
  { title: "Open with the moon", "outline-parent": "Talk plan", "outline-done": "yes", text: "" },
  {
    title: "Read the wall passage",
    "outline-parent": "Talk plan",
    list: "[[Pick two paragraphs]] [[Time it]]",
    text: "",
  },
  { title: "Pick two paragraphs", "outline-parent": "Read the wall passage", text: "" },
  { title: "Time it", "outline-parent": "Read the wall passage", text: "" },
  { title: "Questions", "outline-parent": "Talk plan", text: "" },
  {
    title: "Spacing effect",
    text: "Spacing beats cramming [@smith2024]. As @lee2020 argues, sources need context [@lee2020, p. 12].\n\n<<bibliography>>",
  },
  {
    title: "Talk handout",
    type: "text/x-markdown",
    text: "Notes for the reading group.\n\n{{Le Guin's worlds}}\n\n{{Le Guin}}",
  },
  {
    title: "Sort the reading list",
    text: "Tags for [[Reading list]]:\n\n<$tiddly-tag-editor tiddler='Reading list'/>",
  },
  { title: "New reading group", text: "" },
  { title: "Trip notes", text: "" },
  { title: "Old packing list", tags: "travel", text: "Socks, charger, two books." },
  { title: "Draft invitation", tags: "books", text: "Join us on Thursday." },
  { title: "Call the library", tag: "inbox", text: "Ask about the reading room." },
  { title: "Scan the map", tag: "inbox", text: "The fold-out in the first edition." },
  { title: journalTitle(0), tags: "Journal", text: "Started the Anarres glossary." },
  { title: journalTitle(-1), tags: "Journal", text: "Book club moved to Thursday." },
  { title: journalTitle(-2), tags: "Journal", text: "Lunch with Ana. She lent me Piranesi." },
  {
    title: "Daily journal page",
    tags: "$:/tags/Workflow",
    type: "application/json",
    "workflow-enabled": "yes",
    "workflow-trigger": "daily",
    "workflow-daily-time": "08:30",
    text: JSON.stringify({ actions: [{ type: "createTiddler", title: "Journal {{date}}", tags: "Journal" }] }),
  },
  {
    title: "Flag meeting review",
    tags: "$:/tags/Workflow",
    type: "application/json",
    "workflow-enabled": "yes",
    "workflow-trigger": "onSave",
    "workflow-onsave-filter": "tag:meeting",
    text: JSON.stringify({ actions: [{ type: "addTag", title: "Review queue", tag: "follow-up" }] }),
  },
  {
    title: "$:/plugins/tiddly-app-reminders/Store",
    type: "application/json",
    text: JSON.stringify({
      version: 1,
      items: Object.fromEntries(
        [
          ["Give Piranesi back", 1],
          ["Book the meeting room", 2],
          ["Renew library card", 9],
        ].map(([text, days], i) => [
          `r${i}`,
          {
            id: `r${i}`,
            text,
            schedule: { type: "once", at: new Date(`${day(Number(days))}T09:00:00`).toISOString() },
            createdAt: new Date().toISOString(),
            done: false,
          },
        ]),
      ),
    }),
  },
];

export const BIB = `@book{lee2020, author = {Lee, Ann}, title = {Writing with Sources}, publisher = {Example Press}, date = {2020}}
@article{smith2024, author = {Smith, Jane}, title = {Spaced Repetition at Scale}, journaltitle = {Memory}, date = {2024-03}, volume = {12}, pages = {101--120}}
`;

const tid = ({ text = "", ...fields }: Record<string, string>) =>
  `${Object.entries(fields)
    .map(([name, value]) => `${name}: ${value}`)
    .join("\n")}\n\n${text}\n`;

export const writeNote = (dir: string, note: Fields): void =>
  writeFileSync(
    join(dir, "tiddlers", fileName(note.title ?? "")),
    tid({ type: "text/vnd.tiddlywiki", tag: "archive", ...note }),
  );

/** Writes the notes the plugins show into a seeded wiki. Only a note with an inbox label of its own stays in the Inbox. */
export function writePluginNotes(dir: string): void {
  for (const note of [...NOTES, ...PLUGIN_NOTES]) writeNote(dir, note);
}
