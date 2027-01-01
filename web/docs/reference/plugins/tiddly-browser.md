---
description: "Open web pages beside your notes in Tiddly. Quote, link and clip them, with links back to the exact place."
title: "Web browser plugin API for TiddlyWiki"
sidebar_label: "Web browser"
---

# Web browser

Open web pages beside your notes. Quote, link or clip them, with links back to the exact place on the page.

**Plugin**  `$:/plugins/tiddly-browser`

**Preview feature** · Off by default. Turn on **Web browser** in **Settings → Plugins**, then open **Web browser** in the sidebar.

Web pages open in the desktop, iOS and Android apps. On tiddly.app, a website cannot show another website, so the pane stays empty. References still open in a new tab there.

## Take notes from a page

Enter an address. Then select what to add:

- **Quote or link**: select text on the page, then **Quote** or **Link**. Tiddly takes whole words.
- **Images and other files**: select **Image or link**, then select an image, audio, video or link on the page. **Add image** shows the image in your note from its web address. **Link** adds a link to its place on the page.
- **Clip**: select **Clip**, then drag a box over the page. Tiddly saves the picture as an image tiddler, so you keep it if the page changes.

The list beside the buttons sets the note that Tiddly adds to. It starts with a note about this page, or the first open note. **New note** starts one with the name of the page.

Quotes in your notes are highlighted on the page. Delete the quote from the note to remove its highlight.

To give the page more room, drag the edge between the page and your notes, or the edge of the sidebar. Double-click an edge to reset it. To hide the details panel, press **⌘\\** (**Ctrl+\\**). This device remembers the widths.

On a phone, **Page** and **Note** change between the page and your note. On an upright tablet, the page is above the note.

## References

A reference is a usual web address with the place at its end. Other browsers open the page too, and most also show the text.

```text
https://example.com/page#:~:text=first%20words,last%20words
```

| Part | Place on the page |
| --- | --- |
| `text=` | A text range, as in the [text fragment](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment/Text_fragments) format of web browsers |
| `asset=` | The address of an image, audio, video or linked file |

Select a reference in a note to open the page at that place. If the text is no longer there, Tiddly tells you.

A clip keeps its reference in the `web-source` field of the image tiddler. The reference of a clip with no text names the picture or video in the middle of the box. With neither there, the reference ends in `#:~:` and names the page only.

## Share to Tiddly

Sharing needs the preview turned on. On Android, select **Share** in another app, then **Tiddly**. Tiddly asks before it opens the page or saves a note.

On other systems, open this link. `text` and `title` are optional:

```text
tiddly://share?url=https%3A%2F%2Fexample.com&title=Example&text=Quoted%20text
```

On iOS, make a shortcut that takes **URLs** from the share sheet, encodes the address with **URL Encode**, and opens the link with **Open URLs**.

## Privacy

A page runs in its own web view, apart from your wiki. It cannot read your notes or call the app. On a Mac, iPhone or iPad, it cannot use the camera or the microphone. Its cookies stay on this device.

## tiddly-browser-pane

Shows the browser beside the story river. `$:/plugins/tiddly-browser/ui/Pane` adds the widget `<$tiddly-browser-pane/>` while the pane is open. The state tiddler `$:/state/tiddly-browser/pane` holds the address. It is not for use in notes.

Widget module in this build — `$:/plugins/tiddly-browser/browser.js`.

[Implementation](https://github.com/tznc/tiddly/blob/208e8c4a80248af0edca74e19247fe7c80ce9114/src/wiki/plugins/tiddly-browser/pane.tsx) · [Related tests](https://github.com/tznc/tiddly/blob/208e8c4a80248af0edca74e19247fe7c80ce9114/src/wiki/plugins/tiddly-browser/pane.test.tsx) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
