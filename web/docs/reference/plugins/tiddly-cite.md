---
description: "Cite sources from Zotero or library files, format them in a citation style and build a bibliography."
title: "Citations plugin API for TiddlyWiki"
sidebar_label: "Citations"
---

# Citations

Cite sources from Zotero or library files, format them in a citation style and build a bibliography.

**Plugin**  `$:/plugins/tiddly-cite`

**Current build** · The citation syntax needs the parser. Keep the original keys when you move notes to a wiki without it.

For setup steps, see [cite sources with Zotero](../../guides/cite-with-zotero.md).

## tiddly-cite

Use Pandoc citation syntax in wikitext and in the editor:

| Write | Result in APA |
| --- | --- |
| `[@smith2024]` | (Smith, 2024) |
| `[@lee2020, p. 12]` | (Lee, 2020, p. 12) |
| `[@lee2020; @smith2024]` | (Lee, 2020; Smith, 2024) |
| `[-@smith2024]` | (2024) |
| `@smith2024 shows` | Smith (2024) shows |

The parser generates `<$tiddly-cite>` with `source` (the original text, default empty) and `items` (a JSON array of parsed citations, default `[]`). Prefer the syntax above so the parser builds the array. Tiddly formats all citations in one tiddler in one batch.

A bare `@word` that no source knows stays plain text. This keeps email addresses and handles readable.

## Sources

Tiddly looks up a citation key in this order:

1. Library files: BibTeX, BibLaTeX, RIS or CSL JSON files that you add in the settings.
2. Zotero, when **Use Zotero on this computer** is on. Zotero must be running with the Better BibTeX add-on.
3. Saved copies: the CSL JSON on each `@key` reference tiddler.

Library files must be UTF-8 text. In a CSL JSON file, the `citation-key`, `citekey` or `citationKey` of an item is its citation key; otherwise its `id` is. Tiddly skips an entry that it cannot read or that has no key, and the settings show how many it skipped. Zotero's own JSON formats, such as BetterBibTeX JSON, are not CSL JSON.

A RIS record without an `ID` line gets a key such as `Smith_2024_3f9a2c`. The last part comes from the type, authors, date, titles, publisher, edition, volume, issue, pages, DOI and URL, so a record keeps its key when you add or move other records. Records that match in all of these fields get the same key with a letter added from the second one on, so their order decides which is which. If you change one of these fields, the record gets a new key. Add an `ID` line to choose the key yourself.

RIS records without an `ID` now get a generated key, so a citation written with the older `author_year` key must be picked again.

A date that is not a number, such as `year={in press}` or `Spring 2018`, prints as you wrote it. A RIS date such as `2024/03/12/` is read as year, month and day. Maths in a BibTeX title shows as Unicode where possible, such as ¹⁴C. Fractions and roots stay as TeX.

When Zotero is closed, Tiddly formats citations from saved copies. A citation formatted this way gets the `tiddly-cite-saved` class and a tooltip that says why. The source list belongs to each wiki.

If Zotero does not have a key, Tiddly asks for that key again only after you return to the Tiddly window from another app.

## Reference tiddlers

The first time a note cites a key, Tiddly creates a reference tiddler with the title `@key` and the tag `$:/tags/Reference`. Its fields:

| Field | Value |
| --- | --- |
| `cite-key` | The citation key |
| `cite-csl` | The CSL JSON of the source, used as the saved copy |
| `cite-entry`, `cite-intext`, `cite-style` | The formatted reference, the in-text citation and the style that made them |
| `cite-authors`, `cite-year`, `cite-title` | Author, year and title. The offline bibliography sorts by author and year |
| `cite-doi`, `cite-url` | Present when the source has them |
| `zotero-key` | Present when the source came from Zotero |
| `cite-pdf` | Optional. The title of the PDF tiddler for this source |

If you already have a note with that title, Tiddly keeps its text and tags, and adds the `$:/tags/Reference` tag and these fields. While `@key` is in the trash, Tiddly does not create it again.

