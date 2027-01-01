import { pluginTitle } from "../../../../src/wiki/plugins/registry.ts";

// Group symbols by their owning section so the catalog can link directly to each definition.
export const entries: [name: string, slug: string, sections: Record<string, string[]>][] = [
  [
    "AI Agents",
    "tiddly-ai",
    {
      "board-contributions": ["board-top", "board-columns"],
      "shell-widgets": ["tiddly-agent-board", "tiddly-agent-dock", "tiddly-ai-actions"],
      "task-data": ["$:/tags/AgentTask", "agent-labels"],
    },
  ],
  [
    "All tiddlers",
    "tiddly-all",
    {
      "tiddly-all-manager": ["tiddly-all-manager"],
    },
  ],
  [
    "Boards",
    "tiddly-board",
    {
      "board-text": ["$:/tags/Board"],
      "tiddly-board-widget": ["tiddly-board"],
    },
  ],
  [
    "Bullets",
    "tiddly-bullets",
    {
      "tiddly-bullets-outline": ["tiddly-bullets-outline"],
      "stored-fields": ["outline-parent", "outline-done", "outline-collapsed"],
    },
  ],
  [
    "Calendar",
    "tiddly-calendar",
    {
      "calendar-views": ["calendar-views"],
      "event-fields": [
        "tiddly-calendar-page",
        "CalendarEvent",
        "calendar-start",
        "calendar-end",
        "calendar-all-day",
        "calendar-uid",
        "calendar-source",
        "calendar-rrule",
        "calendar-status",
        "calendar-location",
        "calendar-organizer",
      ],
    },
  ],
  [
    "Web browser",
    "tiddly-browser",
    {
      references: ["web-source"],
      "tiddly-browser-pane": ["tiddly-browser-pane"],
    },
  ],
  [
    "Canvas",
    "tiddly-canvas",
    {
      "layout-and-links": ["$:/tags/Canvas", "tiddly-canvas-links"],
      "tiddly-canvas-pane": ["tiddly-canvas-pane"],
    },
  ],
  [
    "Citations",
    "tiddly-cite",
    {
      "check-the-offline-bibliography": ["cite-authors", "cite-year"],
      "tiddly-cite": ["tiddly-cite"],
      "tiddly-bibliography": ["tiddly-bibliography", "bibliography", "$:/tags/Reference", "cite-entry"],
    },
  ],
  [
    "Collaboration",
    "tiddly-collab",
    {
      "runtime-widgets": ["tiddly-collab-share", "tiddly-collab-presence", "tiddly-collab-editing"],
    },
  ],
  [
    "Command palette",
    "tiddly-cmdk",
    {
      "command-records": ["tiddly-cmdk", "tiddlyCmdkCommands"],
    },
  ],
  [
    "Documents",
    "tiddly-docs",
    {
      "set-export-metadata": ["doc-title", "doc-authors"],
      widgets: ["tiddly-docs-preview", "tiddly-docs-export-button"],
    },
  ],
  [
    "Excalidraw",
    "tiddly-excalidraw",
    {
      "excalidraw-widget": ["excalidraw"],
      "drawing-data": ["application/vnd.excalidraw+json", "$:/config/tiddly-excalidraw/library"],
    },
  ],
  [
    "Editor",
    "tiddly-editor",
    {
      widgets: ["tiddly-editor", "tiddly-title-editor"],
      storage: ["tiddly-save-transform", "MarkdownStorage"],
    },
  ],
  [
    "Flashcards",
    "tiddly-srs",
    {
      "card-sources": ["flashcard"],
      "identity-and-review": ["tiddly-srs-review", "tiddly-srs-home", "srs-id"],
    },
  ],
  [
    "Graph",
    "tiddly-graph",
    {
      "graph-view": ["tiddly-graph-manager", "tiddly-graph-page"],
    },
  ],
  [
    "Dashboards",
    "tiddly-dashboard",
    {
      "card-fields": ["$:/tags/HomeWidget", "$:/tags/HomeWidgetHidden", "home-widget-priority", "tile-page"],
      "grid-widgets": ["tiddly-dashboard", "tiddly-home-grid", "tiddly-notes-home-widget"],
    },
  ],
  [
    "Inbox",
    "tiddly-inbox",
    {
      "action-markdone": ["action-markdone", "inbox-snooze-until"],
      "action-snoozeinbox": ["action-snoozeinbox"],
      views: ["tiddly-inbox-manager", "tiddly-inbox-home-widget", "inbox-top", "inbox-bottom"],
    },
  ],
  [
    "Journal",
    "tiddly-journal",
    {
      views: ["tiddly-journal-page", "tiddly-journal-manager"],
      "entry-titles": ["$:/config/NewJournal/Title", "$:/config/NewJournal/Tags", "$:/config/NewJournal/Text"],
    },
  ],
  [
    "Markdown",
    "tiddlywiki-markdown",
    {
      rendering: ["renderWikiText", "renderWikiTextPragma"],
      example: ["text/x-markdown"],
    },
  ],
  [
    "Org macros",
    "tiddly-org-macros",
    {
      library: ["$:/tags/Macro/Org"],
      "widget-interface": ["org-macro", "org-macro-value"],
    },
  ],
  [
    "PDF",
    "tiddly-pdf",
    {
      "query-annotation-records": ["pdf-source", "pdf-page", "pdf-rects", "pdf-quote", "pdf-kind", "pdf-snapshot"],
      "tiddly-pdf-viewer": ["tiddly-pdf-viewer"],
      "action-pdf-open-beside": ["action-pdf-open-beside"],
      persistence: ["pdf-annotation"],
    },
  ],
  [
    "Reminders",
    "tiddly-reminders",
    {
      "action-createreminder": ["action-createreminder"],
      "manager-and-storage": ["tiddly-reminders-manager"],
    },
  ],
  [
    "Tag editor",
    "tiddly-tag-editor",
    {
      "tiddly-tag-editor": ["tiddly-tag-editor"],
    },
  ],
  [
    "Org-mode",
    "tiddly-org",
    {
      "action-settodo": ["action-settodo", "scheduled", "deadline", "closed", "last-repeat"],
      "action-cyclepriority": ["action-cyclepriority"],
      "org-cookie": ["org-cookie"],
      "other-widgets": ["tiddly-org-agenda", "tiddly-org-today", "org-source-editor"],
    },
  ],
  [
    "Trash",
    "tiddly-trash",
    {
      targets: ["action-movetotrash", "action-restorefromtrash", "action-deleteforeverfromtrash"],
      manager: ["tiddly-trash-manager"],
    },
  ],
  [
    "UI kit",
    "tiddly-ui",
    {
      library: ["$:/plugins/tiddly-app-ui/kit.js", "mount"],
    },
  ],
  [
    "Trees",
    "tiddly-tree",
    {
      structure: ["tree-root", "tree-parent", "tree-order", "$:/tags/TreeRoot"],
    },
  ],
  [
    "Version history",
    "tiddly-history",
    {
      "tiddly-history-button": ["tiddly-history-button"],
    },
  ],
  [
    "Workflows",
    "tiddly-workflows",
    {
      "action-objects": ["workflow-last-run", "workflow-last-status", "workflow-last-message"],
      definition: [
        "tiddly-workflows-page",
        "$:/tags/Workflow",
        "workflow-trigger",
        "workflow-enabled",
        "workflow-onsave-filter",
        "workflow-interval-minutes",
        "workflow-daily-time",
      ],
    },
  ],
  [
    "Workshop",
    "tiddly-workshop",
    {
      "write-a-plugin": ["tiddly-workshop"],
      "what-your-component-gets": ["wiki", "assets"],
    },
  ],
  [
    "Zettelkasten",
    "tiddly-zettelkasten",
    {
      "action-widgets": [
        "action-newzettel",
        "action-addtozettelkasten",
        "action-cyclezetteltype",
        "action-randomzettel",
        "note-stage",
        "zettel-id",
        "zettel-source",
      ],
      views: ["tiddly-zettelkasten-manager", "tiddly-zettelkasten-home-widget"],
    },
  ],
];

