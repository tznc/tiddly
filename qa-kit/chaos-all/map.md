# Touch map of the 18 stable built-in plugins

Source: `chaos-all/src` (origin/main e8fcca07 plus the six local branches). Read from the code; rows marked
"(bed)" were also seen in a run. `V/x` means `$:/plugins/tiddly-x`. Volatile state: `$:/temp/`, `$:/state/`.

## Per plugin

| Plugin | Fields and tags (R reads, W writes) | System tiddlers | Templates, widgets | Hooks, shortcuts, events, messages |
|---|---|---|---|---|
| editor | W `text`, `title`, `type`, `created`, `modified`; R `draft.of`; rename writes `draft.title` | R `$:/config/tiddly/MarkdownStorage`; W `$:/temp/tiddly-editor/unwritten/*`, `name-note`; rename rewrites `$:/TiddlyTrash` | `V/editor/{ViewTemplateBody,ViewTemplateTitle,EditTemplateBody,SourceNote}` through `$:/config/*TemplateBodyFilters`; hides core Edit button; `relinker` module | Tab, Shift+Tab (to title), Alt+F10, Mod+Z, `/` menu; `tiddly:save-now`; `tm-navigate`, `tm-close-tiddler`, `tm-tiddly-source` |
| bullets | RW `list`, `outline-collapsed`, done state, `title`, `tags`, `text` of every page in an outline | W `$:/TiddlyTrash` (removed bullets); R/W `$:/StoryList` | widget `tiddly-bullets-outline`, also an editor node | Enter, Tab, Shift+Tab, Alt+Up/Down, Mod+Enter, Mod+Backspace |
| tag-editor | RW `tags` of the draft | none | `$:/core/ui/EditTemplate/tags` (replaces core) | cmdk popover keys |
| ui | none | `V/ui/kit.js` (library) | `widget()` for third-party plugins | `tm-navigate` |
| calendar | tag `CalendarEvent`; RW `calendar-{uid,start,end,all-day,location,status,organizer,rrule,source}`, `text`, `type`; R org deadline fields | RW reminders store; `$:/temp/tiddly-calendar/new` | `tiddly-calendar-page`; tag `calendar-views` tabs; note type Event | `th-navigating` (redirects shadow views); events `tiddly-calendar:{changed,view-requested}`; bridge `calendar_open_url`, `calendar_export_ics_file`, `pick_ics_files`, `import_tiddler_files` |
| reminders | none on notes | RW `V/reminders/Store` (JSON) | RemindersView; toolbar "Remind me"; CalendarReminders | `th-navigating` (closes its view); `tiddly-reminders:changed`; `tm-auto-save-wiki` |
| journal | entry = date title, or journal tag + `created`; W `text`, `tags`, `type` | R `$:/config/NewJournal/{Title,Text,Tags}`; `$:/temp/tiddly-editor/unwritten/*`; deletes `$:/state/tiddly-ui/journal-mode` | `tiddly-journal-page` (also `tiddly-journal-manager`); transcludes `$:/core/ui/ViewTemplate/body`; old title `V/inbox/ui/JournalView` | `th-navigating` (redirects blank entries, closes view); 30 s timer, window focus; `tiddly-shell:navigate-open-solo`; `tm-new-tiddler` |
| inbox | RW **`tag`** (not `tags`), `inbox-snooze-until`; excludes `tags` agent-task, canvas, Dashboard, Reference | W `$:/TiddlyTrash`; `$:/StoryList` | InboxView, HomeWidget, toolbar Done/Snooze; `action-markdone`, `action-snoozeinbox` | `th-navigating`; document `mousedown` for the tag popover; `tm-auto-save-wiki` |
| dashboard | tag `$:/tags/Dashboard`; RW `pinned`, `tags`, page `text` (`<$tile>`); R `caption`, `tile-page`, `home-widget-priority` | RW `V/home/ui/HomeView`, `$:/DefaultTiddlers`, `$:/tags/HomeWidget(Hidden)`; R `$:/TiddlyTrash` | `tiddly-home-grid` tiles; transcludes any note | `th-navigating`; window pointer and key listeners while dragging; `$:/StoryList` change listener (start page, scroll to top) |
| all | R `tags`, `created`, `modified` | `$:/StoryList` | AllView | `th-navigating`; bridge `tw_get_tiddler` (writes the fetched note into the wiki) |
| cmdk | R `title`, `text` (drawings: their labels) | R `$:/StoryList`, `$tw.tiddlyCmdkCommands` | `tiddly-cmdk` | **Mod+K, Mod+N**, Escape on window; `tiddly-ui-cmdk-open`; bridge `semantic_search` |
| graph | none (Rust reads `tags` and links) | none | `tiddly-graph-*` | `tiddly-graph:select-node`; `tiddly-shell:navigate-open-solo`; bridge `graph_network`, `graph_node_detail` |
| zettelkasten | tag `Zettel`; RW `zettel-id`, `note-stage`, `zettel-source`, `tags` | `$:/StoryList` | view, HomeWidget, toolbar Convert / Note stage; `action-{newzettel,addtozettelkasten,cyclezetteltype,randomzettel}` | `th-navigating`; `tm-auto-save-wiki` |
| pdf | annotations: tags `[pdf title]` `pdf-annotation`; `pdf-{source,page,rects,quote,color,kind,snapshot,annotation-of,annotations-written}`; rewrites PDF `text`; literature note: `Zettel`, `note-stage`, `zettel-source`; appends quotes to a note's `text` | `$:/state/tiddly-pdf/{pane,target/*}`; R `$:/config/tiddly-pdf/write-back`; R `$:/TiddlyTrash` (snapshot GC) | viewer, Pane, AnnotationViewTemplate, QuoteTemplate; `action-pdf-open-beside` | wiki `change` listener deletes snapshots; Escape (region mode); `message` listener; bridge `pdf_sync_annotations`, `pdf_export_annotated` |
| docs | R note and what it transcludes | `$:/state/tiddly-docs/preview/*` | toolbar Export, Preview; ViewTemplate preview | bridge `docs_render`, `docs_export`, `docs_save_data`, `docs_formats` |
| history | R all fields; restore replaces the note | none (SQLite `tiddler_history` by wiki and title) | toolbar History | bridge `history_{list_versions,get_version,restore_version}`, then `tw_get_tiddler` into the wiki |
| trash | R every field; deletes and recreates notes and tree cards | RW `$:/TiddlyTrash`; `$:/StoryList` | TrashView, toolbar; `action-{movetotrash,restorefromtrash,deleteforeverfromtrash}` | `th-navigating`; `tm-auto-save-wiki`; `confirmInWiki` |
| excalidraw | type `application/vnd.excalidraw+json`; W `text` | RW `$:/config/tiddly-excalidraw/library` | view/edit templates, overlay, embeds (`{{Sketch}}`) | `tiddly:save-now`; wiki `change` listener; its own keys inside the overlay; bridge export |

