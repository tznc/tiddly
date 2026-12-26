export const meta = {
  name: 'decisions-reminders',
  description: 'Build the recommended option of each undecided review item: reminders',
  phases: [
    { title: 'Build', detail: 'failing test first; two at a time', model: 'sonnet' },
    { title: 'Review', model: 'sonnet' },
    { title: 'Rework', detail: 'only for problems that block a merge', model: 'sonnet' },
  ],
}
// args: {"keys": ["..."]} builds only those; without args, all.
const S = '/tmp/qa-kit'
const CHAINS = [[{"key": "reminder-early-tick", "branch": "claude/decide-reminder-early-tick", "base": "origin/main"}], [{"key": "reminder-needs-weekday", "branch": "claude/decide-reminder-needs-weekday", "base": "origin/main"}, {"key": "reminder-type-keeps-time", "branch": "claude/decide-reminder-type-keeps-time", "base": "claude/decide-reminder-needs-weekday"}], [{"key": "reminder-presets-today", "branch": "claude/decide-reminder-presets-today", "base": "origin/main"}, {"key": "reminder-box-hint", "branch": "claude/decide-reminder-box-hint", "base": "claude/decide-reminder-presets-today"}, {"key": "reminder-short-text", "branch": "claude/decide-reminder-short-text", "base": "claude/decide-reminder-box-hint"}], [{"key": "reminder-missed-looks-missed", "branch": "claude/decide-reminder-missed-looks-missed", "base": "origin/main"}], [{"key": "reminder-note-gone", "branch": "claude/decide-reminder-note-gone", "base": "origin/main"}], [{"key": "reminder-done-when", "branch": "claude/decide-reminder-done-when", "base": "origin/main"}, {"key": "reminder-clear-completed", "branch": "claude/decide-reminder-clear-completed", "base": "claude/decide-reminder-done-when"}], [{"key": "reminder-snooze", "branch": "claude/decide-reminder-snooze", "base": "origin/main"}], [{"key": "reminder-one-form", "branch": "claude/decide-reminder-one-form", "base": "origin/main"}, {"key": "reminder-in-new-menu", "branch": "claude/decide-reminder-in-new-menu", "base": "claude/decide-reminder-one-form"}], [{"key": "reminder-says-what-it-set", "branch": "claude/decide-reminder-says-what-it-set", "base": "claude/decide-undo-notice"}, {"key": "reminder-undo-tick", "branch": "claude/decide-reminder-undo-tick", "base": "claude/decide-reminder-says-what-it-set"}]]
const rules = (j) => `Your item is "${j.key}" in ${S}/decisions/items.json (read only that entry: node -e 'console.log(JSON.stringify(require("${S}/decisions/items.json")["${j.key}"],null,1))'). "change" is the recommended option, "alternative" is another option, "owner" holds the owner's own words and wins over everything else, "note" comes from the coordinator. The files and line numbers may be old: main has moved.
Work only in the git worktree ${S}/wt/${j.key} on branch ${j.branch}, made from ${j.base} (make it if it is missing: git -C /home/user/tiddly worktree add -b ${j.branch} ${S}/wt/${j.key} ${j.base}). If the base is a claude/decide- branch, it may exist only in this clone, or only on origin after git fetch origin <branch>: use the one that exists. If neither exists yet, change nothing and answer first with the line "BLOCKED". Never edit /home/user/tiddly or other worktrees. You may symlink node_modules and src-tauri/target from /home/user/tiddly, but never commit the links. Do not push, open a pull request, publish or post anywhere. Temporary files go in a new folder of your own under ${S}; delete only what you made and stop only processes that you started.
Smallest change that does the job, under 450 changed lines with tests, with the shadcn/ui parts, Lucide icons and theme tokens of the repo. No change that the item does not ask for. What a user can put in a note must keep working in Markdown and in Markdown export. Lint rejects comments in tests. The machine has 4 cores: run each heavy command (build, browser, test suite) through ${S}/slots/run.sh, at most 2 test workers.`
const build = (j) => `Build the recommended option of your item.
1. Confirm the problem in the running app. If main already solves it, change nothing and answer first with the line "ALREADY SOLVED" and the proof.
2. Behaviour: a failing test first, that fails for the right reason. Styling needs no test. Then the fix at its cause.
3. Run the tests of what you touched, tests/bundler.test.ts, the type check, build:wiki, and lint and format for the touched files; at the end the whole unit suite, its 2 shards one after the other. Update a page in web/docs only if it describes what you changed.
4. Leave one commit with a conventional commit message.
5. Pictures, in ${S}/qa/${j.key}/, from real Chromium with the full shell, light theme, device scale 2, close enough to read: before (from ${j.base}) and after (your branch), same size and state; add 390 px or dark only where it differs. For a change over time (motion, focus) show the moments that matter.
6. Options, for the owner to choose from. Option A is what you built. Add B from "alternative", and C if there is a third way that a sensible designer would weigh. For every option that looks different, make a real picture with a quick throwaway change in the browser or in your worktree (undo it), marked "mockup": true. Write ${S}/qa/${j.key}/options.json in the form that the head of ${S}/decisions/gallery.mjs gives: "what" and "tradeoff" are one or two plain sentences each. Then run node ${S}/decisions/gallery.mjs ${S}/qa/${j.key}, and open every picture with Read: say what each really shows.
Report: what changed (files), test results, pictures, what you could not check.`
const SCHEMA = { type: 'object', required: ['verdict', 'findings', 'checked'], properties: {
  verdict: { type: 'string', enum: ['pass', 'needs_changes'] }, checked: { type: 'string', description: 'What you ran, with results' },
  findings: { type: 'array', items: { type: 'object', required: ['file', 'problem', 'evidence', 'severity'], properties: { file: { type: 'string' }, problem: { type: 'string' }, evidence: { type: 'string', description: 'Exact steps and result, here and on the base' }, severity: { type: 'string', enum: ['blocks_merge', 'minor'] } } } },
} }
const run = async (j) => {
  const report = await agent(`${rules(j)}\n\n${build(j)}`, { label: `build:${j.key}`, phase: 'Build', model: 'sonnet' })
  if (!report) return { ...j, failed: 'the build agent stopped' }
  if (/^\W*ALREADY SOLVED/i.test(report)) return { ...j, solved: true, report }
  if (/^\W*BLOCKED/i.test(report)) return { ...j, failed: 'blocked: the base branch does not exist yet' }
  const review = await agent(`${rules(j)}
You are the reviewer: do not edit tracked files or commit; delete your throwaway tests. Review git diff ${j.base}...${j.branch} and try to break it in the running app, at desktop and phone width, with mouse and keyboard, and with odd titles and tags. Check that the tests fail without the change. Open the pictures and options.json: does each picture show what its caption says, and does the change do what the item asks, no more? Compare every problem with ${j.base}. blocks_merge is only for lost data, a broken task, a wrong picture, or a problem that a user will plausibly meet; answer needs_changes only with such a finding.
The author's report, which you must not trust without checking:\n${report}`, { label: `review:${j.key}`, phase: 'Review', model: 'sonnet', schema: SCHEMA })
  const open = (review?.findings ?? []).filter((f) => f.severity === 'blocks_merge')
  const rework = open.length ? await agent(`${rules(j)}\n\nThe change is committed. A reviewer found the problems below. Reproduce each (with a failing test first where behaviour is wrong), fix the real ones at their cause, say why for any you reject, rerun every check, retake pictures and rebuild the gallery if the look changed, and keep one commit.\n${build(j)}\n\nReport so far:\n${report}\n\nFindings:\n${JSON.stringify(open, null, 1)}`, { label: `rework:${j.key}`, phase: 'Rework', model: 'sonnet' }) : null
  return { ...j, report, review, rework }
}
const queue = CHAINS.map((c) => c.filter((j) => !args?.keys || args.keys.includes(j.key))).filter((c) => c.length)
const out = []
const lane = async () => {
  for (let c = queue.shift(); c; c = queue.shift())
    for (const j of c) { const r = await run(j).catch((e) => ({ ...j, failed: String(e) })); out.push(r); log(`${j.key}: ${r.failed ? 'failed' : r.solved ? 'already solved' : 'built'}`) }
}
await parallel([lane, lane])
return { results: out }
