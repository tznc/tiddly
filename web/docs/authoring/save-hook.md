---
description: Register a scoped th-saving-tiddler hook, test its return value and distinguish navigator saves from disk transforms.
---

# Handle a navigator save

Use a TiddlyWiki startup module to change the tiddler a core navigator is about to save. This example adds `demo-reviewed` only to a note titled **Reading demo**. Use an empty practice wiki. A hook can affect every save through that navigator.

## Register once at boot

<a href="/examples/reading-save.tid" download>Download reading-save.tid</a>. Its inner JavaScript tiddler has `module-type: startup`. Read the entire module before [approving it](../guides/review-plugins.md).

```js
exports.name = "reading-demo-save"
exports.synchronous = true
exports.startup = function() {
  $tw.hooks.addHook("th-saving-tiddler", function(note, draft) {
    if (note.fields.title !== "Reading demo") return note
    return new $tw.Tiddler(note, {"demo-reviewed": "yes"})
  })
}
```

The first argument is the proposed saved tiddler. The second is the draft. Each hook passes its return value to the next handler. Return the original object for every unrelated title. Creating a new Tiddler preserves the other fields and avoids mutating the original.

## Verify the boundary

1. Create **Reading demo** and **Control**. Edit each through a core navigator’s draft and save flow.
2. Check `[[Reading demo]get[demo-reviewed]]` for `yes`. Expect no value from `[[Control]get[demo-reviewed]]`.
3. If neither changes, check which editor performed the save. The core navigator calls this hook during `tm-save-tiddler`. A direct `wiki.addTiddler` call or an editor with its own persistence path can bypass it.
4. Disable the pack and reload. The saved field remains on Reading demo. Delete the two practice notes to clean up.

For the copy sent to disk, see [save transforms](../reference/plugin-api/modules.md#tiddly-save-transform). For a button a reader controls, use an [explicit action](./built-in-actions.md). See TiddlyWiki’s [hook mechanism](https://tiddlywiki.com/dev/#HookMechanism) and [save hook](https://tiddlywiki.com/dev/#Hook%3A%20th-saving-tiddler).
