# Claimed by the Citations session (26 December 2026)

All high and medium findings of results/cite/results.json, on branches claude/cite-*, except the ones left to design-a.

| Branch (stacks left to right) | Findings |
|---|---|
| cite-picker-text, cite-picker-menu, cite-picker-list | text rewritten or deleted by the menu, second source, Enter while searching, no menu after a word, '[@moe]:' line, no-match turns Zotero on, library hidden by Zotero, many authors, identical rows, hidden actions |
| cite-library-files, cite-library-data, cite-zotero-requests | bad entry, BOM, BetterBibTeX JSON, URI ids, RIS ids, dates, maths, slow Zotero |
| cite-safe-html, cite-source-page | link replaces the wiki, library text as wikitext, list styles, journal list, source page, PDF list by keyboard |
| cite-parser | accents, e-mail, /@name, citations in code |
| cite-reference-notes, cite-private-fields | @key note tags, trashed source note, private fields |
| cite-off-and-refresh, cite-problem-messages | off state, stale chips, raw keys flash, unreadable style, moved library |
| cite-settings, cite-export, cite-web-hide | settings dialog, formatted citations in exports, hidden on web |

Left to design-a: editor-25 26 32 47 43 50 (menu closes on outside click, on screen, listbox roles, scroll, Zotero errors, missing-source chip).

Shared files: tiddly-editor/citation-picker.ts and citation-chips.ts (with design-a: conflicts likely, narrow diffs),
tiddly-docs/assemble.ts and src-tauri/src/docs.rs (export), src-tauri/src/lib.rs (Zotero), src/lib/feature-flags.ts (web).
