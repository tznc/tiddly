---
description: Host a public TiddlyWiki on pub.tiddly.app, choose pages or interactive output, exclude private notes and manage updates.
---

# Publish a wiki to the web

Publishing puts a public version of your wiki at `https://pub.tiddly.app/<username>/<address>/`. Anyone with the URL can read it. Search engines may index it. For access restricted to named readers use [private sharing](./share.md).

Start from **File → Publish to the Web…**, or choose **Publish to the web…** in the wiki menu or the command palette. The web app cannot publish yet.

## Choose an address and format

1. In the desktop app open **File → Publish to the Web…**. The dialog names the open wiki or sub wiki. If prompted, choose **Sign in to publish**.
2. On first use, enter an available username and select **Claim**. **Address** starts as a short form of the wiki's name. You can change it. Both use lowercase letters and digits with single hyphens between groups. Usernames are 3–30 characters and addresses 1–64. Some names are reserved.
3. Check the entire address. A username of `river-lab` and address of `field-notes` give `https://pub.tiddly.app/river-lab/field-notes/`.

| Format | Reader experience | Best fit |
| --- | --- | --- |
| **Pages** | A web page per tiddler, with individual links | Searchable handbooks and reference sites |
| **Interactive TiddlyWiki** | A single page with wiki navigation | Exploring connected notes in a browser |

**Home page** sets what visitors see first: one of your tiddlers, or a list of all of them. It starts as the first public tiddler in `$:/DefaultTiddlers`. An unedited welcome note is never the starting choice.

## Review before publishing

In **Leave out tiddlers tagged**, enter comma-separated tag names. The initial value is `private`. Keep it in the list if you add exclusions such as `internal`. A match on any excluded tag is enough, regardless of case.

Review the public list and expand the left-out count. Drafts and system titles are excluded from the ordinary page list. An image goes online only if a public tiddler shows it, and has no page of its own. PDFs are left out. Some settings, global macros and other support tiddlers can still contribute to the rendered site. Check [what readers can see](./privacy.md) and remove confidential information from included text, links, fields and attachments.

Choose **Publish** only when the selection is ready. Wait for **Live at**, select **Copy link** and open the link in a signed-out browser. Check the home page, a deep link, images and any templates. Drawings show as pictures. Parts that only work in the app, such as the calendar, show a short note on the site instead. The dialog lists those tiddlers below **Live at**. If this is your first publication, [practice without going live](./publication-rehearsal.md).

## Update or remove a site

For updates, open the same wiki and use the same address. Verify the exclusions again and choose **Republish**. Tiddly uploads a new version before switching the live site. Local edits alone do not update it.

On each device, Tiddly remembers the address, format, home page and exclusions that you last published each wiki with. It asks before a wiki replaces a live site that it did not publish from this device, so two wikis with the same name cannot overwrite each other by accident.

Under **Your published wikis**, find the exact address, select **Unpublish** and confirm. The public URL stops serving the wiki. An address marked **Not live yet** has nothing online because its first upload did not finish. Publish again, or select **Remove** to free the address. Your device’s wiki stays intact. Search results, downloads and third-party copies can outlast the site.

[Public URLs and search metadata](./published-pages.md) · [Troubleshoot publishing](./troubleshoot-publishing.md)
