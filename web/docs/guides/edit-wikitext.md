---
description: "Test a rich editor round trip with transclusions, filters and custom fields before changing an entire wiki."
---

# Check custom wikitext after editing

Use a copy of a note with representative markup. Keep its original source file for comparison.

1. Record the content type and the value of `$:/config/tiddly/MarkdownStorage`. A value of `yes` can change the stored format on save.
2. Include a macro, a transclusion and a list filter you use frequently. Record the visible result and any custom fields.
3. In Tiddly, change a plain sentence away from those constructs. Wait for the file to update. Compare the original and saved source, including whitespace around block syntax.
4. Reopen the wiki. Check the rendered result and the field values. Repeat in your original TiddlyWiki environment if you switch between editors.

When the rich editor cannot write a note back unchanged, Tiddly shows an **Edit** button that opens the plain source instead.

If a construct changes meaning, restore the source copy with Tiddly closed and use an [external text editor](./external-edits.md) for that note. See the [Editor reference](../reference/plugins/tiddly-editor.md) for the distinction between in-memory text and saved data.
