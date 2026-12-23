---
description: Look up how Tiddly generates public TiddlyWiki page addresses, home pages, descriptions, links and XML sitemaps.
---

# Public page URLs and search metadata

The **Pages** option in [web publishing](./publish.md) creates an index and a separate HTML page for each included title. **Interactive TiddlyWiki** uses one wiki interface with a separate core script. The per-title URL and sitemap rules below apply to Pages.

## Paths

Under `https://pub.tiddly.app/river-lab/field-notes/`, a title such as `Reed bed` becomes `reed-bed/`. The builder lowercases the title, normalizes Unicode, joins groups of letters and digits with hyphens and trims outer hyphens. Empty results use `page`.

| Included title | Relative path for this set |
| --- | --- |
| `!!!` | `page/` |
| `Field Notes` | `field-notes/` |
| `Field-Notes` | `field-notes-2/` |
| `Index` | `index-2/` |

Titles are processed in sorted order. The first available name wins. Suffixes start at 2. The names `index`, `404`, `style` and `sitemap` are reserved. Adding a conflicting title can change an existing path. Check bookmarks after republishing.

## Index and discovery

| Output | Source |
| --- | --- |
| Site name | Trimmed `$:/SiteTitle` text, falling back to the address slug |
| Home page | First included result of the `$:/DefaultTiddlers` filter, then a list of every included page |
| Page heading | Original tiddler title |
| Search description | Plain text derived from the beginning of the rendered page, shortened for long bodies |
| Canonical link | Absolute public address of the page |
| `sitemap.xml` | Site root and all included page URLs |

Treat the site name as public even when system titles appear in the left-out list. The builder reads site metadata separately. A missing internal target can still reveal the link label. Check descriptions and page source as well as the rendered article.

Give each page a distinct opening sentence. After publication, open the sitemap under the site root and follow one nested URL directly. Search engines decide when to crawl a site and which text to display. If you need access control, use [private sharing](./share.md).