export const shared: typeof entries = [
  [
    "Shell",
    "shell",
    {
      "shell-widgets": ["tiddly-header", "tiddly-river-header", "tiddly-sidebar", "tiddly-inspector"],
      "story-and-history": ["$:/StoryList", "$:/HistoryList"],
    },
  ],
  [
    "UI anchors",
    "anchors",
    {
      "anchor-names": ["sidebar-nav", "sidebar-footer", "header-actions"],
    },
  ],
  [
    "Messages",
    "data-and-events",
    {
      messages: ["tm-navigate", "tm-close-tiddler", "tm-auto-save-wiki"],
    },
  ],
  [
    "Modules",
    "modules",
    {
      "boot-and-validation": ["startup", "synchronous", "before", "after"],
    },
  ],
  [
    "Agent tools",
    "agent-tools",
    {
      "inspect-and-edit": ["plugin_guide", "plugin_list", "plugin_read", "plugin_write", "plugin_validate"],
      "preview-and-approval": [
        "plugin_preview",
        "plugin_request_enable",
        "plugin_disable",
        "plugin_history",
        "plugin_revert",
        "plugin_export",
        "registry_search",
        "registry_install",
        "plugin_publish",
      ],
    },
  ],
];

export function packTitle(slug: string) {
  return slug === "tiddlywiki-markdown" ? "$:/plugins/tiddlywiki/markdown" : pluginTitle(slug);
}
