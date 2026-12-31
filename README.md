<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="design/brand/logo-dark.png">
  <img src="design/brand/logo-light.png" alt="Tiddly logo" width="128" height="128">
</picture>

# Tiddly

**Your knowledge base in every app and on every device**

[![Join the Discord](https://img.shields.io/badge/Discord-Join%20the%20community-5865F2?logo=discord&logoColor=white)](https://discord.gg/fnknEx6xmR)

[Website](https://tiddly.app) · [Download](https://tiddly.app/download/) · [Web app](https://tiddly.app/web/) · [Docs](https://tiddly.app/docs/) · [Demo video](https://tiddly.app/video/demo.mp4)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="design/readme/overview-dark.webp">
  <img src="design/readme/overview-light.webp" alt="A reading list note open in Tiddly on a computer and on a phone" width="800">
</picture>

</div>

Tiddly is a notes and wiki app for macOS, Windows, Linux, iOS, Android and the web. It is built on [TiddlyWiki](https://tiddlywiki.com), so you can program and customize it. On a computer, your notes are files in a folder that you own. Tiddly works with Markdown and opens Obsidian vaults. The iOS and Android apps are previews.

## Demo

[![Watch the Tiddly demo video](https://tiddly.app/video/demo-poster.jpg)](https://tiddly.app/video/demo.mp4)

## Features

- **Your files, in place.** Open a TiddlyWiki folder, an Obsidian vault or a Logseq graph on a computer. You do not need to import anything or make an account.
- **Markdown.** Write in Markdown or wikitext. Use the rich text editor or the plain source.
- **Over 25 built-in plugins.** Turn on what you need: graph, calendar, journal, PDF annotation, Excalidraw, dashboards, version history and [more](https://tiddly.app/docs/reference/plugins/).
- **AI agents (preview).** Agents read and write your notes. Use Claude Code, Codex, your own API key or hosted models.
- **Encrypted sync.** Your device encrypts notes and attachments before it uploads them to the [hosted service](https://tiddly.app/docs/service/).
- **Sharing and publishing.** Invite people to a wiki, or publish the notes you choose as a website.
- **Export.** Save a wiki as interactive HTML or a static site. Save documents as PDF, Word or LaTeX.
- **Plugin workshop (preview).** Write and preview plugins inside the app. A plugin runs in your wiki only after you approve it.

## Linting and formatting

Run `npm ci` to install the tools.

| Command                | Purpose                                                    |
| ---------------------- | ---------------------------------------------------------- |
| `npm run lint`         | Run the existing ast-grep rules for wiki plugins           |
| `npm run lint:oxlint`  | Scan JavaScript and TypeScript for correctness issues      |
| `npm run lint:eslint`  | Run ESLint correctness checks on JavaScript and TypeScript |
| `npm run format:check` | Report formatting differences with Biome                   |
| `npm run format`       | Apply Biome formatting                                     |

## Testing publishing

`npm run test:publish` publishes a sample wiki in every format to a copy of pub.tiddly.app that runs on your computer, then reads the result in Chromium. It uses the app's own publish code and uploader, the publish Edge Function's code and the pub-worker. A small in-memory stand-in replaces sign-in and the database.

You need the Rust toolchain and Chromium (`npx playwright-core install chromium`). The first run builds the Rust library and installs `cloudflare/pub-worker`; later runs take about a minute. The test needs no account or key, and it fails if anything tries to reach another address.
