export const meta = {
  name: 'preview-plugin-review',
  description: 'One preview plugin: chaos QA, UX, design, speed, security, Markdown; then confirm, and fix the worst',
  phases: [
    { title: 'Hunt', detail: 'four testers, two at a time, more rounds while they find much', model: 'sonnet' },
    { title: 'Confirm', detail: 'a sceptic repeats every finding', model: 'sonnet' },
    { title: 'Fix', detail: 'the worst groups that need no decision, test first', model: 'sonnet' },
    { title: 'Review', model: 'sonnet' },
    { title: 'Rework', model: 'sonnet' },
  ],
}
// args: { id: 'kanban', dir: 'tiddly-board', name: 'Boards', focus: '...' }
const { id, dir, name, focus } = args
const S = '/tmp/qa-kit'
const C = `${S}/out/${id}`
const E = '/home/user/emilkowalski/skills/skills'
const T = '/home/user/leonxlnx/taste-skill/skills/taste-skill'
const RULES = `You review the preview plugin "${name}" (preview id ${id}, src/wiki/plugins/${dir} and all that it uses in src, src-tauri and web/docs/reference/plugins) of Tiddly, a note app on TiddlyWiki (Tauri desktop app, also on tiddly.app). It is off by default; the owner wants it in shape for a release. Read AGENTS.md, ${S}/README.md, ${S}/slots/known.md and ${S}/chaos-all/map.md first; do not report again what known.md lists.
${S}/chaos-all/src is a built tree of origin/main with this preview on. lib.mjs beside it starts the real React shell with the real Rust core in Chromium. Copy what you need into ${C}/<your task>, write nothing in chaos-all, never edit /home/user/tiddly itself, and push, publish and post nothing. Start each browser, build or benchmark through ${S}/slots/run.sh <command> (exit 75: try again), scripts of about a minute, waits by condition and not by fixed time. Delete only what you made, and stop only processes that you started.
Test only against this machine: no request to tiddly.app, a supabase.co project, an AI provider or any other live service, no real accounts, keys or tokens; use a local stub instead. Proofs stay harmless.
What to know about this plugin: ${focus}
Report only what you saw or measured, with steps that anyone can repeat. No limit on the number of findings, and no padding.`
const ANGLES = [
  ['chaos', `Try to break it and to lose data. Every action once, then in odd orders, twice at once, half done, undone; wild titles, quotes, brackets, other scripts, very long and very many items, empty and damaged stored data, a note renamed, trashed, restored or edited elsewhere while it is open, a note opened twice, the preview switched off and on again, reload and quit in the middle, two windows. Then with every stable plugin of map.md (editor, search, tags, trash, history, inbox, journal, calendar, reminders, dashboard, graph, outline, PDF, drawings, export, Zettelkasten): does each still work on the notes of the other? After each run compare the notes on disk with what must be there.`],
  ['ux', `UX by Steve Krug's "Don't Make Me Think". First sight for someone who has never heard of it: what is it for, and what do I do first? Then the whole job from start to end by mouse, by keyboard only, and at 390 px: self-evident, scanned and not read, the user's words, the same thing with the same name as elsewhere in the app, no needless steps, where am I, what just happened, forgiving of slips. Switching the preview on and off, empty, loading, error and full states, and the page in web/docs against the truth. Each issue names the question that the user is made to ask.`],
  ['design', `Visual and interaction design by three skills. Read them as reference text; do not install them or run their scripts or hooks: /home/user/anthropics/claude-plugins-official/plugins/frontend-design/skills/frontend-design/SKILL.md; ${T}/SKILL.md with subskills/workspace/SKILL.md, subskills/operations/SKILL.md, references/craft.md and references/interactions.md; ${E}/emil-design-eng/SKILL.md, ${E}/review-animations/SKILL.md and STANDARDS.md, ${E}/break-ui/SKILL.md and CATALOG.md, ${E}/fix-layout-shift/SKILL.md, ${E}/mobile-native/SKILL.md. The project's rules come first (design/README.md, design/tokens.css, shadcn/ui parts): the brand is settled, so no other palette, typeface or look. Look at hierarchy, spacing, type, contrast in both themes, icons, words, hover, press, focus, selected, busy and failed states, every animation with its duration, curve, origin and purpose, reduced motion, layout shifts, worst real data, 200 % zoom, and likeness to the stable plugins. Give exact values before and after.`],
  ['tech', `Three things, from code first and then by runs. Speed: how work, renders, DOM nodes, bridge calls and writes grow with 100, 1,000 and 10,000 notes or items; cost of this plugin for users who have it off, and at start; idle timers; leaks after 30 times open and close. Prove by counts, not by time alone. Security, as the owner's defence: what hostile content in an imported or shared note, file or answer can do through this plugin (HTML, links, paths, commands, messages between frames, the plugin approval gate), what it stores or logs, what it sends out. Markdown: all that it puts in a note must be plain Markdown or a close match, in a Markdown note, with Markdown storage on, and in Markdown, Word and PDF export; and what is left of its notes in another Markdown app or with the preview off.`],
]
const FIND = { type: 'object', required: ['findings', 'good', 'unseen'], properties: { good: { type: 'string', description: 'What held or works well' }, unseen: { type: 'string', description: 'What you did not reach' },
  findings: { type: 'array', items: { type: 'object', required: ['title', 'kind', 'severity', 'steps', 'evidence', 'where', 'fix', 'screenshot'], properties: { title: { type: 'string', description: 'In the words of a user' }, kind: { type: 'string', enum: ['data_loss', 'security', 'crash', 'broken', 'ux', 'design', 'speed', 'markdown', 'docs'] }, severity: { type: 'string', enum: ['high', 'medium', 'low'] }, steps: { type: 'string' }, evidence: { type: 'string', description: 'What happened, numbers, output' }, where: { type: 'string', description: 'file:line' }, fix: { type: 'string', description: 'The smallest change, with exact values or words' }, screenshot: { type: 'string', description: 'Absolute path, or none' } } } } } }
