---
name: app-qa
description: >-
  Visually verify tiddly UI/behavior changes by driving the real app (real
  Tauri IPC dispatched to real Rust via the vitest N-API bridge, jsdom-rendered
  React shell, real TiddlyWiki booted inside its iframe) with
  @testing-library/user-event and capturing before/after screenshots through
  the Chromium rasterization harness in scripts/screenshot/. Use explicitly
  when the user runs /app-qa or asks to screenshot, QA, or visually check a
  behavior. ALSO use proactively, without being asked, right after
  implementing or modifying anything that changes rendered UI or user-facing
  interaction: components under src/components/**, src/wiki/plugins/**,
  Wiki.tsx/App.tsx, or Tauri commands in src-tauri/src/lib.rs that back a UI
  flow. Do this before telling the user the change is done.
---

# App QA (screenshot-verified behavior checks)

## When to use

- User invokes `/app-qa`, optionally naming a flow or component ("app-qa the
  sidebar", "app-qa deleting a tiddler").
- Proactively, immediately after an Edit/Write that changes UI-affecting code
  in `src/components/**`, `src/wiki/plugins/**`, `src/App.tsx`, `src/Wiki.tsx`,
  or a `tw_*`/`semantic_search`/`rag_*` Tauri command in `src-tauri/src/lib.rs`
  that a UI flow depends on — don't wait to be asked.

## Where QA scripts live

Use the QA scripts under `scripts/`, and put new ones there. Do not add QA or
screenshot scripts under `web/`, `tests/` or next to source files.

- `scripts/screenshot/specs/`: desktop app specs (this skill), run with
  `npm run screenshot`.
- `scripts/screenshot/web/`: Playwright QA scripts for tiddly.app and the web
  app, run with `npm run qa:web` (see the web-qa skill).

A QA script never skips itself (no `test.skip`, `skipIf` or `runIf`). A script
that needs a service, such as the local Supabase stack, fails with a clear
error when the service is missing. Leave a project out of a script with
`testIgnore` in the Playwright config, not with a skip in the script.

## Delegate grunt work and discovery to cheaper subagents

Most of the cost of an app-qa run is search and mechanical legwork, not
judgement. Push that to subagents on a cheaper model (`Agent` with
`model: "haiku"`, or `"sonnet"` when the answer needs some reasoning) and keep
the expensive context for the parts that actually need it. Run independent
delegations in parallel in a single message.

Good candidates — hand these off:

- **Finding prior art.** Which `tests/*.test.tsx` scenario already builds the
  wiki state this spec needs; whether a spec under `scripts/screenshot/specs/`
  already covers this flow; which spec is the closest shape to copy. Use
  `Explore` — it's read-only and returns the conclusion instead of dumping
  files.
- **Locating selectors and wiring.** The button title/text, accessible role,
  or `data-testid` to drive; which component renders a given piece of copy;
  which Tauri command (`bridge.ts` → `lib.rs`) a changed UI flow actually
  calls.
- **Tracing dispatch gaps.** If a flow calls a bridge method with no handler
  wired up, have a subagent find the corresponding `lib.rs` command and the
  nearest existing `tw_*` handler to model the new one on.

Keep these yourself — they are the skill, not the legwork:

- Deciding what behavior to verify and what the `expectations` should claim.
- Writing the spec and driving the flow with `userEvent`.
- **Step 5 verification.** Read the PNGs yourself. The whole point is that the
  agent shipping the change looks at the pixels; a subagent's "looks fine" is
  not that.
- The final report to the user.

## Ground rule: userEvent only, never fireEvent

Every interaction inside a spec must go through
`@testing-library/user-event` (`userEvent.setup()`, then `user.click`,
`user.type`, `user.keyboard`, `user.hover`, `user.tab`, ...). Never use
`fireEvent` for driving the scenario.

`fireEvent` dispatches one synthetic DOM event. `userEvent` replays the
sequence a real user actually produces — pointerdown, focus, pointerup,
click; or a real per-character sequence of keydown/input/keyup for typing.
TiddlyWiki's own click/keyboard handling and any Radix-based shell components
key off that full sequence. A spec that drives state with `fireEvent.click`
can look green while the real app is broken for a real user clicking the
same button — it defeats the point of this skill. `tests/tiddlers.test.tsx`
is the existing worked example (`user.click`, never `fireEvent`) — follow
its pattern.

## How the harness works

This app already has the hard part built for the regular test suite
(`tests/setup.ts`, `tests/test-utils.ts`); this skill only adds the
screenshot/rasterization layer on top of it.

1. `tests/setup.ts` mocks `@tauri-apps/api/core`'s `invoke` to dispatch to
   `src-tauri/target/index.cjs` — a real N-API build of the Rust backend
   (`cargo build --lib --features vitest`, produced by `npm run pretest`).
   This is real Rust dispatch, not a hand-mocked backend: `WikiStore`, disk
   I/O, and tiddler seeding all run for real.
2. `TestWiki` (`tests/test-utils.ts`) creates a real temp wiki folder,
   drives `openDesktopPath`, and loads the iframe with the **real** built
   `public/wiki/index.html` (same file the actual app ships) via a
   `file://` URL — no mocked ShowWorkspace-equivalent, the real TiddlyWiki
   boots inside jsdom (`runScripts: "dangerously"`).
3. `wiki.open()` returns `{ iframe, iframeDoc, iframeBody, iframeQueries,
   iframeWin, user }` — `iframeQueries`/`user` are scoped to the wiki
   iframe's own document, since that's where all tiddler UI lives (sidebar,
   story river, editor). The outer `render(<App/>)` document is the React
   shell chrome around it (onboarding screen, wiki mount point).
4. `captureDocument(doc, { name, expectations })`
   (`scripts/screenshot/capture.ts`) serializes whichever `Document` you
   pass — `iframeDoc` for wiki-UI captures, the global `document` for
   shell-only captures like onboarding — inlines the app's actually-compiled
   CSS (`scripts/screenshot/build-css.mjs`, run through the real
   `postcss.config.cjs` + `tailwind.config.cjs` pipeline, not a
   reimplementation of it), and hands the result to headless Chromium
   (`playwright-core`) purely to rasterize it into a PNG. jsdom itself never
   paints a pixel; Chromium is only there for the pixels. It also writes
   `<name>.json` next to the PNG recording the `expectations` you passed.

Real Rust dispatch requires `npm run pretest` to have built
`src-tauri/target/index.cjs` first — same precondition the rest of the test
suite already has (`vitest.config.ts`'s `tests/setup.ts` requires that file
unconditionally). If it's missing, `npm run pretest` will say so.

## Known limitation: some shadcn color utilities don't compile yet

`src/theme.css` defines the shadcn color tokens (`--primary`, `--background`,
`--foreground`, etc.) but is not imported by `src/main.tsx`/`src/App.css`,
and nothing maps those custom properties into Tailwind's `--color-*`
namespace via `@theme inline`. Classes like `bg-primary`,
`text-primary-foreground`, and `text-muted-foreground` (used in
`src/components/button.tsx` and elsewhere) currently compile to nothing —
`scripts/screenshot/.generated/app.css` has no rule for them, so elements
using only those classes render with no background/text color in a
screenshot (and, as far as this compiled CSS shows, in the real running app
too). This is a pre-existing gap in the app's CSS wiring, not a bug in this
harness — don't spend time debugging capture.ts if a screenshot shows an
unstyled shadcn-colored element; check whether the class you're relying on
actually has a rule in `scripts/screenshot/.generated/app.css` first. Fixing
the theme wiring is a separate, larger task — flag it if you hit it, don't
fix it as a side effect of an unrelated app-qa run.

## Steps

1. **Identify the behavior to verify.** From the user's ask, or from the
   file(s) you just changed, work out which user-facing flow changed. Search
   `tests/*.test.tsx` for a scenario that already sets up the right wiki
   state (`TestWiki`, `twPutTiddler`, etc.) and reuse that setup instead of
   inventing your own — it's already proven to work against the real
   backend. Delegate that search to an `Explore` subagent per the section
   above; do the "which behavior matters" call yourself.

2. **Write or extend a spec** under `scripts/screenshot/specs/<slug>.spec.tsx`.
   One spec per behavior/flow. If an existing spec already covers this flow,
   add capture steps to it rather than duplicating the wiki setup in a new
   file. Shape:

   ```tsx
   import { render } from "@testing-library/react";
   import { it, expect } from "vitest";
   import App from "../../../src/App";
   import { TestWiki, Verifier } from "../../../tests/test-utils";
   import { captureDocument } from "../capture";

   it("captures <the behavior>", async () => {
     render(<App />);
     const wiki = new TestWiki();
     // ... real wiki setup via TestWiki/src/lib/api ...
     const { iframeDoc, iframeQueries, user } = await wiki.open();

     // Real DOM assertions -- these prove the state is correct BEFORE capturing.
     // Separate from `expectations` below, which are about the picture, not the DOM.
     await iframeQueries.findByText("...");
     await captureDocument(iframeDoc, {
       name: "<slug>-01-before",
       expectations: ["Plain-English claim about what this screenshot should show visually."],
     });

     // Drive the flow -- ONLY user.* calls, never fireEvent.
     await user.click(await iframeQueries.findByTitle("...", { selector: "button" }));
     await iframeQueries.findByText("..."); // wait for the resulting DOM change
     await captureDocument(iframeDoc, {
       name: "<slug>-02-after",
       expectations: ["What changed, stated as a visual claim about the after image."],
     });

     wiki.disposeWikiShellIframe();
   }, 60000);
   ```

   `scripts/screenshot/specs/delete-tiddler.spec.tsx` is a worked example
   (mirrors the proven flow in `tests/tiddlers.test.tsx`: click "All", open
   "More actions", click "Delete this tiddler", confirm via the disk state
   with `Verifier.tiddlerContains`). Copy its shape for tiddler-list flows;
   for onboarding/shell-only flows, capture the global `document` instead of
   `iframeDoc` (no `wiki.open()` needed).

   Give every capture a numbered, descriptive `name` — that string becomes
   the PNG (and manifest JSON) filename: `<slug>-<NN>-<what-it-shows>`.

3. **`expectations` are for the picture, not the DOM.** `captureDocument`
   requires a non-empty `expectations: string[]` — plain-English claims
   about what a viewer should be able to confirm by *looking at the
   screenshot* (colors, layout, which button is visible, what a list shows).
   These are not code assertions; `capture.ts` does not execute them, it
   only writes them to `<name>.json` next to the PNG so step 5 has a
   concrete checklist instead of "eyeball it and hope you notice something
   wrong." Keep the real `findBy*`/`expect` calls in the spec body too —
   the two are complementary, not a replacement for each other.

   **At most 3 expectations per capture** — `captureDocument` throws past 3.
   If a screenshot genuinely needs more, that's a sign it's showing more
   than one thing: take a second capture with its own `name` and split the
   claims across the two.

4. **Run it.**
   - First run in a session, or after touching `src-tauri/src/lib.rs`, or
     adding new Tailwind classes: `npm run screenshot` (compiles the CSS,
     runs every spec — slow but complete).
   - Fast iteration on one spec once the CSS is already built:
     `npx vitest run --config vitest.screenshot.config.ts scripts/screenshot/specs/<slug>.spec.tsx`
   - If only Tailwind classes changed (no Rust change):
     `npm run screenshot:css` first, then the targeted vitest run above.

5. **Verify each screenshot against its expectations before saying the task
   is done.** For every capture: read
   `scripts/screenshot/.generated/<name>.json` for its expectations list,
   then read `scripts/screenshot/.generated/<name>.png` (multimodal Read)
   and go through the list confirming or refuting each one against what the
   image actually shows. A spec whose `expect`/`findBy*` calls all passed
   can still render a visibly broken layout or missing state — that's a
   real bug to fix, not a false alarm.

6. **Show the result as an Artifact.** Build a gallery page from the run's
   PNGs and manifests, then publish it:
   `npm run qa:gallery -- scripts/screenshot/.generated --title "<flow>: before and after"`
   writes `index.html` and a copy of each PNG to `.generated/gallery/` and
   prints the file list. Publish that folder with the artifacts server's
   `publish_files` (each file at its own name; on a rerun pass the artifact's
   `slug` and `base_version` to update the same page). Before publishing, add
   an `issue` to the `.json` of any capture whose expectation didn't hold, so
   the gallery flags it. Give the user the link and name each failed
   expectation in the reply.

## Keep specs around

`scripts/screenshot/specs/` is a growing visual-regression library, not a
scratch directory. Don't delete a spec after using it — if a later change
touches the same flow, extend its capture steps instead of writing a
near-duplicate file. `scripts/screenshot/.generated/` (PNGs, manifests,
compiled CSS) is gitignored scratch output, regenerated by
`npm run screenshot`.

## Real app: the e2e suite

The steps above render the shell in jsdom. To check a flow in the real app
(native window, WebKitGTK webview, menus and the folder dialog), use the
Playwright suite in `e2e/`. Its `README.md` has the build and run commands.

1. Build the debug app with the plugin: `cd e2e && npm ci && npm run build:app`.
   Build it again after each change to `src/` or `src-tauri/`.
2. Write ad-hoc QA specs under `e2e/qa/`: extend the spec for the area, or
   add one. CI does not run `e2e/qa/`. Put a spec in `e2e/tests/` only when
   it checks a new **critical user flow** (for example, create a wiki and
   write a tiddler in it). CI runs every spec there and each must pass.
   Act only through user actions, and check the result on disk too.
3. Run it under Xvfb:
   `xvfb-run -a -s "-screen 0 1280x800x24" npx playwright test qa/<spec>`
   (all QA specs: `npm run qa`; the critical flows: `npm test`).
4. Check each `e2e/.shots/<name>.png` against `<name>.json`, as in step 5.
5. For a change that talks to Anki, also run `./e2e/anki/real-anki.sh`
   (real Anki with AnkiConnect, no display needed). See `e2e/README.md`.
