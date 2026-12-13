---
name: writing
description: >-
  Write or revise tiddly project docs (README, AGENTS.md, architecture notes,
  release notes, in-repo markdown, PR descriptions) in a plain, precise,
  technically accurate style: George Orwell's six rules from "Politics and
  the English Language" combined with ASD-STE100 Simplified Technical
  English discipline, using correct TiddlyWiki/Tauri/Rust terminology where
  precision requires it rather than paraphrasing it away. Use when drafting
  or editing any .md doc in this repo, or running a de-slop/clarity pass on
  existing or AI-generated prose.
---

# Writing tiddly docs: Orwell + ASD-STE100

## When to use

- Drafting or revising `README.md`, `AGENTS.md`, architecture notes,
  changelog or release notes, or any `.md` file in this repo.
- Running a clarity/de-slop pass on AI-generated or verbose prose before it
  ships.
- Writing a PR description or doc comment meant to be read and acted on
  quickly by another engineer.

## Why these two systems together

Orwell's six rules (1946, "Politics and the English Language") are a
discipline against padding, pretension, and vagueness: cut needless words,
prefer the plain word, prefer the active voice. ASD-STE100 (Simplified
Technical English) is an aerospace-industry standard built for the same
problem in technical writing specifically: unambiguous instructions, a
controlled vocabulary, short sentences, one idea per sentence. The two
overlap almost completely. Where Orwell is impressionistic ("as short as
possible"), STE100 supplies a number you can actually check (20 words, not
"short").

**Neither system bans technical vocabulary.** Orwell's "avoid jargon" rule
targets words used to sound clever or to hide vague thinking, not precise
technical nouns with no plain-English substitute. STE100 solves the same
problem the other way: it defines an approved technical dictionary per
domain instead of banning technical words outright. For this repo, that
dictionary is the vocabulary already fixed by `AGENTS.md`: tiddler,
wikitext, syncadaptor, bridge, `WikiStore`, module-type, iframe, Tauri
command, IPC, `plugin.info`, widget, `.tid` file, and so on. Use the correct
term precisely and consistently. Don't paraphrase "syncadaptor" as "the
thing that syncs" to sound less technical — that is less precise, not more
readable.

## Annotated example

**Slop — do not write like this:**

> The syncadaptor is leveraged in order to seamlessly synchronize tiddlers,
> and it's not just a simple file writer, it's a robust bridge between the
> wiki and the filesystem, essentially forming the backbone of persistence
> in a fairly elegant way.

What is wrong: "leveraged," "seamlessly," "robust," "essentially," and
"elegant" are hype words carrying no information. "in order to" pads "to."
"not just X, it's Y" is antithesis scaffolding, not a real claim. The
sentence never says which function does what.

**Rewrite:**

> The syncadaptor writes tiddlers to disk. It calls `tw_put_tiddler` over
> the Tauri bridge. `WikiStore` writes one `.tid` file per tiddler.

Same facts. Three short sentences, each one claim, active voice throughout,
and the exact function/module names a reader can go check.

**Passive voice and clause-stacking — do not write like this:**

> When a tiddler is saved by the syncadaptor, a request is dispatched
> through the bridge, which is then received by the Rust backend, where it
> is subsequently written to the tiddlers directory on disk.

What is wrong: passive voice four times in one sentence hides the actor at
every step, and three nested "which"/"where" clauses force the reader to
hold the whole chain in memory before the sentence resolves.

**Rewrite:**

> The syncadaptor calls `saveTiddler`. The bridge forwards the call to
> Rust. `WikiStore` writes the tiddler to the `tiddlers/` directory.

One instruction per sentence, active voice, simple past/present throughout.

## The rules, merged

### Word choice