Reference tiddlers do not appear in the inbox.

Text from a library is shown as plain text with its citation formatting. It is not read as wikitext. Only `http` and `https` links stay links, and they never open in place of the wiki.

## Source panel

Each reference tiddler shows a **Source** panel under its body:

- **Source**: the formatted reference.
- **PDF**: the tiddler named in `cite-pdf`, or else `<citekey>.pdf` if it exists. **Read beside notes** opens it with `<$action-pdf-open-beside>` from the [PDF plugin](./tiddly-pdf.md). Without a PDF, a list lets you link one of the wiki's PDF tiddlers.
- **Annotations**: the PDF's `pdf-annotation` tiddlers in page order.
- **Literature notes**: tiddlers whose `zettel-source` is the PDF or the reference.
- **Notes that cite this source**: non-system tiddlers whose text contains `@citekey`.

## tiddly-bibliography

The global procedure `<<bibliography "[tag[Chapter]]">>` wraps the widget. The optional `filter` selects **notes that contain citations**. Omit it to collect citations from the current tiddler. To combine citations from several chapters, use `<$tiddly-bibliography filter="[tag[Chapter]]"/>`. The procedure also renders in the editor preview.

Without the native renderer, the bibliography uses the cached `cite-entry` fields of the reference tiddlers (tag `$:/tags/Reference`).

## Export

PDF, Word, HTML, LaTeX, Typst, OpenDocument and EPUB exports, and the live preview, contain formatted citations in your citation style. The reference list is where `<<bibliography>>` is, or at the end when the note has none. Markdown export keeps `[@key]` for Pandoc. Citations in Org notes stay as written. Export is in the desktop app only.

## Editor

- Type `[@` to open the citation picker. It searches your library files and Zotero. **Pick in Zotero…** opens the Zotero citation dialog. **Citation settings…** opens the settings.
- The editor shows each citation as a chip with its formatted text. Put the cursor on the chip to edit the source.

## Settings

Open **Citation settings** from the command palette or from the picker. The dialog has three sections:

- **Zotero**: the **Use Zotero on this computer** switch and the Zotero status.
- **Library files**: the files Tiddly reads. **Add library file…** adds one.
- **Formatting**: the citation style and **List references at the end of notes**.

| Config tiddler | Value |
| --- | --- |
| `$:/config/tiddly-cite/style` | A bundled style id, or the path of a `.csl` file. Empty means `apa`. |
| `$:/config/tiddly-cite/auto-bibliography` | `yes` lists the references under every note that cites a source. |

Bundled styles: `apa` (APA 7th edition), `chicago-author-date`, `harvard-cite-them-right`, `ieee` and `nlm-citation-sequence` (Vancouver).

## Example

```text
Spacing works [@smith2024], but see @lee2020.

<<bibliography>>
```

Use keys from your own library in place of `smith2024` and `lee2020`.

## Check the offline bibliography

Cite the same key in two chapters and select both with the chapter filter. The cached bibliography removes duplicate keys and orders entries by `cite-authors` and `cite-year`. If an entry disappears offline, inspect `cite-entry` on the `@key` tiddler.

Widget modules in this build — `$:/plugins/tiddly-cite/cite.js`, `$:/plugins/tiddly-cite/bibliography.js`.

Additional bundled modules for inspection — `$:/plugins/tiddly-cite/cite-rule.js` (wikirule), `$:/plugins/tiddly-cite/startup.js` (startup), `$:/plugins/tiddly-cite/settings.js` (startup).

[Implementation](https://github.com/tznc/tiddly/blob/a56a1947af3ebe27ba2144ad920689dff97e0c78/src/wiki/plugins/tiddly-cite/index.ts) · [Related tests](https://github.com/tznc/tiddly/blob/a56a1947af3ebe27ba2144ad920689dff97e0c78/tests/cite.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
