export const meta = {
  name: 'data-loss-fixes',
  description: 'Fixes for lost and damaged notes from the release review, one branch each',
  phases: [
    { title: 'Build', detail: 'failing test first; two at a time', model: 'sonnet' },
    { title: 'Review', model: 'sonnet' },
    { title: 'Rework', detail: 'only for problems that block a merge', model: 'sonnet' },
  ],
}
const S = '/tmp/qa-kit'
const JOBS = [
 {
  "key": "data2",
  "branch": "claude/fix-same-title-files",
  "brief": "Opening a wiki can permanently delete a note that has the same title as another file. If one .md file and one .tid or .org file share a title, load assumes an interrupted format switch and removes the older one without comparing content. Two .tid files with one title (cloud conflicted copies) silently load whichever the unsorted directory walk returns last.\nProposed: Remove a leftover only when the content matches; otherwise move it to a conflicts folder and tell the user. Pick duplicates deterministically and show a warning. About 200 lines.\nFiles: src-tauri/src/app_core/mod.rs\nHow it was checked: Read resolve_format_switch_leftover and reload_native. Not run. Test: put Note.tid and a differing Note.md in tiddlers/, open, and check that both contents survive.\nIt was found by reading, not by running. A user's file must never be lost or changed without a trace: if a case is unclear, keep both versions."
 },
 {
  "key": "data3",
  "branch": "claude/fix-atomic-note-writes",
  "brief": "A crash or full disk during a save can leave a note empty or half written. .tid, PDF, drawing, vault and Logseq files are truncated and rewritten in place. Markdown and Org use temp-and-rename but never sync to disk.\nProposed: One helper for all note and sidecar writes: unique temp file in the same folder, sync_all, rename, keep permissions. About 150 lines.\nFiles: src-tauri/src/app_core/{vfs.rs,mod.rs,markdown.rs,obsidian.rs,logseq.rs,excalidraw.rs}\nHow it was checked: Read StdFs::write (std::fs::write), write_tid_file, write_pdf_with_meta, write_md_file and write_atomic. The Logseq and drawing writers rest on the reviewer's reading. Not tried on a full disk. Test with a failing writer: the old file must stay intact.\nIt was found by reading, not by running. A user's file must never be lost or changed without a trace: if a case is unclear, keep both versions."
 },
 {
  "key": "data4",
  "branch": "claude/fix-missing-folder-sync",
  "brief": "Renaming or unmounting the wiki folder looks like deleting every note, on all devices. The directory walk drops errors and returns nothing for a missing folder, so reload succeeds with fewer notes and each missing title is queued for sync as a delete. A .tid file with a BOM yields no title and counts the same way.\nProposed: Fail the reload when the root or tiddlers/ is missing or the walk errors, keep notes in memory and say so; never recreate the root on save; strip a BOM. About 200 lines.\nFiles: src-tauri/src/app_core/{vfs.rs,mod.rs,sync.rs}\nHow it was checked: Read walk_files, reload_native, reload_with_external_edits, record_edits and local::record_delete; no existence check or batch limit found. Not run. Test: open a linked wiki, rename its folder, rescan, expect an empty outbox.\nIt was found by reading, not by running. A user's file must never be lost or changed without a trace: if a case is unclear, keep both versions."
 },
 {
  "key": "data5",
  "branch": "claude/fix-unreadable-file-startup",
  "brief": "One unreadable file makes the desktop app quit at every launch. Reload uses '?' on each .tid, .md and PDF read, initialize passes that error on, and the Tauri setup hook fails. A non-UTF-8 or permission-denied file in the last wiki therefore stops the app, without naming the file. A damaged tiddly.db takes a similar route.\nProposed: Skip and list unreadable files without treating them as deleted; on an open failure start at onboarding with the path and error; set a corrupt database aside. About 250 lines.\nFiles: src-tauri/src/{app_core/mod.rs,lib.rs}\nHow it was checked: Followed read_tid_file, WikiStore::with_fs, AppCore::initialize and setup in code. Not run. Test: a Latin-1 .tid in the last wiki must still let the app start.\nIt was found by reading, not by running. A user's file must never be lost or changed without a trace: if a case is unclear, keep both versions."
 },
 {
  "key": "data6",
  "branch": "claude/fix-web-pdf-saves",
  "brief": "On tiddly.app, adding a PDF stops all further saving. The web wiki writes a PDF as raw bytes into its memory file system, but export_files reads every file as UTF-8 text. That call is outside the save try block, so no 'not saved' banner appears and every later save fails the same way.\nProposed: Encode binary files as base64 with a marker that from_files decodes, and send any export failure to the 'not-saved' path. About 100 lines.\nFiles: src-tauri/src/web.rs; src/web/core-host.ts\nHow it was checked: Read write_tiddler_file, write_pdf_with_meta, export_files, from_files and toSave. Not run in a browser; that a binary PDF is not valid UTF-8 is the assumption. Test: put a PDF with high bytes, then a text note, export and reload.\nIt was found by reading, not by running. A user's file must never be lost or changed without a trace: if a case is unclear, keep both versions."
 },
 {
  "key": "data7",
  "branch": "claude/fix-vault-frontmatter",
  "brief": "Saving a note from an Obsidian vault can destroy its properties. Frontmatter is parsed into strings and rebuilt on save. Invalid YAML drops the whole block; lists become multi-line strings, numbers and booleans become strings, and title, empty values, comments and order are lost. The welcome note promises full compatibility.\nProposed: Keep the original frontmatter text and change only changed keys; keep it verbatim when it does not parse. Add round-trip tests. Up to about 400 lines. Check Logseq properties in the same tests.\nFiles: src-tauri/src/app_core/obsidian.rs\nHow it was checked: Read read_md_file, write_md_file and yaml_scalar_to_string. Not run; Logseq not checked.\nIt was found by reading, not by running. A user's file must never be lost or changed without a trace: if a case is unclear, keep both versions."
 },
 {
  "key": "data8",
  "branch": "claude/fix-multiline-fields",
  "brief": "A field with a line break is cut short or corrupts the note after restart. Field values are written unescaped as 'name: value' header lines, and parsing splits at the first blank line. Imported TiddlyWiki JSON with multi-line fields looks right until reload.\nProposed: When a non-text field holds a newline, write a JSON tiddler file or escape reversibly, in all sidecar writers too. About 250 lines.\nFiles: src-tauri/src/app_core/{mod.rs,markdown.rs,excalidraw.rs}\nHow it was checked: Read write_tid_file and parse_tid_content; the sidecar writers in markdown and excalidraw are the reviewer's reading. Test a save and reload round trip with a field containing a blank line.\nIt was found by reading, not by running. A user's file must never be lost or changed without a trace: if a case is unclear, keep both versions."
 }
]
const rules = (j) => `Work only in the git worktree ${S}/wt/${j.key} (branch ${j.branch}, from origin/main; if it is not there, make it with git -C /home/user/tiddly worktree add -b ${j.branch} ${S}/wt/${j.key} origin/main). Never edit /home/user/tiddly or the other worktrees: other jobs use them. You may symlink node_modules and src-tauri/target from /home/user/tiddly, but never commit those links, and remove the target link when you finish. Do not push, open a PR, publish artifacts or post anywhere. Temporary files go in a new folder of your own under ${S}, not in the repo; delete only what you made, and stop only processes that you started. Smallest change that does the job, under 300 lines, with shadcn/ui parts and theme tokens of the repo; no unrelated edits. The machine has 4 cores: at most 2 workers, scripts of about a minute, and rerun a timed-out test file alone before you call it a failure. Report every command with its real result, and say plainly what you did not run or could not verify. No model names in commits. ${S}/chaos-all has helpers that start the real shell with the Rust core in Chromium: copy what you need, write nothing there.`
const build = (j) => `${j.brief}
Confirm the problem in the app first. Test first where behaviour changes: see each test fail for the right reason, then fix the cause. Then run the tests of the files and plugins you touched, bundler tests, type check, build:wiki, lint and format checks for the touched files, and at the end the whole unit suite in its 2 shards, one after the other. Update a page in web/docs only if it describes what you changed.
No screenshots unless something visible changes.
Leave one commit with a conventional commit message.`
const SCHEMA = { type: 'object', required: ['verdict', 'findings', 'checked'], properties: {
  verdict: { type: 'string', enum: ['pass', 'needs_changes'] }, checked: { type: 'string', description: 'What you ran, with results' },
  findings: { type: 'array', items: { type: 'object', required: ['file', 'problem', 'evidence', 'severity'], properties: { file: { type: 'string' }, problem: { type: 'string' }, evidence: { type: 'string', description: 'Exact steps and result, here and on origin/main' }, severity: { type: 'string', enum: ['blocks_merge', 'minor'] } } } },
} }
const run = async (j) => {
  const report = await agent(`${rules(j)}\n\n${build(j)}`, { label: `build:${j.key}`, phase: 'Build', model: 'sonnet' })
  const review = await agent(`${rules(j)}
You are reviewing: do not edit tracked files or commit; delete your throwaway tests. Review git diff origin/main...${j.branch} and try to break it in the running app, at desktop and phone width, with mouse and keyboard, and with odd titles and tags. Check that the tests fail without the change, and open the screenshots. Compare every problem with origin/main. Use blocks_merge only for lost data, a broken task, or a problem that a user will plausibly meet; needs_changes only with such a finding.
Brief:\n${j.brief}\n\nThe author's report, which you must not trust without checking:\n${report}`, { label: `review:${j.key}`, phase: 'Review', model: 'sonnet', schema: SCHEMA })
  const open = (review?.findings ?? []).filter((f) => f.severity === 'blocks_merge')
  const rework = open.length ? await agent(`${rules(j)}\n\nThe change is committed. A reviewer found the problems below. Reproduce each with a failing test first, fix the real ones at their cause, say why for any you reject, rerun every check in the brief, retake the screenshots if the look changed, and keep one commit.\nBrief:\n${build(j)}\n\nReport so far:\n${report}\n\nFindings:\n${JSON.stringify(open, null, 1)}`, { label: `rework:${j.key}`, phase: 'Rework', model: 'sonnet' }) : null
  return { key: j.key, branch: j.branch, report, review, rework }
}
// args.keys picks the jobs of this run, in order; two at a time.
const queue = JOBS.filter((j) => !args?.keys || args.keys.includes(j.key))
const out = []
const lane = async () => { for (let j = queue.shift(); j; j = queue.shift()) out.push(await run(j).catch((e) => ({ key: j.key, branch: j.branch, failed: String(e) }))) }
await parallel([lane, lane])
return { results: out }