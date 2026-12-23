---
description: Diagnose a failed Tiddly website upload, stale public pages, broken deep links and accidental publication.
---

# Troubleshoot a published wiki

First check the address under **File → Publish to the Web… → Your published wikis**. Open the exact site root in a signed-out browser. Compare it with the address you shared, including the username and site name.

:::danger[If confidential information is public]
[Unpublish the affected address](./publish.md#update-or-remove-a-site) immediately and check it signed out. Treat any exposed credentials as disclosed and revoke them with their issuer. Unpublishing cannot withdraw downloaded copies. Inspect included text, link labels, settings and macros before preparing a clean replacement.
:::

## Identify the last stage

| Last status | What to check |
| --- | --- |
| **Building the site…** | The client is rendering locally. Confirm the correct wiki is open. Check a failing transclusion or custom widget in a separate practice copy. |
| **Uploading…** | Check sign-in and connectivity. The client must upload every file before it requests activation. A previous publication may still be live. |
| **Going live…** | A connection failure here can leave the outcome unclear. Check the public site for a known change before retrying at the same address. |
| **Not live yet** | The first upload to this address did not finish, so nothing is online. Choose **Publish** again. |
| **Live at** | Follow the returned link. If you see older content, compare the current site root and a fresh browser session with the address of your bookmark. |

Before retrying, recheck the exclusion list and output format. Publishing a second address leaves the first site independently accessible.

## The site opens but a page is missing

1. For **Pages**, start at the index. Check the original title, draft status and excluded tags. An excluded link target can leave readable text behind.
2. If the index works but a bookmark fails, copy the current URL from the index. A rename or another title with the [same generated path](./published-pages.md) can affect the URL.
3. For **Interactive TiddlyWiki**, start at the site root and search inside the wiki. Old Pages links need updating after a change of format.

If a dashboard is blank, check its plugin dependencies. Replace host-dependent views with core lists or a reviewed text summary. Verify the next release as a reader before distributing links.
