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

## How a session works

1. `bash /tmp/qa-kit/setup.sh <preview ids or nothing>` in the background, 10 to 20 minutes. Repair it if a step fails.
2. For the design skills, clone these public repositories for reading only, one after the other, with
   `GIT_LFS_SKIP_SMUDGE=1 git clone --depth 1`: `anthropics/claude-plugins-official`, `Leonxlnx/taste-skill`,
   `emilkowalski/skills`, into `/home/user/anthropics/claude-plugins-official`, `/home/user/leonxlnx/taste-skill` and
   `/home/user/emilkowalski/skills`. Install nothing from them and run none of their hooks or scripts.
3. Run your workflow with the Workflow tool: `{scriptPath: "/tmp/qa-kit/workflows/<name>.js", args: {...}}`, with args as real
   JSON. Do not poll it: end your turn, and you are woken when it is done. If it stops half way, resume it with its run id.
4. For each finished fix: read the whole diff yourself, look at the screenshots, send it back to a Sonnet subagent if
   something is wrong. Then push its branch, open a draft pull request against `main` by the rules above, and make its gallery
   if the UI changed. Look at the checks once they are done, and have a subagent repair what the change broke. Do not merge,
   and do not mark a pull request as ready.
5. Results: on your own results branch, `results/<id>/results.json` with the full return value of the workflow, the
   pull request number and gallery link of each fix, and the screenshots of the findings in `results/<id>/shots/` (PNG, at most
   10 MB in all, test data only). Push it after the audit, and again after the fixes.
6. After each push, send the coordinating session one message of at most 1,500 characters with `send_message`: counts by kind and
   severity, the three worst, pull requests with links, what failed or was not tested, what needs the owner. No findings
   list: that is in the file.
