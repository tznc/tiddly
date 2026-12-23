---
description: Practice the public publishing preview with two disposable tiddlers and check exclusions without publishing the wiki.
---

# Rehearse a publication

Use a [practice wiki](../tutorials/first-wiki.md) on desktop. You’ll check what happens when two notes have different audiences. This exercise ends at the preview. Sign-in and a claimed username may be required.

## Create two notes

Save this text as `audience.json`. [Import the file](../guides/import-tiddlers.md) into the practice wiki.

```json
[
  {"title":"Field guide","text":"Meet at the north gate."},
  {"title":"Planning draft","tags":"private","text":"Bring the spare map."}
]
```

Find both notes in the app. Planning draft is an ordinary saved tiddler. Its name alone does not exclude it.

## Compare the selections

1. Open **File → Publish to the Web…**. Leave the exclusion field set to `private`.
2. Look for **Field guide** in the public list. Expand the left-out list and find **Planning draft** with the excluded tag.
3. Replace `private` with `internal`. Planning draft now appears in the public list because it lacks that tag.
4. Change the field to `private, internal`. Planning draft moves back to the left-out list.

Close the dialog without choosing Publish or Republish. The notes remain in the wiki. When you’re ready to share a real site, follow the [publication checklist](./publish.md).
