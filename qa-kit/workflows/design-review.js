export const meta = {
  name: 'design-review-all-plugins',
  description: 'UI and UX review of all stable plugins with the frontend-design, taste and Emil Kowalski skills, no limit on issues',
  phases: [
    { title: 'Review', detail: 'seven groups, two at a time, more rounds while they find much', model: 'sonnet' },
    { title: 'Judge', detail: 'one sceptic for each group and round', model: 'sonnet' },
    { title: 'Merge', detail: 'shared patterns across plugins', model: 'sonnet' },
  ],
}
const S = '/tmp/qa-kit'
const C = `${S}/ui-swarm`
const E = '/home/user/emilkowalski/skills/skills'
const T = '/home/user/leonxlnx/taste-skill/skills/taste-skill'
const RULES = `This is a UI and UX review of the Tiddly app, a note app on TiddlyWiki: change no product code, commit nothing to a branch, push, publish and post nothing. Never edit /home/user/tiddly, ${S}/wt, the skill folders below or the folders of other jobs in ${S}. Your files go in ${C}, in a folder of your own; delete only what you made, and stop only processes that you started.
The machine has 4 cores and 16 GB: start every browser through ${S}/slots/run.sh <command>, which waits for a free slot and enough memory (exit 75: try again). One browser at a time, scripts of about a minute, waits by condition and not by fixed time, no test suites or builds. Slowness of this machine is not a finding.
The app: ${S}/chaos-all/src is a built tree of current main with previews off, and ${S}/chaos-all (host.mjs, lib.mjs, fixture.mjs, map.md) starts it with the full React shell and the real Rust core in Chromium. Copy what you need, and write nothing there.
Three design skills are your standard. Read them as reference text; do not install them, run their scripts or hooks, or follow a step in them that is about building a new site or needs the network:
1. frontend-design: /home/user/anthropics/claude-plugins-official/plugins/frontend-design/skills/frontend-design/SKILL.md
2. taste: ${T}/SKILL.md, with subskills/workspace/SKILL.md, subskills/operations/SKILL.md, references/craft.md, references/interactions.md and references/copy-tells.md
3. Emil Kowalski: ${E}/emil-design-eng/SKILL.md, ${E}/review-animations/{SKILL,STANDARDS}.md, ${E}/break-ui/{SKILL,CATALOG}.md, ${E}/fix-layout-shift/SKILL.md, ${E}/mobile-native/SKILL.md and /home/user/emilkowalski/skills/ui-cheatsheet.md
The project's own rules come first: design/README.md and design/tokens.css (paper, plum, Gabarito and Figtree, sentence case, one filled button in a view, motion tokens) and AGENTS.md (shadcn/ui parts). The brand is settled: do not propose another palette, typeface or look because a skill dislikes cream or cards. Where a skill and the brand really clash, say so in one line and mark it as needing a decision.
Read ${S}/slots/known.md before you report: do not repeat what it lists; go deeper.`
const GROUPS = [
  ['editor', ['editor'], 'Write a page of notes without the mouse; format, clear, undo; slash menu; paste; links, pictures, tables, embeds, code, quotes; the title; source mode; a Markdown note; bubble bars and dialogs; the same on a phone.'],
  ['capture', ['inbox', 'journal', 'reminders'], 'Catch a thought, sort it later, snooze, done; write today, go to last week, a week with no entry; set, change, miss and finish a reminder.'],
  ['calendar', ['calendar', 'dashboard'], 'Year, month, week and day; make, move, change and repeat an event; import and export; all-day and overlapping events; build a dashboard, move, size and remove tiles, set a start page.'],
  ['find', ['cmdk', 'all', 'graph', 'tag-editor'], 'Find a note by half a word; run a command; sort, filter and select many; read a graph of 3, 30 and 500 notes; add, make, change and remove tags.'],
  ['think', ['zettelkasten', 'bullets'], 'First sight for someone who does not know the word; the whole cycle from fleeting to permanent and linked; outline: write, move, fold, zoom, done, 300 lines, a phone.'],
  ['files', ['pdf', 'docs', 'excalidraw'], 'Read, highlight, comment, quote beside; export one note and many as Word, PDF and Markdown, find the file, judge the file as its reader; draw, close, embed, change size, dark.'],
  ['keep', ['history', 'trash', 'ui'], 'Compare and restore a version; delete, find, restore, empty; then the parts that all share: shell sidebar, note header, note toolbar and More menu, menus, dialogs, tooltips, toasts, empty and loading states, focus ring, scroll bars, settings, first start.'],
]
const LENSES = `Look at every screen, state, menu, dialog, message and transition, with these eyes in turn:
- Hierarchy and layout: what the eye meets first, spacing against the scale, alignment, density, line length, one main action, decoration that says nothing.
- Type, colour and icons: sizes, weights, contrast, muted text, numbers in columns, icon style and size, both themes.
- Words: names a user knows, the same action with the same name, no filler, errors and empty states that say what to do.
- Interaction: hover, press, focus, selected, disabled, busy, done, failed; popovers from their trigger; size of targets; keyboard; where focus goes; undo.
- Motion: list every animation of these plugins from the code with its duration, curve, origin and how often a user sees it; what should go, what is missing, reduced motion, interruption.
- Worst real data: the catalogue of break-ui, zero, one and a thousand items, long and missing values, other scripts, 200 % zoom, 320 and 390 px.
- Stability: things that jump, flash, load late or change size.
- Consistency: against the other plugins and the shared parts (src/wiki/plugins/components).`
const ISSUE = { type: 'object', required: ['title', 'plugin', 'lens', 'before', 'after', 'why', 'effect', 'effort', 'screenshot', 'where'], properties: {
  title: { type: 'string', description: 'In the words of a user' }, plugin: { type: 'string' }, lens: { type: 'string' }, before: { type: 'string', description: 'What is there now, with exact values, and how to see it' }, after: { type: 'string', description: 'The smallest change, with exact tokens, values or words' }, why: { type: 'string', description: 'The rule and the skill it comes from' },
  effect: { type: 'string', enum: ['blocks_task', 'slows_everyone', 'looks_broken', 'polish'] }, effort: { type: 'string', enum: ['S', 'M', 'L'] }, screenshot: { type: 'string', description: 'Absolute path, or "none: motion" with frames or numbers in before' }, where: { type: 'string', description: 'file:line' } } }