Shell (not one of the 18, shares the page): `$:/temp/tiddly-shell/details`, Mod+Backslash (details panel),
sidebar badges and breadcrumbs that read the trash, reminders, inbox and calendar data, `tiddly:*` window messages.

## Collisions, most dangerous first

1. **`tag` against `tags`.** inbox reads and writes `tag`; every other plugin and the sidebar use `tags`. A tagged note
   is still in the inbox (bed: the badge counts all notes of the fixture), Done writes `tag: archive`, and the inbox tag
   popover lists `tags` names but saves them to `tag`, where no other plugin sees them.
2. **Rename (editor) against every plugin that stores a title.** The relinker fixes links in text only
   (`dontRenameInTags`, `dontRenameInLists`). Left pointing at the old title: bullets `list`, reminder `linkedTiddler`,
   `pdf-source` / `pdf-annotation-of` / annotation tag / annotation titles, `zettel-source`, `{{Title}}` embeds,
   dashboard tiles and start page, history (keyed by title).
3. **Trash against pdf.** Trashing a PDF leaves its annotations, snapshots and literature note pointing at nothing; a
   new or restored note that takes the title (`(from trash)` suffix) adopts or loses them.
4. **Trash against bullets and editor.** A page in an outline `list` can be trashed; the outline keeps the title, and a
   restore under a new title does not return to the outline. Removing a bullet trashes a page that may also be a journal
   entry, event or zettel.
5. **History restore against open editors and derived state.** Restore replaces the note under a mounted editor, drawing
   overlay or PDF viewer; a held-back keystroke or drawing flush can write over the restored version. It also brings
   back old `tags`, `zettel-id`, `calendar-*` and `tag` values. Trash and restore, or rename, splits a note's history.
6. **Three writers of `$:/TiddlyTrash`** (trash, inbox, bullets) plus editor rename; each reads, changes and writes the
   whole JSON. `parseStore` turns unreadable JSON into an empty store, so the next write discards every trashed note.
   The reminders store has the same shape (reminders, calendar, shell).
7. **`$:/StoryList` with eight `th-navigating` hooks** (all, inbox, trash, zettelkasten, reminders, dashboard, journal,
   calendar) that each close their own view or rewrite `navigateTo`, plus trash, inbox, zettelkasten and pdf writing the
   list. Order decides which view stays open.
8. **Global keys.** cmdk takes Mod+K and Mod+N on `window`, even with the focus in the editor (link shortcut), the
   drawing overlay, a dialog or an outline input. Escape is shared by cmdk, pdf region mode, dialogs, drag-tile and
   Excalidraw.
9. **Two editors of one note.** Journal page, story frame, dashboard transclusion, outline rows and PDF "beside" note can
   show one note at once; the editor, drawing and bullets each keep local state and write on blur or a debounce.
10. **A journal entry that is also something else.** Date title or journal tag makes it an entry; inbox, trash, zettel
    Convert, calendar tag and dashboard treat it as an ordinary note. Blank entries live only in `$:/temp/`, so a
    reminder, history or tag action on a blank day has no tiddler.
11. Excalidraw edits against `{{Sketch}}` embeds, dashboard tiles, docs export and preview.
12. Docs preview and export against widgets (outline, drawing, PDF quote) that need the live wiki.
13. Zettel tag from pdf literature notes and Convert; `zettel-id` is made to the second, so two can match.
14. Calendar header and reminders page share one store with separate React state, refreshed only by custom events.
15. All view `tw_get_tiddler` overwrites the in-wiki note with the disk copy, possibly before a pending save.
16. New… menu, cmdk and journal all create "today"; unwritten-note state is shared by editor and journal.
17. Tag editor works on a draft: an inbox, zettel or trash action on the same note while the draft is open is undone
    by Confirm, or leaves an orphan draft.
18. PDF snapshot GC depends on the trash store's JSON; an unreadable store makes it delete images it should keep.
