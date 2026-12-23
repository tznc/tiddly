---
description: Build a Tiddly save transform that changes the copy written to disk, preserve normalized fields and verify the result after reload.
---

# Change the copy sent to disk

The desktop sync adaptor can change the fields it sends to storage. Use this for a storage convention specific to Tiddly. For an edit that a reader should see immediately, use a [field action](../reference/plugin-api/data-and-events.md#updating-a-field).

## Prepare two records

In a disposable native wiki with Markdown storage off, create two wikitext notes titled Transform demo and Transform control. Give each the tag `Field notes` and a custom field `site` set to `north`. Save and inspect the files before installing the example.

<a href="/examples/reading-transform.tid" download>Download reading-transform.tid</a>. Inspect its inner module, which uses `module-type: tiddly-save-transform`. The code is the same as the [transform reference](../reference/plugin-api/modules.md#tiddly-save-transform).

```js
exports.transform = function(title, fields, wiki) {
  if (title !== "Transform demo") return null
  return {...fields, reviewed: "yes"}
}
```

The third argument is the current wiki. This example never writes back into it. Calling a save from inside a transform could trigger further saves. Return a fresh complete record so that titles, text, tags and custom fields survive.

## Inspect the output

1. [Review the pack](../guides/review-plugins.md). The validator can warn about this module type because it is specific to the app. Check the exact spelling and investigate any other findings before approval.
2. After reloading, edit one sentence in each note. Save the final versions. The adaptor skips drafts and can combine several quick writes to the same title.
3. Inspect the folder. Expect `reviewed: yes` on Transform demo only. Both records should still have `site: north` and the multiword tag. The open wiki may still show the original fields.
4. Close and reopen the wiki. Check `[[Transform demo]get[reviewed]]` for `yes`. Check the control for an absent field.
5. Disable the pack before removing the field. Otherwise saving Transform demo can add it again. Remove the two disposable notes when finished.

## Understand the save boundary

Dates become TiddlyWiki timestamp strings, arrays become title lists and undefined fields are omitted before transforms run. The adaptor queues the resulting fields by title. A later write can replace a queued value before the batch reaches disk. Treat a successful action, a completed file write and a [hosted sync update](../service/troubleshoot-sync.md) as three separate checks.

See the [adaptor implementation](https://github.com/tznc/tiddly/blob/f7c5b1bc166019ce82dc113c51f3eb7d3f9e18d3/src/wiki/template-src/tauri-syncadaptor.ts) and [save tests](https://github.com/tznc/tiddly/blob/f7c5b1bc166019ce82dc113c51f3eb7d3f9e18d3/tests/syncadaptor.test.ts).
