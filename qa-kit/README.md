# QA kit

Working files of the Tiddly bugfix sessions of 26 December 2026. Not part of the product: never merge this folder.

`setup.sh [preview ids]` builds the app from origin/main and starts it once in Chromium with the real shell and the real
Rust core. `chaos-all/` holds the helpers (`lib.mjs` starts it, `actions.mjs` has ready steps, `invariants.mjs` checks a
wiki, `map.md` says what each stable plugin reads and writes). `slots/run.sh` runs one heavy command when there is room.
`slots/known.md` lists what is known already. `workflows/` has the scripts.

## Rules for every session

- The owner's words: "Do not merge anything without my explicit permission". Every pull request is a draft.
- One branch per fix, from origin/main, under 500 changed lines, mergeable alone. No change that nobody asked for. A failing
  test first, except for styling. Sonnet for subagents. Subagents run the tests; the session reads the diff.
- Everything that a user can put in a note must work in Markdown and in Markdown export, or become a close match.
- Security fixes go into normal public pull requests: the app has no users yet.
- Pull request text: a conventional commit title, one or two short lines on what changes for the user and why, then the bare
  link of the session. No headings, no emoji, no test report, no model names.
- A fix that changes the UI gets a before and after gallery: `npm run -s qa:gallery -- <folder> --title "..."`, a folder with a
  PNG and a JSON `{"name","expectations":[],"capturedAt"}` for each shot, then a private artifact.
- Test only what runs on this machine: nothing against tiddly.app, a supabase.co project or any other live service, and no real
  accounts, keys or tokens.
- Tests in Chromium say nothing about macOS (WebKit) or phones: say so.
- Do not touch pull requests that another session opened.
