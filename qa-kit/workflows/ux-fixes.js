export const meta = {
  name: 'ux-fixes',
  description: 'UX fixes that need no decision, one branch each',
  phases: [
    { title: 'Build', detail: 'failing test first; two at a time', model: 'sonnet' },
    { title: 'Review', model: 'sonnet' },
    { title: 'Rework', detail: 'only for problems that block a merge', model: 'sonnet' },
  ],
}
const S = '/tmp/qa-kit'
const JOBS = [
 {
  "key": "ux7",
  "branch": "claude/ux-text-actions-look-like-buttons",
  "brief": "style: text actions look like buttons\nProblem: tc-btn has no style in this theme, so Trash actions, Zettelkasten actions and views, and the Inbox tag popover read as sentences. All-page tag chips and 'Open' are ghost buttons. One cause, one form (design/README: one filled button, one secondary style).\nChange: Scoped CSS for .tc-btn inside these three widgets: bordered, like the default Button. Selected view filled and driven by aria-selected. 'Delete forever' and 'Empty trash' in the destructive colour. All page: chips use the default variant, the chosen one filled with aria-pressed, a 'Tags:' label and 'Clear filters'; 'Open' is a default Button. Rule to keep: ghost is for icon buttons only.\nFiles: src/wiki/template-src/themes/tiddly-theme/tiddlers/base.css; tiddly-trash/index.ts; tiddly-zettelkasten/index.ts; tiddly-all/all-view.tsx"
 },
 {
  "key": "ux8",
  "branch": "claude/ux-show-each-tag-under-a-title",
  "brief": "style(tags): show each tag under a title as a chip\nProblem: Three tags print as 'familyhometravel'. .tc-tag-label is styled only in the TiddlyWiki look. The open subtitle-spacing branch covers author and date, not tags.\nChange: In the base theme give .tc-tag-label padding, the secondary background, rounded corners, a 4 px gap and a pointer cursor.\nFiles: src/wiki/template-src/themes/tiddly-theme/tiddlers/base.css"
 },
 {
  "key": "ux9",
  "branch": "claude/ux-list-every-block-in-the-slash",
  "brief": "fix(editor): list every block in the slash menu\nProblem: .slice(0, 12) hides Outline, Table, Embed and Drawing until their name is typed.\nChange: Remove the cap (the menu scrolls) and put 'Outline' after 'Task List'.\nFiles: src/wiki/plugins/tiddly-editor/Editor.tsx:271,404"
 },
 {
  "key": "ux10",
  "branch": "claude/ux-show-every-chosen-tag-new-ones",
  "brief": "fix(tag-editor): show every chosen tag, new ones included\nProblem: A newly created tag shows no chip because chips come from the old option list. Beyond three tags the rest hide behind '+2', with no remove control.\nChange: Draw chips from the selected values and add missing ones to the options. Wrap all chips. Give each an x named 'Remove tag <name>', a sibling of the trigger rather than a button inside it.\nFiles: src/wiki/plugins/components/multi-select.tsx"
 },
 {
  "key": "ux11",
  "branch": "claude/ux-previews-show-words-not-code",
  "brief": "fix: previews show words, not code\nProblem: Home and Inbox previews show base64, excalidraw JSON, '<$tiddly-bullets-outline/>', Markdown and wikitext marks. Graph backlink excerpts show [[ ]] and ''.\nChange: Move toPlainSnippet to plugins/lib and extend it for headings, lists, Markdown links, widgets and transclusions. For a binary or drawing note show 'PDF', 'Drawing' or 'Image'; for an outline host show 'Outline'. Use it in the Home tile and Inbox. Strip the same marks in the Rust backlink snippet.\nFiles: src/wiki/plugins/lib/snippet.ts (moved); tiddly-dashboard/index.ts:130; tiddly-inbox/index.ts; src-tauri/src/graph.rs:588"
 },
 {
  "key": "ux16",
  "branch": "claude/ux-new-zettels-take-the-focus",
  "brief": "fix(zettelkasten): new zettels take the focus\nProblem: The page's 'New Permanent' opens 'Untitled' with focus nowhere, and typed words vanish.\nChange: In NewZettelWidget set NAME_NOTE_TITLE to the new title, as createFromType does for the New menu.\nFiles: src/wiki/plugins/tiddly-zettelkasten/index.ts:130-151"
 },
 {
  "key": "ux17",
  "branch": "claude/ux-a-selected-drawing-stays-a-picture",
  "brief": "fix(editor): a selected drawing stays a picture\nProblem: Clicking or inserting a drawing swaps it for a 'Tiddler / Template' form. The open click-to-edit branch handles only the empty placeholder click, not this form.\nChange: For an Excalidraw embed without a template, render the preview when focused too, with a selection ring. A new drawing then shows 'Click to draw' at once. Backspace still removes it.\nFiles: src/wiki/plugins/tiddly-editor/wikitext/nodes/transcludeBlock.tsx"
 },
 {
  "key": "ux19",
  "branch": "claude/ux-the-end-field-fits-the-dialog",
  "brief": "fix(calendar): the End field fits the dialog\nProblem: End and its clock icon are cut off in New event and Edit event.\nChange: Grid row: one column for Date on narrow screens with Start and End side by side, three columns from sm, min-w-0 on each.\nFiles: src/wiki/plugins/tiddly-calendar/calendar.tsx:208"
 },
 {
  "key": "ux22",
  "branch": "claude/ux-use-the-users-words",
  "brief": "copy: use the user's words\nProblem: Tiddler, transclusion, wikitext macros, Widget Block, Macro Call, 'Fold tiddler'; one embed action has two names; two commands look like 'Quote'.\nChange: Button 'Embed a note'. Slash: 'Transclusion' merged into 'Embed a note'; 'Quoteblock' to 'Quote with source'; 'HTML Block', 'Widget Block', 'Macro Call' last under 'Advanced'. Export subtitle: 'Embedded notes are included.'; group: 'Backup (can be imported again)'. Calendar: 'Import calendar file'; 'Each event is saved as a note. A calendar file can contain code that runs after import. Only import files from people you trust.' Views: 'Untyped' to 'No stage'. Note menu: 'Collapse note', 'Collapse other notes'. Update the two tests that match old names.\nFiles: tiddly-editor/Toolbar.tsx:119, Editor.tsx:205-270; tiddly-docs/export-dialog.tsx; tiddly-calendar/calendar.tsx:318,671; tiddly-zettelkasten/index.ts:294; $:/language/Buttons/Fold* override tiddlers"
 },
 {
  "key": "ux24",
  "branch": "claude/ux-say-what-icon-buttons-do",
  "brief": "fix: say what icon buttons do\nProblem: Inbox cards have four bare icons. 'Delete row' and 'Delete column' in the table bar look like plain grids.\nChange: Inbox: visible 'Tag', 'Done', 'Snooze 1 day', 'Trash', wrapping on phones. Table bar: text buttons 'Delete row' and 'Delete column' in the destructive colour.\nFiles: src/wiki/plugins/tiddly-inbox/index.ts:484; src/wiki/plugins/tiddly-editor/TableToolbar.tsx:45"
 },
 {
  "key": "ux25",
  "branch": "claude/ux-keep-the-tag-popover-on-screen",
  "brief": "fix(inbox): keep the tag popover on screen\nProblem: 'Save tags' is cut off at both widths and Escape does nothing.\nChange: Align the popover's right edge to the button, clamp it to the window, close on Escape and return focus.\nFiles: src/wiki/plugins/tiddly-inbox/index.ts:165-235"
 },
 {
  "key": "ux26",
  "branch": "claude/ux-the-pdf-export-does-not-print",
  "brief": "fix(history,docs): the PDF export does not print base64\nProblem: Exporting a PDF note preselects PDF, reports success and writes a file of base64 text named Paper.pdf.pdf.\nChange: For application/pdf notes hide the Document formats, preselect nothing, and say 'This note is already a PDF. To save a copy, use Export on the PDF toolbar.' (match the new toolbar name if that lands).\nFiles: src/wiki/plugins/tiddly-docs/export-core.ts, export-dialog.tsx"
 },
 {
  "key": "ux27",
  "branch": "claude/ux-show-the-format-choice-and-the",
  "brief": "fix(docs): show the format choice and the end of an export\nProblem: Format toggles look like a single choice, so picking Word gives two files. After export there is no Done or close button, and the main button invites a second export.\nChange: Keep multi-select, with a check mark and aria-pressed on chosen formats. Order PDF, Word, Markdown first. After success: 'Saved “Meeting notes.pdf”', 'Open folder', primary 'Done'. Before: 'Cancel'. Label the radio \"This wiki's exports folder\" with the path in a tooltip.\nFiles: src/wiki/plugins/tiddly-docs/export-dialog.tsx"
 },
 {
  "key": "ux28",
  "branch": "claude/ux-offer-only-the-users-tags",
  "brief": "fix(tag-editor): offer only the user's tags\nProblem: The picker opens on '$:', 'EditTemplate', 'PageControls', 'Palette'.\nChange: Build options from [!is[system]tags[]!prefix[$:/]]. Selected tags stay listed.\nFiles: src/wiki/plugins/tiddly-tag-editor/index.tsx:23"
 },
 {
  "key": "ux29",
  "branch": "claude/ux-open-a-note-from-the-keyboard",
  "brief": "fix(inbox): open a note from the keyboard\nProblem: Tab skips card titles.\nChange: Make each title a button with hover underline and a focus ring.\nFiles: src/wiki/plugins/tiddly-inbox/index.ts:475"
 },
 {
  "key": "ux30",
  "branch": "claude/ux-tags-with-spaces-are-one-tag",
  "brief": "fix(graph): tags with spaces are one tag\nProblem: 'two words' appears as tags '[[two' and 'words]]'.\nChange: Use the existing parse_tw_tags_field (obsidian.rs:292, make it pub(crate)) in graph.rs and rag.rs. While there: build_backlink_snippet slices by byte index and can panic on non-ASCII text (read in code, not run); slice on char boundaries and add a test.\nFiles: src-tauri/src/graph.rs:501,588; src-tauri/src/rag.rs:198; src-tauri/src/app_core/obsidian.rs"
 },
 {
  "key": "ux31",
  "branch": "claude/ux-one-local-date-format",
  "brief": "fix: one local date format\nProblem: All shows 'Wed Dec 23 2026 12:00:00 GMT+0000 (...)'. Trash shows a UTC string.\nChange: One helper: 'Today, 1:07 PM', else 'Dec 23, 2026'. All: 'Changed Dec 23, 2026'. Trash column 'Deleted'.\nFiles: src/wiki/plugins/shared-utils.ts; tiddly-all/all-view.tsx:112; tiddly-trash/index.ts"
 },
 {
  "key": "ux32",
  "branch": "claude/ux-empty-pages-say-what-goes-there",
  "brief": "fix: empty pages say what goes there\nProblem: A lone dot on a new graph; Trash explains rows that do not exist; Inbox says '0 items in inbox'.\nChange: One form: what is here and how it gets here. Graph with no links: 'Lines appear when one note links to another. Type [[Note name]] in a note.' plus 'New note'. Trash: 'Trash is empty. Notes you delete are kept here until you delete them forever.' and remove the fixed paragraph. Inbox: 'Inbox is empty. New notes appear here until you sort them.'\nFiles: tiddly-graph/graph-page.tsx; $__plugins_tiddly-trash_ui_TrashView.tid; tiddly-trash/index.ts; tiddly-inbox/index.ts"
 },
 {
  "key": "ux33",
  "branch": "claude/ux-bulk-buttons-appear-when-rows-are",
  "brief": "fix(trash): bulk buttons appear when rows are ticked\nProblem: 'Restore selected' and 'Delete forever (selected)' look live and do nothing with no tick.\nChange: Show them only with a tick: 'Restore 2 notes', 'Delete 2 notes forever'. Add a select-all box and name each checkbox 'Select <title>'.\nFiles: src/wiki/plugins/tiddly-trash/index.ts:330-460"
 },
 {
  "key": "ux34",
  "branch": "claude/ux-say-when-before-and-after",
  "brief": "fix(reminders): say when, before and after\nProblem: Enter silently saves for 'Later today'. Ticking a repeating reminder leaves the row looking unchanged.\nChange: Button 'Save for later today'; placeholder 'Remind me to… (Enter saves for later today, or pick a time below)'. Repeating rows read 'Every day · next Sun, 11:52 AM'.\nFiles: src/wiki/plugins/tiddly-reminders/reminders-ui.tsx:364,495-510"
 },
 {
  "key": "ux37",
  "branch": "claude/ux-remove-the-dead-button",
  "brief": "fix(shell): remove the dead '...' button\nProblem: 'More actions' has no click handler.\nChange: Remove it and its selector in applyGraphLockedUi.\nFiles: src/wiki/template-src/tiddly-shell.tsx:1301,2181"
 },
 {
  "key": "ux38",
  "branch": "claude/ux-filter-and-sort-menus-close-with",
  "brief": "fix(shell): filter and sort menus close with Escape\nProblem: The hand-made menus ignore Escape and arrow keys.\nChange: Rebuild both with the shadcn DropdownMenu, keeping the submenus.\nFiles: src/wiki/template-src/tiddly-shell.tsx:1105-1297"
 },
 {
  "key": "ux39",
  "branch": "claude/ux-name-the-toolbar-actions-and-confirm",
  "brief": "fix(pdf): name the toolbar actions and confirm the save\nProblem: 'Region' explains itself only in a tooltip. 'Export' means something else in the note menu, and saving gives no message.\nChange: 'Box highlight' with a dashed-square icon; while on, a hint 'Drag a box around a figure. Esc to stop.' 'Export' to 'Save copy with highlights', then 'Saved <file>' with 'Show in folder', or the error. The stubbed save dialog means the native flow is unseen.\nFiles: src/wiki/plugins/tiddly-pdf/viewer.tsx:290-320, index.tsx"
 },
 {
  "key": "ux50",
  "branch": "claude/ux-show-a-picture-that-did-not",
  "brief": "fix(editor): show a picture that did not load\nProblem: A wrong image address leaves a 0 px invisible element.\nChange: On image error show 'Image not found: holiday.jpg' with a 'Remove' button. Display only; the saved text is unchanged.\nFiles: src/wiki/plugins/tiddly-editor/Editor.tsx or a new image node view"
 },
 {
  "key": "ux51",
  "branch": "claude/ux-a-distinct-icon-per-sidebar-page",
  "brief": "style(shell): a distinct icon per sidebar page\nProblem: Five of six entries share one document icon.\nChange: Lucide House, Inbox, BookOpen, List, StickyNote; Journal and Zettel match their New menu icons.\nFiles: src/wiki/template-src/tiddly-shell.tsx:2085"
 }
]
const rules = (j) => `Work only in the git worktree ${S}/wt/${j.key} (branch ${j.branch}, from origin/main; if it is not there, make it with git -C /home/user/tiddly worktree add -b ${j.branch} ${S}/wt/${j.key} origin/main). Never edit /home/user/tiddly or the other worktrees: other jobs use them. You may symlink node_modules and src-tauri/target from /home/user/tiddly, but never commit those links, and remove the target link when you finish. Do not push, open a PR, publish artifacts or post anywhere. Temporary files go in a new folder of your own under ${S}, not in the repo; delete only what you made, and stop only processes that you started. Smallest change that does the job, under 300 lines, with shadcn/ui parts and theme tokens of the repo; no unrelated edits. The machine has 4 cores: at most 2 workers, scripts of about a minute, and rerun a timed-out test file alone before you call it a failure. Report every command with its real result, and say plainly what you did not run or could not verify. No model names in commits. ${S}/chaos-all has helpers that start the real shell with the Rust core in Chromium: copy what you need, write nothing there.`
const build = (j) => `${j.brief}
Confirm the problem in the app first. Test first where behaviour changes: see each test fail for the right reason, then fix the cause. Then run the tests of the files and plugins you touched, bundler tests, type check, build:wiki, lint and format checks for the touched files, and at the end the whole unit suite in its 2 shards, one after the other. Update a page in web/docs only if it describes what you changed.
Screenshots in real Chromium with the full shell, light theme, device scale 2: ${S}/qa/${j.key}-before.png from origin/main and ${S}/qa/${j.key}-after.png from the branch, same size and state (add -phone or -wide to a name when the brief asks for more). Open each with Read and say what it really shows.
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