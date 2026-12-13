# tiddly.app

The website for Tiddly: the landing page and the docs, built with [Docusaurus](https://docusaurus.io/). It uses the design tokens and icons in `../design`.

```bash
npm ci
npm start      # dev server on http://localhost:3002
npm run build  # static site in build/
```

## Deploy

`.github/workflows/deploy-web.yml` builds the site and uploads `build/` to the `tiddly` Cloudflare Pages project with wrangler. A push to `main` deploys https://tiddly.app. A pull request to `main` deploys a preview to the `preview-<PR number>` branch alias. The workflow reads two repository secrets: `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
