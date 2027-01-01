/** The pictures in the home page's hero, in order. */
export const HERO_SHOTS: {
  slug: string;
  name: string;
  alt: string;
  /** Off until the user turns it on in Settings, under Plugins. */
  preview?: true;
}[] = [
  {
    slug: "agents",
    name: "AI agents",
    alt: "An agent has read three journal notes and written a summary note with follow-ups",
    preview: true,
  },
  {
    slug: "workshop",
    name: "Plugin workshop",
    alt: "The JSX of a Reading progress plugin beside its live preview",
    preview: true,
  },
  { slug: "excalidraw", name: "Excalidraw", alt: "A note that holds a hand-drawn flowchart" },
  {
    slug: "tags",
    name: "Hierarchical tags and boards",
    alt: "A tree of nested tags, such as Research/Language, beside a board of notes in three columns",
    preview: true,
  },
  { slug: "canvas", name: "Canvas", alt: "Linked notes laid out as cards on a canvas", preview: true },
  { slug: "graph", name: "Graph", alt: "A map of notes with their links and tags" },
  { slug: "trees", name: "Trees", alt: "The outline of a talk as a tree of cards, three levels deep", preview: true },
  { slug: "agenda", name: "Org agenda", alt: "A week of tasks with states, priorities and deadlines", preview: true },
  {
    slug: "browser",
    name: "Web browser",
    alt: "A web page open beside a note that quotes one of its sentences",
    preview: true,
  },
  {
    slug: "citations",
    name: "Citations",
    alt: "A note with formatted citations and the bibliography they make",
    preview: true,
  },
];
