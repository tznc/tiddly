---
description: "Identify TiddlyWiki module types and how Tiddly applies save transforms."
---

# JavaScript modules

A JavaScript tiddler has `type: application/javascript` and a `module-type`. Use CommonJS `exports` and `require` inside a pack. The wiki resolves module titles, so an import path from Tiddly’s source tree generally cannot be used here.

| Type | Contract |
| --- | --- |
| `widget` | Export widget constructors by name. Action widgets implement `invokeAction`. |
| `filteroperator` | Export a named operator returning an array of strings. |
| `macro` | Export a name, parameter definitions and a `run` function. |
| `startup` | Initialization during wiki boot. Declare ordering dependencies explicitly. |
| `library` | Require by full module title from another module. |

See [TiddlyWiki JavaScript modules](https://tiddlywiki.com/#Modules) for the core loader. Review any code that requests network, native bridge or parent-window access before installing it.

[Write a filter operator](../../authoring/filter-operator.md) or [build a widget](../../authoring/widget.md) with a working example.

## tiddly-save-transform

The Tiddly sync adaptor visits modules of this type synchronously. Each optional `transform(title, fields, wiki)` receives the current output from the previous module. Returning null or undefined preserves that output. Return a complete fields object to replace it. Do not depend on an implicit execution order.

```js
exports.transform = function(title, fields, wiki) {
  if (title !== "Transform demo") return null
  return {...fields, reviewed: "yes"}
}
```

This build-specific example changes the copy sent to disk. Inspect Transform demo after saving and reopening a disposable wiki. The live tiddler may differ until reload. [Editor](../plugins/tiddly-editor.md) uses this mechanism for Markdown storage.


[Built-in plugin API reference](../plugins/index.md)