1. **Never use a stale metaphor or figure of speech** (Orwell #1). If
   you've seen it in print before, don't use it: "under the hood," "at the
   end of the day," "moving parts."
2. **Never use a long or Latinate word where a short one works** (Orwell
   #2). "use" not "utilize," "start" not "initiate," "show" not
   "demonstrate."
3. **Cut every word you can cut** (Orwell #3). If the sentence means the
   same thing without a word, remove it. "in order to" becomes "to." "the
   fact that" becomes "that," or restructure the sentence.
4. **Use the domain's technical term, not a vague paraphrase, when
   precision requires it.** "syncadaptor," "iframe," "Tauri command,"
   "module-type" are the approved vocabulary for this codebase (see
   `AGENTS.md`), not jargon to avoid. Reserve rule 2 for *everyday* words
   that have a plain substitute, not for terms naming a specific mechanism.
5. **One word, one meaning.** Do not switch between synonyms for the same
   thing across a doc ("the bridge" / "the connector" / "the IPC layer" all
   naming `bridge.ts`) — STE100's core rule. Pick one term and repeat it;
   repetition reads clearer than variety in technical writing.

### Sentences

6. **One instruction per sentence.** "Run `npm ci`, then start the dev
   server" is two instructions. Write two sentences, or a numbered list.
7. **Keep sentences short.** STE100 targets about 20 words for an
   instruction and about 25 for a descriptive sentence. Longer means split
   it, or use a list.
8. **Use the active voice** (Orwell #4). "The syncadaptor writes the
   tiddler to disk," not "the tiddler is written to disk by the
   syncadaptor." Passive voice hides who or what performs the action — in a
   codebase doc, that is usually the exact information the reader needs.
9. **Use simple tenses.** Simple present, simple past, simple future. Avoid
   "will have been configured" or "was being loaded." Write "configures" or
   "loaded."
10. **Keep articles.** Write "the bridge sets
    `window.__TW_TAURI_BRIDGE__`," not "bridge sets
    `window.__TW_TAURI_BRIDGE__`." Dropping articles to sound terse reads as
    broken English, not concise.
11. **Limit clauses per sentence.** One relative clause ("which," "that,"
    "who") is fine. Two or more nested in the same sentence means split it.
12. **Avoid long noun strings.** STE100 caps a noun cluster at three nouns
    in a row. "the wiki store tiddler sync adaptor lifecycle" stacks five
    nouns — break it apart: "the lifecycle of the syncadaptor in
    `WikiStore`."

### Structure

13. **Write procedures as numbered steps**, one action per step, not as a
    paragraph narrating a sequence.
14. **Use a list when comparing more than two items**, or when a paragraph
    would otherwise need semicolons to separate them.
15. **Avoid ambiguous pronoun reference.** If "it," "this," or "that" could
    point at more than one preceding noun, repeat the noun instead.
16. **Spell out an acronym or abbreviation on first use in a doc**, then use
    it consistently: "inter-process communication (IPC)," then "IPC"
    throughout.

### The one escape hatch

17. **Break any of these sooner than write something outright unclear**
    (Orwell #6). These rules are a discipline against padding and
    ambiguity, not a style straitjacket. If following one literally makes a
    sentence worse, don't.

## Hard bans (formatting)

- No em dashes. Use a period, comma, or colon.
- No semicolons in instructional sentences. Split into two sentences.
- No ALL CAPS for emphasis.
- Minimal parentheses. If the information matters, give it a full clause.
- Backticks for code, file paths, commands, and identifiers:
  `tw_get_tiddler`, `src-tauri/src/lib.rs`.

## Buzzword banlist

Words fall in two tiers. Tier 1 has near-zero legitimate use in these docs;
remove every one. Tier 2 is context-dependent: check each hit and keep it
only if it carries real meaning.

**Tier 1 (remove):**

| Banned | Use instead |
| --- | --- |
| powerful, robust, elegant, seamless | describe what it actually does |
| leverage, utilize, harness | use |
| unlock, empower, supercharge, elevate | enable, let you |
| game-changer, revolutionary, cutting-edge, state-of-the-art | cut it, or state the concrete benefit |
| lightning speed, blazing fast | fast, or give a number |
| bulletproof, rock-solid, unwavering | reliable, or state the guarantee |
| in order to | to |
| essentially, basically, fundamentally | cut it |
| a wide array of, a plethora of, myriad | many, or list them |
| delve, dive deep, uncover, unleash | cut, or use a plain verb |
| foster, bolster, streamline, underscore, showcase | plain verb: build, increase, show |
| multifaceted, intricate, nuanced, pivotal | specific, detailed, or cut |
| testament, boasts, renowned for, exemplifies | rewrite plainly |

**Tier 2 (review, keep only if earned):** crucial, key, vital, significant,
essential, comprehensive, dynamic, innovative, optimize, rich, seamlessly.
Prefer a concrete claim over the adjective.

## AI-tell banlist

These patterns read as machine-generated. Avoid each one.

- Antithesis scaffolding: "it's not just X, it's Y," "not only X but also
  Y." Say the point directly.
- Rule-of-three padding: "faster, cleaner, and more maintainable." Keep
  only the items that carry weight.
- Encompassing opener: "Whether you are new or experienced, ...". Cut the
  framing.
- Mechanical transitions as sentence openers: "Furthermore," "Moreover,"
  "Additionally." Start with the subject.
- Throat-clearing: "It's important to note that," "It's worth mentioning."
- Scene-setting intros: "In today's fast-paced development landscape."
- Vague attribution: "studies show," "users report" without a real,
  checkable source. Cite the specific source or cut the claim.
- Copula avoidance: "serves as," "stands as," "represents a shift" where
  "is" is correct. Use "is."
- Curly quotes. Use straight quotes.

## Checker script

`scripts/readability.py` is a dependency-free, heuristic checker — it flags
candidates for you to judge, it does not grade prose automatically. Run it
on any draft:

```bash
python3 .claude/skills/writing/scripts/readability.py path/to/doc.md
# --strict exits non-zero on a hard fail (em dash, semicolon, ALL CAPS,
# Tier 1 word, sentence over 25 words). Use in a hook or CI.
```

It masks frontmatter and fenced/inline code (preserving line numbers), then
reports:

- **Flesch Reading Ease** and Flesch-Kincaid grade. Aim for reading ease of
  50 or higher and grade 12 or lower.
- **Long sentences** (over 25 words, STE100's descriptive-sentence ceiling)
  with line numbers.
- **Passive-voice hits** (heuristic: "is/are/was/were/been" + a past
  participle). Not every hit is wrong — a genuine passive is sometimes the
  clearest option — but check each one against rule 8.
- **Sentence-initial gerunds** ("Configuring the store requires..."),
  which STE100 discourages as a subject in place of a real noun or
  imperative.
- **Noun-cluster candidates**: runs of four or more consecutive nouns with
  no article or preposition. Approximate — English tags nouns and
  adjectives the same way, so judge each hit; STE100's actual limit is
  three nouns in a row.
- **Long words** (four or more syllables), as an Orwell-rule-2 nudge, not a
  hard fail.
- Every **hard ban** hit (em dash, semicolon, ALL CAPS) with line numbers.
- **Tier 1 vocabulary** (fix) and **Tier 2 vocabulary** (review)
  separately.
- **Terminology consistency**: known misspellings or inconsistent casing of
  tiddly-specific terms (`Tiddlywiki` instead of `TiddlyWiki`,
  `syncadapter` instead of `syncadaptor`, `tauri` mid-sentence instead of
  `Tauri`), sourced from the vocabulary fixed in `AGENTS.md`.

A clean draft reports no hard fails and a Flesch Reading Ease at or above
50. Passive-voice and noun-cluster hits are review signals, not hard
fails — some are the right call; the script only surfaces candidates.

## Revision pass

Run this against any draft before you return it.

1. Run the checker script. Fix every hard ban and Tier 1 word, and pull
   long sentences apart.
2. Check every passive-voice hit: rewrite to active unless the actor is
   genuinely unknown or irrelevant.
3. Check every noun-cluster hit: break it into a phrase with articles and
   prepositions.
4. Check every terminology-consistency hit against `AGENTS.md`'s actual
   spelling of the term.
5. Remove any sentence that restates a point already made.
6. Verify every claim is checkable against the source (the code, the
   commit, the linked doc) — do not assert behavior you have not read.
