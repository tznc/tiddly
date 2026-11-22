# Tiddly

Tiddly is a desktop app for managing folder-based TiddlyWikis.

Point it at a folder and Tiddly turns it into a living wiki — each note saved as its own file, so your knowledge stays in a plain folder you own. Open an existing wiki to pick up where you left off, or start fresh and let Tiddly seed a new one for you.

## Linting and formatting

Run `npm ci` to install the tools.

| Command                | Purpose                                                    |
| ---------------------- | ---------------------------------------------------------- |
| `npm run lint`         | Run the existing ast-grep rules for wiki plugins           |
| `npm run lint:oxlint`  | Scan JavaScript and TypeScript for correctness issues      |
| `npm run lint:eslint`  | Run ESLint correctness checks on JavaScript and TypeScript |
| `npm run format:check` | Report formatting differences with Biome                   |
| `npm run format`       | Apply Biome formatting                                     |
