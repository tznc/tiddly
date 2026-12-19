// Group symbols by their owning section so the catalog can link directly to each definition.
export const entries: [name: string, slug: string, sections: Record<string, string[]>][] = [
  ["Agents", "tiddly-ai", {
    "board-contributions": ["board-top", "board-columns"],
    "task-data": ["$:/tags/AgentTask", "agent-labels"],
  }],
  ["All tiddlers", "tiddly-all", {
    "tiddly-all-manager": ["tiddly-all-manager"],
  }],
  ["Bullets", "tiddly-bullets", {
    "tiddly-bullets-outline": ["tiddly-bullets-outline"],
    "stored-fields": ["outline-parent", "outline-done", "outline-collapsed"],
  }],
  ["Calendar", "tiddly-calendar", {
    "calendar-views": ["calendar-views"],
    "event-fields": ["tiddly-calendar-page", "CalendarEvent", "calendar-start", "calendar-end"],
  }],
  ["Canvas", "tiddly-canvas", {
    "layout-and-links": ["$:/tags/Canvas"],
    "tiddly-canvas-pane": ["tiddly-canvas-pane"],
  }],
  ["Citations", "tiddly-cite", {
    "tiddly-cite": ["tiddly-cite"],
    "tiddly-bibliography": ["tiddly-bibliography", "$:/tags/Reference"],
  }],
  ["Collaboration", "tiddly-collab", {
    "runtime-widgets": ["tiddly-collab-share", "tiddly-collab-presence", "tiddly-collab-editing"],
  }],
  ["Command palette", "tiddly-cmdk", {
    "command-records": ["tiddly-cmdk", "tiddlyCmdkCommands"],
  }],
  ["Documents", "tiddly-docs", {
    "widgets": ["tiddly-docs-preview", "tiddly-docs-export-button"],
  }],
  ["Drawings", "tiddly-excalidraw", {
    "excalidraw": ["excalidraw"],
    "drawing-data": ["application/vnd.excalidraw+json"],
  }],
  ["Editor", "tiddly-editor", {
    "widgets": ["tiddly-editor", "tiddly-title-editor"],
    "storage": ["tiddly-save-transform"],
  }],
  ["Flashcards", "tiddly-srs", {
    "card-sources": ["flashcard"],
    "identity-and-review": ["tiddly-srs-review", "tiddly-srs-home", "srs-id"],
  }],
  ["Graph", "tiddly-graph", {
    "graph-view": ["tiddly-graph-manager", "tiddly-graph-page"],
  }],
  ["Home", "tiddly-home", {
    "card-fields": ["$:/tags/HomeWidget"],
    "grid-widgets": ["tiddly-home-grid", "tiddly-notes-home-widget"],
  }],
  ["Inbox", "tiddly-inbox", {
    "action-markdone": ["action-markdone"],
    "action-snoozeinbox": ["action-snoozeinbox"],
    "views": ["tiddly-inbox-manager", "tiddly-inbox-home-widget", "inbox-top", "inbox-bottom"],
  }],
  ["Markdown", "tiddlywiki-markdown", {
    "rendering": ["renderWikiText", "renderWikiTextPragma"],
    "example": ["text/x-markdown"],
  }],
  ["Org macros", "tiddly-org-macros", {
    "library": ["$:/tags/Macro/Org"],
    "widget-interface": ["org-macro", "org-macro-value"],
  }],
  ["PDF", "tiddly-pdf", {
    "tiddly-pdf-viewer": ["tiddly-pdf-viewer"],
    "action-pdf-open-beside": ["action-pdf-open-beside"],
    "persistence": ["pdf-annotation"],
  }],
  ["Reminders", "tiddly-reminders", {
    "action-createreminder": ["action-createreminder"],
    "manager-and-storage": ["tiddly-reminders-manager"],
  }],
  ["Tag editor", "tiddly-tag-editor", {
    "tiddly-tag-editor": ["tiddly-tag-editor"],
  }],
  ["Tasks", "tiddly-org", {
    "action-settodo": ["action-settodo"],
    "action-cyclepriority": ["action-cyclepriority"],
    "org-cookie": ["org-cookie"],
    "other-widgets": ["tiddly-org-agenda", "tiddly-org-today", "org-source-editor"],
  }],
  ["Trash", "tiddly-trash", {
    "targets": ["action-movetotrash", "action-restorefromtrash", "action-deleteforeverfromtrash"],
    "manager": ["tiddly-trash-manager"],
  }],
  ["Trees", "tiddly-tree", {
    "structure": ["tiddly-tree-page", "tree-root", "tree-parent", "tree-order", "$:/tags/TreeRoot"],
  }],
  ["Version history", "tiddly-history", {
    "tiddly-history-button": ["tiddly-history-button"],
  }],
  ["Workflows", "tiddly-workflows", {
    "definition": ["tiddly-workflows-page", "$:/tags/Workflow", "workflow-trigger", "workflow-enabled"],
  }],
  ["Zettelkasten", "tiddly-zettelkasten", {
    "action-widgets": ["action-newzettel", "action-addtozettelkasten", "action-cyclezetteltype", "action-randomzettel"],
    "views": ["tiddly-zettelkasten-manager", "tiddly-zettelkasten-home-widget"],
  }],
];
