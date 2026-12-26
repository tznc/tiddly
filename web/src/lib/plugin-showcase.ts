/** What the home page says about each built-in plugin, in the order its strip shows them. */
export interface ShowcasePlugin {
  slug: string;
  name: string;
  lead: string;
  features: [string, string, string];
  /** Off until the user turns it on in Settings, under Plugins. */
  preview?: true;
}

export const SHOWCASE: ShowcasePlugin[] = [
  {
    slug: "tiddly-graph",
    name: "Graph",
    lead: "See how your notes link to each other.",
    features: ["A map of every note, link and tag", "Search for a note on the map", "Open any note from the map"],
  },
  {
    slug: "tiddly-editor",
    name: "Editor",
    lead: "Write formatted text without markup on the screen.",
    features: [
      "Headings, lists, tasks, tables and code",
      "Links that follow a note when you rename it",
      "The plain source, whenever you want it",
    ],
  },
  {
    slug: "tiddly-calendar",
    name: "Calendar",
    lead: "Keep events, tasks and reminders beside your notes.",
    features: [
      "Each event is a note you can link to",
      "Import and export .ics calendar files",
      "Repeating and all-day events",
    ],
  },
  {
    slug: "tiddly-board",
    name: "Boards",
    lead: "Arrange notes as cards in columns.",
    features: [
      "Drag cards, or move them with the keyboard",
      "Add a note you have, or create one",
      "The board itself is a note with headings and lists",
    ],
    preview: true,
  },
  {
    slug: "tiddly-cmdk",
    name: "Command palette",
    lead: "Find a note or run a command from the keyboard.",
    features: [
      "Searches titles and text as you type",
      "Shows why each note matched",
      "Creates notes, events, canvases and more",
    ],
  },
  {
    slug: "tiddly-ai",
    name: "AI Agents",
    lead: "Ask an agent to read, write and organize notes.",
    features: [
      "A chat dock beside your notes",
      "Summaries, better wording and tags for one note",
      "Task cards that start an agent, with Boards on",
    ],
    preview: true,
  },
  {
    slug: "tiddly-journal",
    name: "Journal",
    lead: "Write one entry for each day.",
    features: [
      "Today's entry above the earlier days",
      "A month calendar with written and missed days",
      "A count of your days in a row",
    ],
  },
  {
    slug: "tiddly-canvas",
    name: "Canvas",
    lead: "Lay notes out on an open canvas beside your text.",
    features: [
      "Drag a note onto the canvas",
      "Draw a line between two cards to link the notes",
      "Keep as many canvases as you need",
    ],
    preview: true,
  },
  {
    slug: "tiddly-browser",
    name: "Web browser",
    lead: "Take notes on a web page without leaving the app.",
    features: [
      "Quotes that link back to the exact place",
      "Highlights on the page for what you quoted",
      "Clip part of a page as a picture",
    ],
    preview: true,
  },
  {
    slug: "tiddly-pdf",
    name: "PDF",
    lead: "Read and annotate PDFs in the wiki.",
    features: [
      "Highlight text, or capture a region of a page",
      "Quote a passage into a note beside the PDF",
      "Each annotation is a note you can search",
    ],
  },
  {
    slug: "tiddly-srs",
    name: "Flashcards",
    lead: "Review what you write with spaced repetition.",
    features: [
      "Make a card with “question :: answer” in any note",
      "Hide words in a sentence with cloze cards",
      "Group cards in decks and see what is due",
    ],
    preview: true,
  },
  {
    slug: "tiddly-dashboard",
    name: "Dashboards",
    lead: "Build a home page from tiles.",
    features: [
      "Tiles for today's tasks and recent notes",
      "Tiles from a filter, a note or a list of links",
      "Separate dashboards for separate projects",
    ],
  },
  {
    slug: "tiddly-org",
    name: "Org-mode",
    lead: "Give notes task states, priorities and dates.",
    features: [
      "Agenda and board views in the calendar",
      "Deadlines, scheduled dates and repeating tasks",
      "Opens Org documents",
    ],
    preview: true,
  },
  {
    slug: "tiddly-excalidraw",
    name: "Excalidraw",
    lead: "Draw diagrams and keep them as notes.",
    features: [
      "The Excalidraw editor, inside the wiki",
      "Show a drawing in any other note",
      "A shape library that every drawing shares",
    ],
  },
  {
    slug: "tiddly-cite",
    name: "Citations",
    lead: "Cite sources and build a bibliography.",
    features: [
      "Sources from Zotero, BibTeX and CSL-JSON",
      "Pandoc syntax, such as [@smith2024, p. 12]",
      "Formatted in the citation style you choose",
    ],
    preview: true,
  },
  {
    slug: "tiddly-workflows",
    name: "Workflows",
    lead: "Run actions on a schedule or when you save a note.",
    features: [
      "Run daily, at an interval, on save or by hand",
      "Several actions in order, in one workflow",
      "Turn each workflow on and off",
    ],
    preview: true,
  },
  {
    slug: "tiddly-workshop",
    name: "Workshop",
    lead: "Write your own plugins inside the app.",
    features: [
      "JSX with React and the Tiddly UI kit",
      "A preview that runs as you type",
      "A console with logs and errors",
    ],
    preview: true,
  },
  {
    slug: "tiddly-history",
    name: "Version history",
    lead: "Go back to an earlier version of a note.",
    features: ["Your saves, each with its time", "The changes between two versions", "Restore a version as a new save"],
  },
  {
    slug: "tiddly-docs",
    name: "Documents",
    lead: "Turn notes into a document to share.",
    features: [
      "Put sections from several notes in one document",
      "Export to PDF, Word, LaTeX and more",
      "Preview the document before you export it",
    ],
  },
  {
    slug: "tiddly-tree",
    name: "Trees",
    lead: "Plan a long text as a tree of cards.",
    features: ["Each column goes one level deeper", "Move and edit cards from the keyboard", "Each card is a note"],
    preview: true,
  },
  {
    slug: "tiddly-inbox",
    name: "Inbox",
    lead: "Collect notes now and sort them later.",
    features: ["Tag, archive or delete from the list", "Snooze a note until you need it", "A tile for your home page"],
  },
  {
    slug: "tiddly-reminders",
    name: "Reminders",
    lead: "Get a reminder about a note at the right time.",
    features: [
      "One-off reminders and repeating ones",
      "Presets such as This evening and Next week",
      "Listed with your deadlines in the calendar",
    ],
  },
  {
    slug: "tiddly-zettelkasten",
    name: "Zettelkasten",
    lead: "Grow short notes into linked ideas.",
    features: [
      "Fleeting, literature and permanent notes",
      "Move a note to its next stage in one click",
      "Open a random note to find new links",
    ],
  },
  {
    slug: "tiddly-bullets",
    name: "Bullets",
    lead: "Write an outline where each bullet is a note.",
    features: ["Link to any single bullet", "Fold the branches you do not need", "Check off bullets as you finish"],
  },
  {
    slug: "tiddly-all",
    name: "All tiddlers",
    lead: "Browse every note in the wiki.",
    features: ["Filter by title and by tag", "Expand a note without opening it", "See each note's tags in the list"],
  },
  {
    slug: "tiddly-tag-editor",
    name: "Tag editor",
    lead: "Change a note's tags in place.",
    features: ["Search the tags you have", "Create a tag as you type", "Nested tags, such as Research/Birds"],
  },
  {
    slug: "tiddly-trash",
    name: "Trash",
    lead: "Get deleted notes back.",
    features: [
      "Deleted notes stay until you empty it",
      "Restore one note or several",
      "Trees come back with their cards",
    ],
  },
  {
    slug: "tiddly-ui",
    name: "UI kit",
    lead: "Build plugins that look like the rest of Tiddly.",
    features: [
      "React and shadcn components in one module",
      "Buttons, fields, dialogs and more",
      "Follows the light and the dark theme",
    ],
  },
];
