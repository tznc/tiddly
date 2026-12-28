---
description: Check an Obsidian vault or Logseq file graph in Tiddly desktop and verify Markdown properties, links, attachments and journal dates.
---

# Open an Obsidian vault or Logseq graph

Tiddly desktop can work directly with these Markdown folders. Changes can rewrite existing files. Close other writers, back up the complete folder including hidden configuration, and use an independent test copy. Keep the original available for comparison.

## Pick the correct folder

| Collection | Select the folder containing | Check on disk |
| --- | --- | --- |
| Obsidian vault | `.obsidian/` | Markdown notes with YAML front matter, images and PDFs. Tiddly system state lives under `.tiddly/tiddlers/`. Files in a top-level `exports/` folder are not read as notes, because exported documents go there. |
| Logseq file graph | `logseq/` | `pages/`, `journals/` and `assets/`. Tiddly system state lives under `.tiddly/tiddlers/`. |
| Node.js TiddlyWiki | `tiddlywiki.info` and `tiddlers/` | Use the [native folder guide](./open-tiddlywiki-folder.md). |

Choose **Open Wiki…** or **File → Open…** and select the copied root. Avoid selecting a subfolder such as `pages/`. A Markdown export with no marker directory may open differently. For individual files see [file imports](./import-tiddlers.md).

## Check properties before editing

In a vault, try a disposable `Marsh.md` with this content.

```text
---
tags: [Survey, Field notes]
site: north
---

See [[Estuary]].
```

Search for Marsh. Verify `site` and the two tags using `[tag[Field notes]field:site[north]]`. Check how two notes named Marsh in different folders are addressed. A collision can qualify a title with a folder name. The filename determines the title. A title that a filename cannot hold, such as `Trip: Japan`, is also written to the YAML `title` and read from there until you rename the file. A cosmetic YAML `title` can disappear on save.

In a Logseq graph, try `pages/Marsh.md` instead.

```text
site:: north

- See [[Estuary]].
  - Check tide.
```

Check the leading property and nested bullets. A `title::` property is also omitted on write. Check a journal date against `logseq/config.edn`. The default filename format is `yyyy_MM_dd`. New pages created in Tiddly go under `pages/`, even if you give one a date-like title.

## Verify the round trip

Change one word in the body, close Tiddly and [inspect the diff](./git-backups.md). Reopen the copy in its original application. Compare the property values, multiword tags, nested lists, links, an image and a PDF. Test any application-specific queries or embeds separately. If you depend on an exact source representation, keep the original until the comparison passes.
