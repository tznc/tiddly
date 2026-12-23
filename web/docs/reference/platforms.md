---
description: Compare reading, editing, saving and exporting TiddlyWiki content in Tiddly desktop, mobile storage and public browser output.
---

# Platform and operation matrix

Use this table to choose a test for a specific wiki. The desktop entries describe client behavior from source. Phone and exported plugin behavior require a separate check on the intended device. See [version and verification](./compatibility.md#version-and-verification).

| Environment | Read | Edit and save | Export or share |
| --- | --- | --- | --- |
| Desktop, native folder | Open the parent of `tiddlers/` | Inspect changed `.tid` files, attachments and [conversion settings](../advanced/storage.md) | [Local HTML or static site](../guides/export-wiki.md). Hosted actions depend on the build. |
| Desktop, single HTML source | Open the original in its usual browser | [Transfer selected JSON](../guides/single-file-tiddlywiki.md) into a separate folder. Changes go to that folder. | Recheck dependencies before generating a new HTML file. |
| Desktop, vault or file graph | Detect the [Markdown folder](../guides/markdown-folders.md) by its marker | Existing Markdown files can be rewritten. Compare properties and links. | Test complex embeds separately. Output parity is unverified. |
| iOS and Android | Wikis use [app storage](../concepts/wiki-folders.md) | Verify a local edit survives reopening. Desktop folder selection and file-drop instructions are unverified here. | Check the installed release before depending on an export or service control. |
| Published Pages | Browser opens a rendered article per included title | Read-only publication. The owner edits the source wiki. | [Republish](../service/publish.md) to update the snapshot. |
| Published interactive wiki | Browser loads a TiddlyWiki interface | A browser edit cannot update the publisher’s source. | Check core and plugin availability before sharing the link. |

## Automated example results

The Node.js TiddlyWiki 5.4.1 tests use the generated Org-mode pack and the downloadable examples. They exercise core behavior without a desktop window or service account.

| Fixture | Operation | Observed result |
| --- | --- | --- |
| [Optional Org-mode control](../authoring/built-in-actions.md#handle-optional-dependencies) | Boot with and without Org-mode | Next state appears with the module. Org-mode unavailable appears without it. |
| Two test books | Invoke the priority action four times on one title | A, B, C, then no priority. The other title stays unchanged. A missing title is never created. |
| [Anchor pack](../authoring/anchor-lab.md) | Render each tagged body in the core engine | All eight produce content. Both book links appear in the tab and column. Host placement needs an app check. |
| [Publication exercise](../service/publication-rehearsal.md) | Build Pages and Interactive output locally | The public sentence appears in each. The excluded sentence appears in neither. |

## Reproduce a compatibility check

Use the [field notes dataset](../advanced/index.md) in a disposable wiki. Record the app version, core version, operating system, enabled packs and storage format. Keep one result for each operation.

1. **Read** — Survey index lists Estuary, Reed bed and Sandbar. Confirm the Field notes tag remains a single value.
2. **Edit** — Change Estuary’s count from 12 to 13. [Sort the counts](../advanced/fields.md) and verify the order remains 3, 7, 13.
3. **Save** — Close the app and reopen the copy. Check the stored value and field type with your original tools when accessible.
4. **Export** — Generate a local export where supported. Open it away from the app. Verify the displayed count and follow a link. A working list cannot prove that a native action works.

Mark unavailable controls separately from failures. Record expected and observed values for each mismatch. Do not extrapolate a desktop result to phone storage or a hosted reader.
