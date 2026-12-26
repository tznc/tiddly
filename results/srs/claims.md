# Flashcards: what this session builds

36 findings, high and medium. Details in results.json. Stacks are in order, left to right.

- `claude/srs-*`: card-markers, card-lookalikes, marker-write, outline-cards, cloze-siblings (cards.ts, wiki-cards.ts, deck.ts)
- review-render, card-look, review-keys, review-states (review-ui.tsx, anki-review.tsx, cloze.ts, index.tsx)
- apkg-safety, apkg-reimport, apkg-text, apkg-reverse, apkg-entry (src-tauri app_core/apkg.rs and mod.rs, TiddlerImportDropzone.tsx, deck-bar.tsx)
- cloze-everywhere, cloze-links (vite-plugin-tiddlywiki.ts, src/publish/site.ts, cloze-rule.ts)
- decks, home-anki (deck-bar.tsx, home-tile.tsx)
- day-and-scan (srs-core.ts, one line in template-src/tiddly-shell.tsx)
- Last, stacked on `claude/editor-table-line-breaks`: editor-lines (paragraph line breaks in parseWikitext.ts and serializeWikitext.ts), editor-marker (hide the srs comment in the editor)