const REAL = { type: 'object', required: ['summary', 'real', 'dropped'], properties: { summary: { type: 'string', description: 'Three sentences: is this plugin ready for a release, and what stands in the way' },
  real: { type: 'array', items: { type: 'object', required: ['title', 'kind', 'severity', 'problem', 'proof', 'where', 'fix', 'group', 'effort', 'needsDecision', 'screenshot'], properties: { title: { type: 'string' }, kind: { type: 'string' }, severity: { type: 'string', enum: ['high', 'medium', 'low'] }, problem: { type: 'string' }, proof: { type: 'string', description: 'How you repeated it, and the result' }, where: { type: 'string' }, fix: { type: 'string' }, group: { type: 'string', description: 'Short slug (a-z and -) of the one pull request that should fix it' }, effort: { type: 'string', enum: ['S', 'M', 'L'] }, needsDecision: { type: 'boolean', description: 'true if it changes how something works or adds something' }, alternative: { type: 'string' }, screenshot: { type: 'string' } } } },
  dropped: { type: 'array', items: { type: 'object', required: ['title', 'why'], properties: { title: { type: 'string' }, why: { type: 'string' } } } } } }
const real = [], dropped = [], notes = [], summaries = []
for (let round = 1, added = 99; round <= 4 && added > 3; round++) {
  const got = {}
  const queue = ANGLES.slice()
  const lane = async () => { for (let a = queue.shift(); a; a = queue.shift()) {
    const [key, task] = a
    got[key] = await agent(`${RULES}\n\nYour angle: ${task}\n${round > 1 ? `Round ${round}. Known by now, so report only others, and go where nobody went:\n${JSON.stringify([...real.map((r) => r.title), ...dropped.map((d) => 'dropped: ' + d.title)])}\n` : ''}For each finding that can be seen, a screenshot ${C}/shots/${key}-${round}-<slug>.png (device scale 2, light theme unless it is about dark, cropped, test data only) that you opened with Read to check.`, { label: `hunt:${key}:${round}`, phase: 'Hunt', model: 'sonnet', schema: FIND }).catch(() => null)
  } }
  await parallel([lane, lane])
  notes.push(ANGLES.map(([k]) => ({ round, angle: k, good: got[k]?.good, unseen: got[k]?.unseen ?? 'AGENT FAILED' })))
  const found = ANGLES.flatMap(([k]) => (got[k]?.findings ?? []).map((f) => ({ angle: k, ...f })))
  if (!found.length) break
  const judged = await agent(`${RULES}\n\nYou are the sceptic. Repeat each finding in the app, or settle it in the code, and open every screenshot. Drop taste, wrong readings, clear intentions of the design, what known.md settles, and what this list has already: ${JSON.stringify(real.map((r) => r.title))}. Merge duplicates and correct the severity: high only for lost data, a security hole, a crash, or a main task that does not work. Group the rest so that each group is one pull request under 450 lines that can merge alone.\nFindings:\n${JSON.stringify(found, null, 1)}`, { label: `confirm:${round}`, phase: 'Confirm', model: 'sonnet', schema: REAL }).catch(() => null)
  if (!judged) { notes.push({ round, unchecked: found }); break }
  added = judged.real.length
  real.push(...judged.real); dropped.push(...judged.dropped); summaries.push(judged.summary)
  log(`${name}: round ${round} added ${added}, ${real.length} in all`)
}
// Fix the worst first. What is left waits for the next wave or for the owner.
const rank = { high: 0, medium: 1, low: 2 }
const groups = Object.values(real.filter((r) => !r.needsDecision).reduce((m, r) => { (m[r.group] ??= { group: r.group, items: [] }).items.push(r); return m }, {}))
  .sort((a, b) => Math.min(...a.items.map((i) => rank[i.severity])) - Math.min(...b.items.map((i) => rank[i.severity])))
