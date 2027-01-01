// The notes behind the home page's hero grid (hero-shots.ts): one reading
// project, big enough that each of the eight pictures shows a plugin at work.
import { day, type Fields } from "./plugin-notes.ts";

const note = (title: string, tags: string, text: string, more: Fields = {}): Fields => ({ title, tags, text, ...more });

const draft = {
  name: "Reading progress",
  description: "A progress bar for each book.",
  source: `import { Badge, Button, Progress } from "tiddly";

export default function Reading({ wiki }) {
  const books = wiki.filter("[tag[Book]]");
  const read = (title, page) =>
    wiki.save({ title, page: String(page) });

  return books.map((title) => {
    const { page, pages } = wiki.get(title);
    const done = Math.round((page / pages) * 100);
    return (
      <div className="grid gap-3 p-4" key={title}>
        <b>{title} <Badge>{done}%</Badge></b>
        <Progress value={done} />
        <Button onClick={() => read(title, +page + 9)}>
          Read 9 pages
        </Button>
      </div>
    );
  });
}
`,
  sidebar: false,
  assets: [],
  notes: [
    { title: "The Dispossessed", tags: "Book", text: "", page: "232", pages: "387" },
    { title: "Piranesi", tags: "Book", text: "", page: "221", pages: "272" },
    { title: "Babel-17", tags: "Book", text: "", page: "48", pages: "192" },
  ],
};

export const HERO_BIB = `@book{whorf1956, author = {Whorf, Benjamin Lee}, title = {Language, Thought, and Reality}, publisher = {MIT Press}, date = {1956}}
@book{delany1966, author = {Delany, Samuel R.}, title = {Babel-17}, publisher = {Ace Books}, date = {1966}}
@book{leguin1974, author = {Le Guin, Ursula K.}, title = {The Dispossessed}, publisher = {Harper & Row}, date = {1974}}
`;

let id = 0;
const element = (type: string, x: number, y: number, width: number, height: number, extra: object = {}) => ({
  id: `e${++id}`,
  type,
  x,
  y,
  width,
  height,
  angle: 0,
  strokeColor: "#1e1e1e",
  backgroundColor: "transparent",
  fillStyle: "hachure",
  strokeWidth: 2,
  strokeStyle: "solid",
  roughness: 1,
  opacity: 100,
  groupIds: [],
  frameId: null,
  roundness: type === "rectangle" ? { type: 3 } : null,
  seed: id * 97,
  version: 1,
  versionNonce: id,
  isDeleted: false,
  boundElements: null,
  updated: 1,
  link: null,
  locked: false,
  ...extra,
});
const words = (x: number, y: number, text: string, fontSize = 20) =>
  element("text", x, y, text.length * fontSize * 0.65, fontSize * 1.25, {
    text,
    originalText: text,
    fontSize,
    fontFamily: 1,
    textAlign: "left",
    verticalAlign: "top",
    containerId: null,
    lineHeight: 1.25,
    autoResize: true,
  });
const box = (type: string, x: number, y: number, text: string, backgroundColor: string) => [
  element(type, x, y, 170, 84, { backgroundColor }),
  words(x + 85 - text.length * 5, y + 29, text),
];
const arrow = (x: number, y: number, dx: number, dy: number, strokeStyle = "solid") =>
  element("arrow", x, y, Math.abs(dx), Math.abs(dy), {
    points: [
      [0, 0],
      [dx, dy],
    ],
    lastCommittedPoint: null,
    startBinding: null,
    endBinding: null,
    startArrowhead: null,
    endArrowhead: "arrow",
    strokeStyle,
  });

const DRAWING = [
  ...box("ellipse", 0, 0, "Reading", "#a5d8ff"),
  ...box("rectangle", 250, 0, "Field notes", "#d0bfff"),
  ...box("diamond", 500, 0, "Linked?", "#ffec99"),
  ...box("rectangle", 500, 180, "Outline", "#b2f2bb"),
  ...box("rectangle", 250, 180, "Canvas", "#ffc9c9"),
  ...box("ellipse", 0, 180, "Talk", "#ffd8a8"),
  arrow(175, 42, 70, 0),
  arrow(425, 42, 70, 0),
  arrow(585, 90, 0, 84),
  arrow(495, 222, -70, 0),
  arrow(245, 222, -70, 0),
  arrow(85, 174, 0, -84, "dashed"),
  words(100, 120, "read again", 16),
  words(600, 120, "yes", 16),
];

const card = (title: string, parent: string, order: number, text = title): Fields => ({
  title,
  "tree-root": "Talk outline",
  "tree-parent": parent,
  "tree-order": String(order),
  text,
});
const task = (title: string, todo: string, more: Fields): Fields => ({ title, todo, text: "", ...more });

