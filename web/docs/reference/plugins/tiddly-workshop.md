---
description: "Write, preview and debug your own Tiddly plugins in JSX, inside the app."
title: "Workshop plugin API for TiddlyWiki"
sidebar_label: "Workshop"
---

# Workshop

Write, preview and debug your own Tiddly plugins in JSX, inside the app.

**Plugin**  `$:/plugins/tiddly-workshop`

**Preview feature** · Off by default. Turn on **Plugin workshop** in **Settings**, then open **Workshop** in the sidebar.

## Write a plugin

Name a plugin and select **Create plugin**. The preview runs your code as you type. Tiddly saves each draft with the wiki. If another window changes or deletes a plugin and you leave before you choose what to keep, your unsaved typing becomes a second draft, **Name (your version)**. The page is the widget `<$tiddly-workshop/>`.

```jsx
import { useState } from "react";
import { Button } from "tiddly";

export default function Books({ wiki }) {
  const [tag] = useState("Book");
  return wiki.filter(`[tag[${tag}]sort[title]]`).map((title) => (
    <Button key={title} onClick={() => wiki.open(title)}>{title}</Button>
  ));
}
```

Export one component as the default. It is the widget `<$user-books/>`. To show it in a note, type it on a line of its own, in a wikitext or a Markdown note. A second exported component, such as `Shelf`, is `<$user-books.Shelf/>`. Import from `react` or from `tiddly`, the [UI kit](./tiddly-ui.md). Other packages are not available. TypeScript types are allowed, and Tiddly does not check them.

## What your component gets

| Prop | Use |
| --- | --- |
| `wiki.filter(filter)` | Titles that match a TiddlyWiki filter |
| `wiki.get(title)` | The fields of a tiddler, or `undefined` |
| `wiki.save(fields)` | Creates a tiddler, or changes only the fields you give. Objects are saved as JSON, and a number or true or false in `text` as text. Other fields come back as text after a reload, so read them with `Number(value)` or `String(value) === "true"` |
| `wiki.open(title)` | Opens a tiddler |
| `attributes` | Attributes given to the widget where it is used. For the preview, set them in **Settings** |
| `assets["cover.png"]` | A file you added: a `src` for images and audio, the text of others |

The component renders again when the wiki changes.

## Add files

Drop files on the workshop, or select **Add files**. It takes PNG, JPG, GIF, WebP, SVG, MP3, CSS, JSON, CSV, TXT and MD files up to 2 MB each. Tiddly applies CSS files as stylesheets, to the plugin only.

## Show the plugin in exports

An export, such as PDF, Word or Markdown, leaves your plugin out. To put something in its place, give the component an `exportMarkdown` function that returns Markdown:

```jsx
Books.exportMarkdown = ({ wiki, attributes }) =>
  wiki
    .filter(`[tag[${attributes.tag ?? "Book"}]sort[title]]`)
    .map((title) => `- ${title}`)
    .join("\n");
```

It gets `attributes`, `assets`, `wiki.filter` and `wiki.get`, and it cannot change notes. If it returns an empty text, the export leaves the plugin out. If it stops with an error, the document says that the plugin could not be exported. Give a second component, such as `Shelf`, its own function.

## Test and debug

- The preview starts with the **Sample notes**. You give each a title, tags and text. It has no other fields, except `created` and `modified`, set to when the preview loads it.
- The preview keeps the notes your plugin saves until you change a sample note or select **Reset notes**.
- The console lists logs, errors with their line, and the notes your plugin saves.
- After a mistake, the preview keeps the last version that worked.
- Forms run `onSubmit` and send nothing. `alert`, `confirm` and `prompt` show no dialog in the preview: the console says so.
- When a plugin runs but shows nothing, the preview says so.
- Tiddly stops loops that do not end. Code that builds such a loop from text can still freeze the app. Your draft stays, and its preview is paused when you open it again.

The preview is a sandboxed frame. It cannot read or change your notes.

At first, the preview has no network: requests fail, and images, media and fonts from the web do not load. The console shows what it blocked. Turn on **Allow network** to let the preview use the network until you close the plugin. Do this only for code that you trust. A plugin that is on can always use the network.

A web link does not open there: the console shows its address. When the plugin is on, a web link opens in your system browser.

## Turn it on

Select **Turn on**. It is available once the plugin runs in the preview. It is not available for a plugin that stops with an error there. Tiddly saves the plugin and shows what it contains. After you approve it, the wiki reloads and the plugin runs with the same access as the app. Every update needs your approval again. If you select **Not now** on an update, Tiddly keeps the version that you approved before.

The page of a plugin has no note menu. Its only button, **Edit in Workshop**, opens the plugin here.

**Delete** removes the draft and its plugin, with anything you saved over the plugin's page. If the plugin is running, the wiki restarts, and notes that use its tag show "Undefined widget". A plugin that was not made in the workshop can have the same tag as a draft. The workshop does not replace it, and **Delete** then removes only the draft.

An imported or synced plugin can contain tiddlers that the editor does not show. The workshop lists them. Select **Remove it** or **Keep it** before you turn the plugin on.

If a plugin stops the wiki from starting, the next start is in safe mode, with installed plugins off.

Widget module in this build — `$:/plugins/tiddly-workshop/workshop.js`. Preview module — `$:/plugins/tiddly-workshop/frame.js`.

[Implementation](https://github.com/tznc/tiddly/blob/78a9e99362922785cf426c010d585de85430a953/src/wiki/plugins/tiddly-workshop/frame.ts) · [Related tests](https://github.com/tznc/tiddly/blob/78a9e99362922785cf426c010d585de85430a953/src/wiki/plugins/tiddly-workshop/frame.test.tsx) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
