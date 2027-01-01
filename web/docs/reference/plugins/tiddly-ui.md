---
description: "React components for building plugin interfaces that match Tiddly's theme."
title: "UI kit plugin API for TiddlyWiki"
sidebar_label: "UI kit"
---

# UI kit

React components for building plugin interfaces that match Tiddly's theme.

<PluginShot slug="tiddly-ui" />

**Plugin**  `$:/plugins/tiddly-ui`

## Library

`$:/plugins/tiddly-ui/kit.js` is a `library` module. A widget requires it and gets React, `h` (`React.createElement`), `mount` and the shadcn components that Tiddly's own plugins use.

```js
var kit = require("$:/plugins/tiddly-ui/kit.js");
this.unmount = kit.mount(node, kit.h(kit.Button, { onClick: save }, "Save"));
```

`mount(node, element)` renders into a DOM node the widget owns and returns a function that unmounts it. Call that function from the widget's `onDestroy`.

[Implementation](https://github.com/tznc/tiddly/blob/6b42bd9073a259ffae7913da0862464689f1953f/src/wiki/plugins/tiddly-ui/kit.ts) · [Related tests](https://github.com/tznc/tiddly/blob/6b42bd9073a259ffae7913da0862464689f1953f/src/wiki/plugins/tiddly-ui/kit.test.tsx) · [Version and scope](../compatibility.md#version-and-verification)
