---
name: web-qa
description: >-
  Screenshot-verify the tiddly.app site (the Docusaurus build in web/) with
  Playwright, in both themes at desktop and phone sizes, and publish the
  captures as an Artifact gallery. Use on /web-qa, when asked to QA or
  screenshot the website or docs, and proactively after changing web/src/**,
  web/docs/**, web/docusaurus.config.ts or design/tokens.css, before
  reporting done.
---

# Web QA (screenshot-verified site checks)

The specs drive the production build, not the dev server. `npm run serve`
serves `web/build/`, so a stale or partial build gives stale screenshots.

## Steps

1. **Build.** From `web/`, run `npm ci` once. Run `npm run build` after every
   change.
2. **Pick or write a spec** in `web/qa/<area>.spec.ts`. Extend an existing
   file before you add a new one. Use `getByRole`, `getByLabel` and
   `getByText` locators. Keep real `expect(...)` assertions in the spec. They
   prove the state before the capture.
3. **Capture with expectations.** `capture(page, { name, expectations })`
   in `qa/capture.ts` writes `<name>-<theme>.png` and a `.json` to
   `web/qa/.shots/`, or to `QA_OUT`. Name captures
   `<area>-<NN>-<what-it-shows>-${info.project.name}`. Give one to three
   plain claims about what the picture shows.
4. **Run both themes.** The `desktop` project is 1440×900 and the `phone`
   project is 390×844.

   ```bash
   cd web
   rm -rf qa/.shots
   QA_THEME=light npm run qa -- --trace off
   QA_THEME=dark npm run qa -- --trace off
   ```

   Add `--grep <area>` to run one area. Playwright starts
   `npm run serve` on port 3003, or reuses a server already on that port.
5. **Verify every capture.** Read each `.json`, then open its `.png` with the
   Read tool. Confirm or refute each claim. Check the fonts, the ground
   colour in each theme, clipped text and overflow on the phone. A passing
   spec can still render a broken page. Treat that as a bug.
6. **Show the result as an Artifact.** Build the gallery, then publish the
   folder with `publish_files`:

   ```bash
   cd web
   npm run qa:gallery -- --title "tiddly.app QA: <change>"
   ```

   The command writes `web/qa/.shots/gallery/index.html` and copies the PNGs
   beside it. Publish `index.html` and every PNG with their file names as
   `as`. Before you build the gallery, add an `"issue"` string to the `.json`
   of any capture that failed a claim. The gallery flags it. Give the user
   the link and name each failed claim.

## Finish

Run `npm run typecheck` and `npm test` in `web/`. Keep the specs. `web/qa/`
is a growing visual-regression library, not scratch.
