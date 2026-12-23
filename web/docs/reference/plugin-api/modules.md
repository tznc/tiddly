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

[Try the downloadable transform](../../authoring/save-transform.md) with a control note. This build-specific example changes the copy sent to disk. Inspect Transform demo after saving and reopening a disposable wiki. The live tiddler may differ until reload. [Editor](../plugins/tiddly-editor.md) uses this mechanism for Markdown storage.


## Boot and validation

The loader unpacks enabled shadows and registers modules by type. Startup modules export a unique `name`, a `startup` function and a `synchronous` flag. Use `before` and `after` arrays of startup names for ordering. A synchronous module must finish its work before returning. Check a [save hook example](../../authoring/save-hook.md) and a [macro with parameters](../../authoring/macro.md).

The review validator checks syntax without running the module. Errors include protected overrides, invalid JavaScript and unrecognized widget references. Unknown module types generate warnings. The custom `tiddly-save-transform` type can trigger this warning even when the adaptor understands it. Recognition by the validator cannot provide missing server facilities such as Node.js routes.

Before approval, Tiddly also [checks what the pack can do](../../guides/review-plugins.md#what-the-check-tells-you). The check can miss things, so a clean report still requires source review. See [agent tools](./agent-tools.md) for sandbox previews.

[Built-in plugin API reference](../plugins/index.md)