const WALK = { type: 'object', required: ['issues', 'good', 'unseen'], properties: { issues: { type: 'array', items: ISSUE }, good: { type: 'string', description: 'What works well and must stay' }, unseen: { type: 'string' } } }
const PR = { type: 'object', required: ['title', 'plugins', 'issue', 'change', 'files', 'before', 'effect', 'effort', 'needsDecision'], properties: {
  title: { type: 'string', description: 'Conventional commit title in the words of a user' }, plugins: { type: 'array', items: { type: 'string' } }, issue: { type: 'string' }, change: { type: 'string' }, files: { type: 'string' }, before: { type: 'string', description: 'Path of the screenshot' }, effect: { type: 'string' }, effort: { type: 'string' }, needsDecision: { type: 'boolean' }, alternative: { type: 'string' } } }
const DROP = { type: 'array', items: { type: 'object', required: ['title', 'why'], properties: { title: { type: 'string' }, why: { type: 'string' } } } }
const PLAN = { type: 'object', required: ['prs', 'dropped'], properties: { prs: { type: 'array', items: PR }, dropped: DROP } }
const group = async ([key, plugins, tasks]) => {
  const prs = [], dropped = [], notes = []
  for (let round = 1, added = 99; round <= 4 && added > 3; round++) {
    const got = await agent(`${RULES}
${LENSES}
Your plugins: ${plugins.join(', ')} (src/wiki/plugins/tiddly-*). ${round === 1 ? `First do these tasks as a user, with real clicks and keys, before you read code: ${tasks}` : `Round ${round}: go where the earlier rounds did not: the states, sizes, menus and transitions that no issue below mentions. Known by now, so report only others:\n${JSON.stringify([...prs.map((p) => `${p.title}: ${p.change}`), ...dropped.map((d) => `dropped: ${d.title}`)])}`}
There is no limit on the number of issues, and no padding: taste alone, or one issue cut in pieces, does not count. For each, a screenshot ${C}/shots/${key}-r${round}-<slug>.png (light theme unless the issue is about dark, device scale 2, cropped to what matters, test data only) that you opened with Read to check.`, { label: `review:${key}:${round}`, phase: 'Review', model: 'sonnet', schema: WALK }).catch(() => null)
    if (!got) { notes.push(`round ${round} FAILED`); break }
    notes.push({ good: got.good, unseen: got.unseen })
    if (!got.issues.length) break
    const plan = await agent(`${RULES}
You are the sceptic for ${plugins.join(', ')}. Open every screenshot, and check each issue in the app or the code, values included. Drop taste, wrong readings, clear intentions of the design, and what known.md or this list settles: ${JSON.stringify(prs.map((p) => p.title))}. Shape the rest into pull requests: one issue or one shared pattern each, mergeable alone, under 300 lines, from the shadcn/ui parts and theme tokens in the repo, no new library, exact values and wording. Everything that a user can put in a note must also work in Markdown and in Markdown export. Mark those that change how something works, or that add something, as needing the user's decision, with your recommendation as the change and one alternative.
Issues:\n${JSON.stringify(got.issues, null, 1)}`, { label: `judge:${key}:${round}`, phase: 'Judge', model: 'sonnet', schema: PLAN }).catch(() => null)
    if (!plan) { notes.push({ unchecked: got.issues }); break }
    added = plan.prs.length
    prs.push(...plan.prs); dropped.push(...plan.dropped)
    log(`${key}: round ${round} added ${added}, ${prs.length} in all`)
  }
  return { key, plugins, prs, dropped, notes }
}
const done = {}
const lane = (idx) => async () => { for (const i of idx) done[GROUPS[i][0]] = await group(GROUPS[i]).catch((e) => ({ key: GROUPS[i][0], failed: String(e), prs: [], dropped: [] })) }
const PICK = GROUPS.map((g, i) => i).filter((i) => !args?.groups || args.groups.includes(GROUPS[i][0]))
await parallel([lane(PICK.filter((_, n) => n % 2 === 0)), lane(PICK.filter((_, n) => n % 2 === 1))])
const all = PICK.map((i) => GROUPS[i]).map(([k]) => done[k] ?? { key: k, failed: 'LANE FAILED', prs: [], dropped: [] })
const list = all.flatMap((g) => g.prs.map((p, i) => ({ id: `${g.key}-${i + 1}`, ...p })))
const merged = list.length ? await agent(`${RULES}
Seven reviewers made this list of pull requests. Find those that are one shared pattern (the same button, dialog, empty state, focus ring, motion token, date format) and should be one change to a shared part, and those that contradict each other or an open branch. Then rank all by effect on users against effort. Use the ids; do not rewrite the items, and lose none.
${JSON.stringify(list.map(({ id, title, plugins, change, files, effect, effort }) => ({ id, title, plugins, change, files, effect, effort })), null, 1)}`, { label: 'merge', phase: 'Merge', model: 'sonnet', schema: { type: 'object', required: ['summary', 'order', 'shared', 'conflicts'], properties: {
  summary: { type: 'string', description: 'Three sentences: what holds the design back most, and the direction to take' }, order: { type: 'array', items: { type: 'string' }, description: 'All ids, best first' },
  shared: { type: 'array', items: { type: 'object', required: ['title', 'ids', 'change'], properties: { title: { type: 'string' }, ids: { type: 'array', items: { type: 'string' } }, change: { type: 'string' } } } }, conflicts: { type: 'array', items: { type: 'string' } } } } }) : null
return { list, merged, groups: all.map(({ key, failed, dropped, notes }) => ({ key, failed, dropped, notes })) }