export const HERO_NOTES: Fields[] = [
  {
    title: "$:/config/Tiddly/Workshop/reading-progress",
    type: "application/json",
    text: JSON.stringify(draft),
  },
  {
    title: "How a book becomes a talk",
    type: "application/vnd.excalidraw+json",
    text: JSON.stringify({
      type: "excalidraw",
      version: 2,
      source: "tiddly",
      elements: DRAWING,
      appState: {},
      files: {},
    }),
  },
  note("A Psalm for the Wild-Built", "books", "Next on the [[Reading list]]."),
  note("Journal 11 December", "Journal", "Started the [[Anarres glossary]]."),
  note(
    "Pravic grammar",
    "Research/Language/Pravic Research/Worlds/Anarres Talks/2027",
    `Pravic has no possessives: a child says ''the mother'', not //my mother//. See the [[Anarres glossary]].

!! Patterns

|!English |!Pravic |!Why |
|my mother |the mother |No one owns a person |
|my book |the book I use |Use, not property |
|work, play |one verb |[[Linguistic relativity]] |

!! Open questions

* Does [[Láadan]] mark ownership at all?
* Compare the plurals in [[Kesh songs]].`,
  ),
  note("Kesh songs", "Research/Language/Kesh", "From [[Always Coming Home]]. Compare [[Pravic grammar]]."),
  note("Láadan", "Research/Language", "Built by [[Suzette Haden Elgin]] to test [[Linguistic relativity]]."),
  note("Linguistic relativity", "Research/Language", "Behind [[Babel-17]], [[Láadan]] and [[Pravic grammar]]."),
  note("Babel-17", "Research/Worlds", "By [[Samuel R. Delany]]. A language as a weapon: [[Linguistic relativity]]."),
  note("Samuel R. Delany", "Research/People", "Wrote [[Babel-17]]. Reviewed [[The Dispossessed]]."),
  note("Suzette Haden Elgin", "Research/People", "Linguist. Made [[Láadan]]."),
  note("Always Coming Home", "Research/Worlds", "By [[Le Guin]]. The [[Kesh songs]] are at the back."),
  note("Urras", "Research/Worlds/Urras", "The world that [[Anarres]] left. See [[The Dispossessed]]."),
  note("Anarres", "Research/Worlds/Anarres", "The moon in [[The Dispossessed]]. Facing [[Urras]]. [[Pravic grammar]]."),
  note(
    "Words without owners talk",
    "Talks/2027",
    "Uses [[Pravic grammar]], [[Anarres]] and [[Linguistic relativity]].",
  ),
  note(
    "Language as a tool",
    "Research/Language",
    `Whorf ties the words we have to the thoughts we reach for [@whorf1956].

Two novels put that to the test. In one, learning a language turns the speaker into a weapon [@delany1966]. In the other, a society drops the possessive, and as @leguin1974 shows, people still find ways to own.

!! Sources

<<bibliography>>`,
  ),
  {
    title: "Research board",
    tags: "$:/tags/Board Research/Language Research/Worlds Talks/2027",
    text: `! To read

* [[Always Coming Home]]
* [[Kesh songs]] with the recordings
* [[Suzette Haden Elgin]]

! Reading

* [[Babel-17]] to chapter 6
* [[Láadan]]

! In the talk

* [[Pravic grammar]]
* [[Anarres]]
* [[Linguistic relativity]]
`,
  },
  {
    title: "Talk map",
    tags: "$:/tags/Canvas",
    type: "application/json",
    text: JSON.stringify({
      "Linguistic relativity": "0,0",
      "Babel-17": "270,70",
      Láadan: "0,180",
      "Samuel R. Delany": "270,230",
      "Pravic grammar": "0,350",
      "The Dispossessed": "270,390",
      Anarres: "0,520",
      Urras: "270,550",
    }),
  },
  card("No word for mine", "Why Anarres?", 3),
  card("Nobody locks a door", "No owners", 1),
  card("The wall at the port", "No owners", 2),
  card("Four years of drought", "A dry moon", 1),
  card("Shevek plants trees", "A dry moon", 2),
  card("“The mother”, not “my mother”", "No word for mine", 1),
  card("One verb for work and play", "The language", 2),
  card("Names come from a computer", "The language", 3),
  card("Read the wall passage aloud", "Closing question", 1),
  card("What would we rename?", "Closing question", 2),
  task("Book the hall", "WAIT", { deadline: day(2), priority: "B" }),
  task("Send the slides", "TODO", { deadline: day(6), priority: "A" }),
  task("Read chapter 5", "NEXT", { scheduled: `${day(1)} +1d` }),
];
