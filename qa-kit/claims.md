# Who builds what

One list for all sessions, kept by the main bugfix session. Check it before you start a fix.
Nobody takes work that another session holds. If a fix needs a file that someone else is changing, start from latest main or stack on their branch.

Put your own list in `results/<name>/claims.md` on your results branch and tell the main session. Say which findings you take and which shared files you change.

| Work | Session | Where the list is |
|---|---|---|
| The 79 decided fixes: editor, search, All, Trash, tags, Inbox, calendar, reminders | seven "Tiddly decisions" sessions | `qa-kit/decisions/items.json` here |
| About 100 findings: history, shared dialog/button/popover, dashboard, shell, then the rest of editor, calendar, reminders, Trash | Design review: editor, calendar, shell | `results/design-a/claims.md` on `claude/qa-results-design-a` |
| Outline, Zettelkasten, search rows and calendar pull requests #835 to #848 | Design review: capture, find, think, files | open pull requests |
| Drawings: every remaining finding, also `claude/ux-a-selected-drawing-stays-a-picture` | Drawing fixes | `qa-kit/workflows/drawing-fixes.js` here |
| Flashcards: 36 findings, branches `claude/srs-*` | Preview: Flashcards | its results branch |
| Web browser: 25 findings, branches `claude/browser-*` | Preview: Web browser | `results/browser/claims.md` on `claude/qa-results-browser` |
| Plugin workshop: 25 findings, branches `claude/workshop-*` | Preview: Plugin workshop | its results branch |
| Table cells, Markdown text that is saved damaged, Markdown links and pictures that name a note | main session | `claude/editor-table-line-breaks`, `claude/fix-markdown-editor-lost-text`, `claude/fix-markdown-note-links` |
| How notes open (focused, bottom, top); the lost first click on a Home tile | main session | `claude/note-viewing-style`, `claude/fix-home-tile-click` |

## Shared files where changes meet

- `tiddly-editor/Editor.tsx`, `Toolbar.tsx`, `insert-dialog.tsx`: many branches. Add a small extension in its own file and touch these by a line or two.
- `tiddly-editor/wikitext/inline.ts`, `parseWikitext.ts`, `serializeWikitext.ts`, `markdown-serialize.ts`, `link-relinker.ts`, `note-links.ts`: held by the main session until its three branches are open. Stack on them.
- `components/ui/dialog.tsx`, `button.tsx`, `popover.tsx`: held by Design review: editor, calendar, shell.
- Link clicks: where a web address opens is `src/wiki/plugins/lib/link-clicks.ts` (Preview: Web browser). Mod+click and the Open popover in the editor are `claude/decide-follow-links`. Links that name a note in Markdown are `claude/fix-markdown-note-links`. Links on shapes are the drawing session's.
- `tiddly-shell.tsx`: `claude/note-viewing-style` first.
- One Undo notice for the whole app: `claude/decide-undo-notice`. Do not make another.

## For every fix

One branch and one draft pull request, under 500 changed lines, from latest main. Before and after pictures in an artifact, with the options when there was a choice. Open the artifact and check that it shows pictures. A second agent that did not write the change tries to break it. No merges.
