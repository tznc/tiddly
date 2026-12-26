// The fixed wiki. Notes of each kind, written as .tid files before the app opens the folder.
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
const R = new URL(".", import.meta.url).pathname;
const require = createRequire(R + "src/package.json");

export const day = (offset = 0) => {
  const d = new Date(); d.setDate(d.getDate() + offset);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const stamp = (offset) => day(offset).replaceAll("-", "") + "120000000";
const at = (offset, h) => new Date(`${day(offset)}T${String(h).padStart(2, "0")}:00:00`).toISOString();

export const TIDDLERS = () => {
  const n = (title, text, extra = {}) => ({ title, text, created: stamp(-3), modified: stamp(-3), tags: "work", ...extra });
  return [
    n("Outline note", "<$tiddly-bullets-outline/>", { list: "[[first bullet]] [[second bullet]] [[third bullet]]" }),
    n("first bullet", "", { tags: "" }), n("second bullet", "", { tags: "" }), n("third bullet", "", { tags: "" }),
    n("Plain note", "A plain wikitext note that links to [[List note]] and [[Tagged note]].\n\n''bold'' and //italic//."),
    n("Markdown note", "# Heading\n\nSome *markdown* with a [link](#Plain%20note).\n\n- [ ] one\n- [x] two\n", { type: "text/x-markdown" }),
    n("List note", "* alpha\n** beta\n* gamma\n\n# one\n# two\n\n---\n\ntail paragraph"),
    n("Tagged note", "Note with many tags and a custom field.", { tags: "work [[two words]] a/b/c", "my-field": "keep me" }),
    n("Inbox note", "Untriaged thought.", { tags: "" }),
    n("Snoozed note", "Comes back later.", { tags: "inbox", "inbox-snooze-until": at(3, 9) }),
    n(day(0), "Today's journal line.", { created: stamp(0), tags: "Journal" }),
    n(day(-1), "Yesterday's journal line.", { created: stamp(-1), tags: "Journal" }),
    n(day(-6), "An entry from last week.", { created: stamp(-6), tags: "Journal" }),
    n("Team sync", "Weekly agenda.", { tags: "CalendarEvent", "calendar-uid": "uid-1", "calendar-start": at(0, 15), "calendar-end": at(0, 16), "calendar-all-day": "no", "calendar-location": "Room 1", type: "text/vnd.tiddlywiki" }),
    n("Zettel one", "An idea, see [[Plain note]].", { tags: "Zettel", "zettel-id": "20260101120000", "note-stage": "fleeting" }),
    n("Sketch", JSON.stringify({ type: "excalidraw", version: 2, elements: [{ id: "box", type: "rectangle", x: 0, y: 0, width: 160, height: 80, angle: 0, strokeColor: "#1971c2", backgroundColor: "#a5d8ff", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 1, version: 1, versionNonce: 1, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false }], appState: {}, files: {} }), { type: "application/vnd.excalidraw+json" }),
    n("Embeds note", "Before\n\n{{Plain note}}\n\n{{Sketch}}\n\nAfter"),
    n("$:/plugins/tiddly-reminders/Store", JSON.stringify({ version: 1, items: {
      r1: { id: "r1", text: "Water plants", schedule: { type: "once", at: at(0, 23) }, createdAt: at(-1, 9), done: false, linkedTiddler: "Plain note" },
      r2: { id: "r2", text: "Stand up", schedule: { type: "interval", anchorAt: at(-1, 9), everyDays: 1 }, createdAt: at(-2, 9), done: false },
    } }, null, 2), { type: "application/json", tags: "" }),
    n("$:/TiddlyTrash", JSON.stringify({ version: 1, items: { "Old draft": { fields: { title: "Old draft", text: "Trashed earlier.", tags: "work", "my-field": "old" }, trashedAt: at(-1, 8) } } }, null, 2), { type: "application/json", tags: "" }),
  ];
};

/** A two-page PDF with a text layer. */
const pdfBase64 = async () => {
  const { PDFDocument, StandardFonts } = require("pdf-lib");
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const p of [1, 2]) doc.addPage([400, 500]).drawText(`Page ${p}: the quick brown fox jumps over the lazy dog`, { x: 30, y: 440, size: 12, font });
  return Buffer.from(await doc.save()).toString("base64");
};

const tid = ({ title, text = "", ...fields }) =>
  [`title: ${title}`, ...Object.entries(fields).map(([k, v]) => `${k}: ${v}`), "", text].join("\n");

export const writeFixture = async (root, extra = []) => {
  mkdirSync(`${root}/tiddlers`, { recursive: true });
  const all = [...TIDDLERS(), { title: "Paper.pdf", type: "application/pdf", created: stamp(-3), modified: stamp(-3), tags: "work", text: await pdfBase64() }, ...extra];
  all.forEach((t, i) => writeFileSync(`${root}/tiddlers/fx${i}_${t.title.replace(/[^A-Za-z0-9._-]+/g, "_")}.tid`, tid(t)));
};
