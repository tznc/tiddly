---
description: Connect a TiddlyWiki list to Tiddly task actions, reminder creation, tag editing and note history without native bridge calls.
---

# Call built-in actions and widgets

Use a TiddlyWiki [action widget](https://tiddlywiki.com/#ActionWidgets) inside a button for a change the reader initiates. Use a display widget in the template for controls that should appear immediately. Check each name in the [API catalog](../reference/plugins/index.md) before packaging.

## Add a priority button to each row

Enable **Org-mode**. In a disposable wiki, add this wikitext to a view containing a list of test notes tagged `Reading`.

```text
<$list filter="[tag[Reading]sort[title]]">
  <$link/> Priority: <$view field="priority"/>
  <$button>Cycle priority<$action-cyclepriority $tiddler=<<currentTiddler>>/></$button><br/>
</$list>
```

The core [ListWidget](https://tiddlywiki.com/#ListWidget) supplies the row’s [current title](https://tiddlywiki.com/#Current%20Tiddler). The [Org-mode action](../reference/plugins/tiddly-org.md#action-cyclepriority) expects `$tiddler`. A missing target can return success while changing nothing. Start with an unprioritized note and click once. Check for `A` only on that row.

## Add a follow-up and editing controls

Insert the following **inside** the list, before the line break. Enable Reminders, Tag editor and Version history first.

```text
<$button>Follow up<$action-createreminder $tiddler=<<currentTiddler>>/></$button>
<$tiddly-tag-editor tiddler=<<currentTiddler>>/>
<$tiddly-history-button tiddler=<<currentTiddler>>/>
```

| Integration | Check |
| --- | --- |
| [Reminders](../reference/plugins/tiddly-reminders.md) | One click creates a tomorrow-morning reminder. Remove it after testing. |
| [Tag editor](../reference/plugins/tiddly-tag-editor.md) | Removing the Reading tag removes the row from the list. The editor expects `tiddler` without a dollar sign. |
| [Version history](../reference/plugins/tiddly-history.md) | Opening the dialog reads local history. Restoring a version writes to the target. |

## Handle optional dependencies

For an optional button, check the registered widget before rendering its action. The following example uses the core [modules filter](https://tiddlywiki.com/#modules%20Operator) to check for the Org-mode module. The list uses a separate variable so `currentTiddler` remains the book.

```text
<$list filter="[[widget]modules[]match[$:/plugins/tiddly-org/org.js]]" variable="taskModule" emptyMessage="Org-mode unavailable">
  <$button>Next state<$action-settodo $tiddler=<<currentTiddler>>/></$button>
</$list>
```

A module check cannot guarantee a particular export across releases. Static plugin review can also flag unknown widgets before a conditional runs. If the pack needs a missing widget, enable that dependency or provide a separate optional pack.

Avoid using broad actions as generic callbacks. For example, [Inbox](../reference/plugins/tiddly-inbox.md#action-markdone) can archive the entire Inbox when no target matches.

[Run the same view with Org-mode enabled and disabled](./dependencies.md).
