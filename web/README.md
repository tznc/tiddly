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
