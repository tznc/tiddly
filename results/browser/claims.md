# Web browser preview: claims

Session: Web browser preview (branch claude/qa-results-browser). Takes all 25 high and medium findings in results.json.

| Branch | Findings |
|---|---|
| claude/browser-note-writes (replaces claude/browser-browser-note-writes) | quote destroys a drawing; page writes into a note |
| claude/browser-note-links (replaces claude/browser-browser-note-links) | dead web links |
| claude/browser-quote-markup | share wikitext injection; """; Markdown read-only; '!!' title |
| claude/browser-titles | emoji cuts; 'constructor' titles |
| claude/browser-places | brackets; #/ routes; multi-line quote |
| claude/browser-pane-state | phone note view; loading; wrong target after Back; mode after route change |
| claude/browser-address | user part; long host |
| claude/browser-clips | pinch zoom; clip without text |
| claude/browser-code-quotes | code indentation |
| claude/browser-org-images | Org images, export |
| claude/browser-org-clips (on claude/org-view) | Org images, preview |
| claude/browser-layout | landscape phone |
| claude/browser-pdf-beside (on claude/canvas-layout) | PDF beside browser |
| claude/browser-ref-click (on claude/browser-note-links) | dead reference click |

## Shared files outside tiddly-browser

- `src/Wiki.tsx` (web links in notes), `src/wiki/plugins/lib/link-clicks.ts` (new)
- `src/wiki/plugins/tiddly-org/`, `src/wiki/plugins/tiddly-docs/assemble.ts`, `src-tauri/src/docs.rs`, `src/lib/api.ts` (Org images)
- The browser styles tiddler (layout)
- Not touched: shared dialog, button, popover, search, Rust storage
