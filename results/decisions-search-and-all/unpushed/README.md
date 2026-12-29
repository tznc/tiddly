# Unpushed branches

`unpushed-branches.bundle` holds four branches. Read them with `git fetch unpushed-branches.bundle '<branch>:<branch>'` after fetching `main` and `claude/cite-export`.

- `local-cite-base`: #1135 merged with main at f7efef30. Tested. Needs the user's OK before a push to `claude/cite-export`.
- `claude/fix-export-cite-code`: bug fixes on top of it. Tested.
- `claude/chore-weavon-upgrade`: Weavon 0.3.1 to 0.3.3. It does not fix pictures in PDF tables.
- `claude/fix-export-table-pictures`: not ready. Table pictures get a readable size, but tall rows run off the page, because Weavon breaks a row by its lines of text unless the document came from a Word file.
