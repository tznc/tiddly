---
description: "Connect Zotero or a library file, cite sources in notes and add a bibliography."
---

# Cite sources with Zotero

Tiddly formats citations from your Zotero library or from library files. This guide connects a library, cites a source and adds a bibliography.

## Before you start

- Use the desktop app. The web app on tiddly.app has no citations.
- Install [Zotero](https://www.zotero.org/) and the [Better BibTeX](https://retorque.re/zotero-better-bibtex/) add-on. Better BibTeX gives each item a citation key, such as `smith2024`.
- Keep Zotero open while you write. Tiddly reads your library through Zotero on this computer. It sends nothing over the internet.

If you do not use Zotero, export a BibTeX, BibLaTeX, RIS or CSL JSON file from your reference manager instead.

## Connect your library

1. Open the command palette and run **Citation settings**.
2. Under **Zotero**, turn on **Use Zotero on this computer**. The status line reads "Zotero is running with Better BibTeX."
3. Optional: under **Library files**, click **Add library file…** and select a file.
4. Under **Formatting**, select a **Citation style**. The default is APA 7th edition.

Tiddly keeps these settings for each wiki.

## Cite a source

1. Open a note in the editor and type `[@`.
2. Type part of an author, title or key. Select a source from the list. To use the Zotero search dialog, select **Pick in Zotero…**.
3. The editor shows the citation as formatted text, such as "(Smith, 2024)". Put the cursor on it to add a page: `[@smith2024, p. 12]`.
4. To add a second source, put the cursor before the closing `]`, type `; @` and part of the next source, then select it.

For the full syntax, see the [Citations reference](../reference/plugins/tiddly-cite.md#tiddly-cite).

## Add a bibliography

Type `<<bibliography>>` where the reference list belongs. It lists every source the note cites.

To list references under every note that cites a source, turn on **List references at the end of notes** in the settings.

## Link a source to its PDF and notes

Tiddly creates a reference tiddler, such as `@smith2024`, for each cited source. Open it to see the Source panel.

1. Import the PDF. Name it `smith2024.pdf`, or choose it in the panel's PDF list and click **Link**.
2. Click **Read beside notes** to read the PDF next to a literature note.
3. Quotes that you annotate in the PDF, literature notes and notes that cite the source appear in the panel.

## Write without Zotero open

Tiddly saves a copy of each cited source on its reference tiddler. When Zotero is closed, Tiddly formats citations from those copies. Point to a citation to see the tooltip that explains this. Open Zotero to search for new sources again.
