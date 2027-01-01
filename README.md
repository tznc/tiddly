<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="design/brand/logo-dark.png">
  <img src="design/brand/logo-light.png" alt="Tiddly logo" width="128" height="128">
</picture>

# Tiddly

**Your personal knowledge operating system, on every device**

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
- **Over 25 built-in plugins.** Turn on what you need: graph, calendar, journal, PDF annotation, Excalidraw, dashboards, version history and [more](#plugins).
- **AI agents (preview).** Agents read and write your notes. Use Claude Code, Codex, your own API key or hosted models.
- **Encrypted sync.** Your device encrypts notes and attachments before it uploads them to the [hosted service](https://tiddly.app/docs/service/).
- **Sharing and publishing.** Invite people to a wiki, or publish the notes you choose as a website.
- **Export.** Save a wiki as interactive HTML or a static site. Save documents as PDF, Word or LaTeX.
- **Plugin workshop (preview).** Write and preview plugins inside the app. A plugin runs in your wiki only after you approve it.

## Plugins

Each plugin is built in, and you can turn it on or off for your wiki. The plugins marked preview are off until you turn them on in Settings, under Plugins.

| Plugin                                                                             | What it does                                        | In action                                                                                                                                                                                                                                |
| ---------------------------------------------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Graph](https://tiddly.app/docs/reference/plugins/tiddly-graph/)                   | See how your notes link to each other.              | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-graph-dark.webp"><img src="web/static/img/plugins/tiddly-graph-light.webp" alt="Graph in Tiddly" width="400"></picture>                      |
| [Editor](https://tiddly.app/docs/reference/plugins/tiddly-editor/)                 | Write formatted text without markup on the screen.  | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-editor-dark.webp"><img src="web/static/img/plugins/tiddly-editor-light.webp" alt="Editor in Tiddly" width="400"></picture>                   |
| [Calendar](https://tiddly.app/docs/reference/plugins/tiddly-calendar/)             | Keep events, tasks and reminders beside your notes. | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-calendar-dark.webp"><img src="web/static/img/plugins/tiddly-calendar-light.webp" alt="Calendar in Tiddly" width="400"></picture>             |
| [Boards](https://tiddly.app/docs/reference/plugins/tiddly-board/) (preview)        | Arrange notes as cards in columns.                  | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-board-dark.webp"><img src="web/static/img/plugins/tiddly-board-light.webp" alt="Boards in Tiddly" width="400"></picture>                     |
| [Command palette](https://tiddly.app/docs/reference/plugins/tiddly-cmdk/)          | Find a note or run a command from the keyboard.     | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-cmdk-dark.webp"><img src="web/static/img/plugins/tiddly-cmdk-light.webp" alt="Command palette in Tiddly" width="400"></picture>              |
| [AI Agents](https://tiddly.app/docs/reference/plugins/tiddly-ai/) (preview)        | Ask an agent to read, write and organize notes.     | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-ai-dark.webp"><img src="web/static/img/plugins/tiddly-ai-light.webp" alt="AI Agents in Tiddly" width="400"></picture>                        |
| [Journal](https://tiddly.app/docs/reference/plugins/tiddly-journal/)               | Write one entry for each day.                       | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-journal-dark.webp"><img src="web/static/img/plugins/tiddly-journal-light.webp" alt="Journal in Tiddly" width="400"></picture>                |
| [Canvas](https://tiddly.app/docs/reference/plugins/tiddly-canvas/) (preview)       | Lay notes out on an open canvas beside your text.   | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-canvas-dark.webp"><img src="web/static/img/plugins/tiddly-canvas-light.webp" alt="Canvas in Tiddly" width="400"></picture>                   |
| [Web browser](https://tiddly.app/docs/reference/plugins/tiddly-browser/) (preview) | Take notes on a web page without leaving the app.   | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-browser-dark.webp"><img src="web/static/img/plugins/tiddly-browser-light.webp" alt="Web browser in Tiddly" width="400"></picture>            |
| [PDF](https://tiddly.app/docs/reference/plugins/tiddly-pdf/)                       | Read and annotate PDFs in the wiki.                 | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-pdf-dark.webp"><img src="web/static/img/plugins/tiddly-pdf-light.webp" alt="PDF in Tiddly" width="400"></picture>                            |
| [Flashcards](https://tiddly.app/docs/reference/plugins/tiddly-srs/) (preview)      | Review what you write with spaced repetition.       | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-srs-dark.webp"><img src="web/static/img/plugins/tiddly-srs-light.webp" alt="Flashcards in Tiddly" width="400"></picture>                     |
| [Dashboards](https://tiddly.app/docs/reference/plugins/tiddly-dashboard/)          | Build a home page from tiles.                       | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-dashboard-dark.webp"><img src="web/static/img/plugins/tiddly-dashboard-light.webp" alt="Dashboards in Tiddly" width="400"></picture>         |
| [Org-mode](https://tiddly.app/docs/reference/plugins/tiddly-org/) (preview)        | Give notes task states, priorities and dates.       | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-org-dark.webp"><img src="web/static/img/plugins/tiddly-org-light.webp" alt="Org-mode in Tiddly" width="400"></picture>                       |
| [Excalidraw](https://tiddly.app/docs/reference/plugins/tiddly-excalidraw/)         | Draw diagrams and keep them as notes.               | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-excalidraw-dark.webp"><img src="web/static/img/plugins/tiddly-excalidraw-light.webp" alt="Excalidraw in Tiddly" width="400"></picture>       |
| [Citations](https://tiddly.app/docs/reference/plugins/tiddly-cite/) (preview)      | Cite sources and build a bibliography.              | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-cite-dark.webp"><img src="web/static/img/plugins/tiddly-cite-light.webp" alt="Citations in Tiddly" width="400"></picture>                    |
| [Workflows](https://tiddly.app/docs/reference/plugins/tiddly-workflows/) (preview) | Run actions on a schedule or when you save a note.  | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-workflows-dark.webp"><img src="web/static/img/plugins/tiddly-workflows-light.webp" alt="Workflows in Tiddly" width="400"></picture>          |
| [Workshop](https://tiddly.app/docs/reference/plugins/tiddly-workshop/) (preview)   | Write your own plugins inside the app.              | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-workshop-dark.webp"><img src="web/static/img/plugins/tiddly-workshop-light.webp" alt="Workshop in Tiddly" width="400"></picture>             |
| [Version history](https://tiddly.app/docs/reference/plugins/tiddly-history/)       | Go back to an earlier version of a note.            | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-history-dark.webp"><img src="web/static/img/plugins/tiddly-history-light.webp" alt="Version history in Tiddly" width="400"></picture>        |
| [Documents](https://tiddly.app/docs/reference/plugins/tiddly-docs/)                | Turn notes into a document to share.                | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-docs-dark.webp"><img src="web/static/img/plugins/tiddly-docs-light.webp" alt="Documents in Tiddly" width="400"></picture>                    |
| [Trees](https://tiddly.app/docs/reference/plugins/tiddly-tree/) (preview)          | Plan a long text as a tree of cards.                | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-tree-dark.webp"><img src="web/static/img/plugins/tiddly-tree-light.webp" alt="Trees in Tiddly" width="400"></picture>                        |
| [Inbox](https://tiddly.app/docs/reference/plugins/tiddly-inbox/)                   | Collect notes now and sort them later.              | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-inbox-dark.webp"><img src="web/static/img/plugins/tiddly-inbox-light.webp" alt="Inbox in Tiddly" width="400"></picture>                      |
| [Reminders](https://tiddly.app/docs/reference/plugins/tiddly-reminders/)           | Get a reminder about a note at the right time.      | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-reminders-dark.webp"><img src="web/static/img/plugins/tiddly-reminders-light.webp" alt="Reminders in Tiddly" width="400"></picture>          |
| [Zettelkasten](https://tiddly.app/docs/reference/plugins/tiddly-zettelkasten/)     | Grow short notes into linked ideas.                 | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-zettelkasten-dark.webp"><img src="web/static/img/plugins/tiddly-zettelkasten-light.webp" alt="Zettelkasten in Tiddly" width="400"></picture> |
| [Bullets](https://tiddly.app/docs/reference/plugins/tiddly-bullets/)               | Write an outline where each bullet is a note.       | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-bullets-dark.webp"><img src="web/static/img/plugins/tiddly-bullets-light.webp" alt="Bullets in Tiddly" width="400"></picture>                |
| [All tiddlers](https://tiddly.app/docs/reference/plugins/tiddly-all/)              | Browse every note in the wiki.                      | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-all-dark.webp"><img src="web/static/img/plugins/tiddly-all-light.webp" alt="All tiddlers in Tiddly" width="400"></picture>                   |
| [Tag editor](https://tiddly.app/docs/reference/plugins/tiddly-tag-editor/)         | Change a note's tags in place.                      | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-tag-editor-dark.webp"><img src="web/static/img/plugins/tiddly-tag-editor-light.webp" alt="Tag editor in Tiddly" width="400"></picture>       |
| [Trash](https://tiddly.app/docs/reference/plugins/tiddly-trash/)                   | Get deleted notes back.                             | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-trash-dark.webp"><img src="web/static/img/plugins/tiddly-trash-light.webp" alt="Trash in Tiddly" width="400"></picture>                      |
| [UI kit](https://tiddly.app/docs/reference/plugins/tiddly-ui/)                     | Build plugins that look like the rest of Tiddly.    | <picture><source media="(prefers-color-scheme: dark)" srcset="web/static/img/plugins/tiddly-ui-dark.webp"><img src="web/static/img/plugins/tiddly-ui-light.webp" alt="UI kit in Tiddly" width="400"></picture>                           |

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