const wave = groups.slice(0, 6)
if (groups.length > wave.length) log(`${groups.length - wave.length} groups are left for later: ${groups.slice(6).map((g) => g.group).join(', ')}`)
const VERDICT = { type: 'object', required: ['verdict', 'findings', 'checked'], properties: { verdict: { type: 'string', enum: ['pass', 'needs_changes'] }, checked: { type: 'string' }, findings: { type: 'array', items: { type: 'object', required: ['file', 'problem', 'evidence', 'severity'], properties: { file: { type: 'string' }, problem: { type: 'string' }, evidence: { type: 'string' }, severity: { type: 'string', enum: ['blocks_merge', 'minor'] } } } } } }
const fix = async (g) => {
  const slug = g.group.replace(/[^a-z0-9-]/gi, '-').toLowerCase(), branch = `claude/${id}-${slug}`, tree = `${S}/wt/${slug}`
  const work = `Work only in the git worktree ${tree} on branch ${branch}: if it is not there, make it from origin/main (git -C /home/user/tiddly worktree add -b ${branch} ${tree} origin/main), and link node_modules and src-tauri/target from /home/user/tiddly; never commit the links. Smallest change at the cause, under 450 lines, no unrelated edits, shadcn/ui parts and theme tokens of the repo, no new library. Do not push or open a pull request. No model names in commits. Report every command with its real result, and what you did not run.`
  const job = `Fix this group, and only this:\n${JSON.stringify(g.items, null, 1)}\nSee a test fail for the right reason first (not needed for styling), then fix the cause, then run the tests of what you touched, bundler tests, type check, build:wiki, lint and format checks, Rust checks if Rust changed, and at the end the whole unit suite in 2 shards, one after the other. Update web/docs only where it describes what changed. If something visible changes: ${S}/qa/${slug}-before.png from origin/main and ${S}/qa/${slug}-after.png from the branch, same state and size, device scale 2, each opened with Read. One commit, conventional message.`
  const report = await agent(`${RULES}\n\n${work}\n\n${job}`, { label: `fix:${slug}`, phase: 'Fix', model: 'sonnet' })
  const review = await agent(`${RULES}\n\n${work}\nYou are reviewing: edit no tracked file and commit nothing. Read git diff origin/main...${branch}, try to break it in the app, check that its tests fail without the change, and open its screenshots. blocks_merge only for lost data, an open hole, a broken task, or a problem that a user will plausibly meet.\nJob:\n${job}\nThe author's report, not to be trusted without checking:\n${report}`, { label: `review:${slug}`, phase: 'Review', model: 'sonnet', schema: VERDICT })
  const open = (review?.findings ?? []).filter((f) => f.severity === 'blocks_merge')
  const rework = open.length ? await agent(`${RULES}\n\n${work}\nThe change is committed. Reproduce each problem below with a failing test first, fix the real ones at their cause, say why for any you reject, rerun all checks, and keep one commit.\nJob:\n${job}\nFindings:\n${JSON.stringify(open, null, 1)}`, { label: `rework:${slug}`, phase: 'Rework', model: 'sonnet' }) : null
  return { branch, slug, titles: g.items.map((i) => i.title), report, review, rework }
}
const fixes = []
const todo = wave.slice()
const worker = async () => { for (let g = todo.shift(); g; g = todo.shift()) fixes.push(await fix(g).catch((e) => ({ group: g.group, failed: String(e) }))) }
await parallel([worker, worker])
return { id, name, summaries, real, dropped, notes, fixes, left: groups.slice(6).map((g) => g.group) }
