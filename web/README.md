# tiddly.app

The website for Tiddly: the landing page and the docs, built with [Docusaurus](https://docusaurus.io/). It uses the design tokens and icons in `../design`.

```bash
npm ci
npm start      # dev server on http://localhost:3002
npm run build  # static site in build/
```

## Deploy

`.github/workflows/deploy-web.yml` builds the site and uploads `build/` to the `tiddly` Cloudflare Pages project with wrangler. A push to `main` deploys https://tiddly.app. A pull request to `main` deploys a preview to the `preview-<PR number>` branch alias. The workflow reads two repository secrets: `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

## Maintaining the plugin reference

The user guides live in `docs/`. Choose a tutorial for a guided exercise, a how-to guide for a task, a reference for lookup or an explanation for background. Keep established URLs when moving sidebar entries.

For a new built-in plugin, add a page in `docs/reference/plugins/` and an entry in `src/components/PluginIndex/entries.ts`. The sidebar discovers the page automatically. Include the pack title, callable symbols, defaults, side effects, host requirements and a small example. Distinguish author hooks from build-specific integrations. Check against both the registry and the generated plugin packs, including modules outside Settings.

Run `npm test` to check registry and anchor coverage, then `npm run build`, `npm run typecheck` and `npm run qa -- -g 'docs:'` to check the site and the desktop and phone navigation paths.

## Hosted service and plugin guides

The hosted service and plugin authoring guides use separate sidebars in `sidebars.ts`. Link between them and the main docs with relative Markdown paths. Keep hosted features scoped to the clients that support them. Recheck plan messages and public/private boundaries when service behavior changes.

The seven downloadable packs in `static/examples/` accompany `docs/authoring/`. Keep the examples and their source snippets in sync. Run `npm test -- tests/plugin-doc-examples.test.ts tests/docs-integrations.test.ts` from the repository root to validate and boot them with TiddlyWiki. The integration tests use the generated Org-mode pack from the wiki build. The website tests check symbol links and download navigation.

Keep the four records in `static/examples/field-notes.json` aligned with the expected results in `docs/advanced/`. Run `npm test -- tests/advanced-docs.test.ts` from the repository root after changing the examples. The test renders code blocks from those pages in TiddlyWiki and runs the dashboard actions.

`docs-search-plugin.ts` builds a SQLite full-text index (FTS4) from the listed docs. The navbar's search box and `/search/` load it with sql.js on first use and match queries in the browser. Add field and widget names to the owning page and to the catalog if they need direct section links.

When updating built-in APIs, pin the Implementation and Related tests links to the same reviewed commit. Check the version and verification section in `docs/reference/compatibility.md` and document any change in runtime requirements.

After building, run `python3 scripts/check-docs.py` in `web/`. The deployment workflow uses this check for navigation within two static links of the homepage, canonical URLs, unique headings, titles and descriptions, sitemap and search coverage, example downloads and internal documentation fragments. Pull request builds set the robots metadata to `noindex`. The app shell sets its own HTTP header.

## After a documentation release

Check the live canonical links and redirects on the overview, hosted service, authoring and plugin catalog pages. Verify that the [sitemap](https://tiddly.app/sitemap.xml) includes the new public docs, then inspect representative URLs in Search Console. Keep private app routes and preview deployments out of search results.

Record impressions, clicks and the selected canonical for the main landing pages. Compare equivalent 28-day periods once the new pages have been indexed. Group queries by the user’s goal, such as transferring a single-file wiki, publishing a wiki or developing a widget. Use overlapping queries to find duplicate answers and recurring support questions to identify gaps.
