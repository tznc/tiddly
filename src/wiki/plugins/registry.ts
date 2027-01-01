/**
 * First-party plugins shipped in the wiki build. The build folds each one into a JSON
 * plugin pack (titled by `pluginTitle`) so TiddlyWiki can disable it, and the Settings
 * dialog lists them. Pure data: imported by both the Vite plugin (Node) and the React shell.
 */
export interface FirstPartyPlugin {
  slug: string;
  name: string;
  description: string;
  /** Earlier slug. Tiddlers still titled `$:/plugins/<formerSlug>/…` go into this plugin's pack. */
  formerSlug?: string;
}

export const FIRST_PARTY_PLUGINS: FirstPartyPlugin[] = [
  {
    slug: "tiddly-dashboard",
    formerSlug: "tiddly-home",
    name: "Dashboards",
    description: "Home page and its tiles.",
  },
  { slug: "tiddly-editor", name: "Editor", description: "Rich text editor for tiddlers." },
  {
    slug: "tiddly-ai",
    name: "AI Agents",
    description: "AI actions on tiddlers, and the agent board when Boards is on too.",
  },
  { slug: "tiddly-all", name: "All tiddlers", description: "List of every tiddler in the wiki." },
  { slug: "tiddly-board", name: "Boards", description: "Kanban boards that organize your notes in columns." },
  { slug: "tiddly-bullets", name: "Bullets", description: "Outline editing for bullet lists." },
  {
    slug: "tiddly-browser",
    name: "Web browser",
    description: "Open web pages beside your notes, and quote, link or clip them.",
  },
  { slug: "tiddly-canvas", name: "Canvas", description: "Canvas of tiddlers beside the story river." },
  { slug: "tiddly-calendar", name: "Calendar", description: "Calendar view and .ics import." },
  { slug: "tiddly-cite", name: "Citations", description: "Pandoc citations from BibTeX, CSL-JSON and Zotero." },
  { slug: "tiddly-excalidraw", name: "Excalidraw", description: "Excalidraw drawings in tiddlers." },
  { slug: "tiddly-cmdk", name: "Command palette", description: "Keyboard command palette and quick search." },
  {
    slug: "tiddly-docs",
    name: "Documents",
    description: "Export tiddlers and documents as PDF, Word, LaTeX and more.",
  },
  { slug: "tiddly-graph", name: "Graph", description: "Graph of links between tiddlers." },
  { slug: "tiddly-history", name: "Version history", description: "Browse and restore earlier versions of a tiddler." },
  { slug: "tiddly-inbox", name: "Inbox", description: "Inbox and snooze." },
  { slug: "tiddly-journal", name: "Journal", description: "A page with one entry for each day." },
  { slug: "tiddly-org", name: "Org-mode", description: "Org-style task states, priorities and repeating dates." },
  { slug: "tiddly-pdf", name: "PDF", description: "View and annotate PDFs." },
  { slug: "tiddly-reminders", name: "Reminders", description: "Reminders on tiddlers." },
  { slug: "tiddly-srs", name: "Flashcards", description: "Spaced-repetition review and cloze cards." },
  { slug: "tiddly-tag-editor", name: "Tag editor", description: "Inline tag editing." },
  { slug: "tiddly-trash", name: "Trash", description: "Move tiddlers to trash and restore them." },
  { slug: "tiddly-tree", name: "Trees", description: "Tree view of tiddler hierarchies." },
  {
    slug: "tiddly-ui",
    name: "UI kit",
    description: "React components for plugin interfaces. Plugins from the Workshop need it.",
  },
  { slug: "tiddly-workflows", name: "Workflows", description: "Scheduled and on-save workflows." },
  { slug: "tiddly-workshop", name: "Workshop", description: "Write, preview and debug your own plugins in JSX." },
  { slug: "tiddly-zettelkasten", name: "Zettelkasten", description: "Zettelkasten notes and views." },
];

/**
 * The pack `tiddly-graph` is titled `$:/plugins/tiddly-app-graph`, in the namespace that no other
 * plugin can use. The tiddlers inside it keep `$:/plugins/tiddly-graph/…`, because saved wikis and
 * users' plugins refer to them.
 */
export const pluginTitle = (slug: string): string => `$:/plugins/${slug.replace(/^tiddly-/, "tiddly-app-")}`;
