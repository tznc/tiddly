# Decisions: build the recommended option of each undecided review item

The owner's words, 26 December 2026: "for all review issues that have not been decided yet, i want you to: create fixes (based
on recommendations) for everything around: editor, search, all, trash, tags, inbox, calendar; include options inside of the
artifact; produce before/after artifacts for each fix". The rules in ../README.md hold: draft pull requests only, never merge.

`items.json` has the items, `<area>.js` the workflow of one area, `gallery.mjs` builds the page of one fix.

## Steps for a session

1. Get the kit: `cd /home/user/tiddly && git fetch origin claude/loving-hopper-w31qde && mkdir -p /tmp/qa-kit && git archive FETCH_HEAD qa-kit | tar -x --strip-components=1 -C /tmp/qa-kit`. Then `bash /tmp/qa-kit/setup.sh` in the background.
2. Run the Workflow tool with `{scriptPath: "/tmp/qa-kit/decisions/<area>.js"}` once. Do not poll it. If it stops half way, resume it with
   its run id. An item that failed or was blocked: run the script again with `args: {"keys": ["<key>"]}`.
3. Items whose base is `claude/decide-undo-notice` need that branch on origin; the trash session builds it first.
4. While it runs, handle each item that is finished (its result is in the workflow's journal.jsonl); do not wait for the last one:
   - Read the whole diff and look at the pictures yourself. Something wrong: back to a Sonnet subagent.
   - Push the branch. Open a draft pull request with base `main`; if the item is stacked, base = the branch below it, and say
     "Merge #N first" in the text. Body: one or two short lines, then the bare link of your session.
   - Create the artifact: `publish_files` with gallery/index.html as index.html **and every PNG** under its own name, icon "gallery",
     title "<what changes>: options". Then open it with `read_artifact` and check that it lists the pictures. An empty page was a
     mistake made four times today.
   - Look at the checks when they are done; have a subagent repair what the change broke. When a parent pull request is merged, retarget
     its child to main and merge main into it (no force-push).
5. Send the coordinating session (`session_012MZ5aevxDw8mGKpBf83NUr`) a message after every 3 or 4 finished pull requests, and at the
   end: per fix the number, artifact link, option A in five words, review verdict. Also items that main already solved. At most 1,500
   characters a message.
6. Keep `results/decisions-<area>/results.json` on your own results branch: per key the pull request, artifact, verdict, open problems.
