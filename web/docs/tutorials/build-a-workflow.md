---
description: Create an on-save Tiddly workflow that marks a review note when a meeting is edited, then verify the filter and disable the automation.
---

# Build a workflow that flags a review

In this exercise saving **Meeting notes** will set a field on **Review queue**. You’ll also check that editing an unrelated note leaves the queue alone. Use a disposable desktop wiki. Workflows is a preview feature, off by default: turn it on in **Settings → Plugins** first.

## Create the target and trigger

Create three ordinary notes called **Meeting notes**, **Review queue** and **Shopping list**. In Review queue, add a line of wikitext that shows the field value.

```text
Review status: <$view field="review-status"/>
```

The field starts empty. You can also inspect the field in the saved `.tid` file.

## Configure the workflow

1. Open **Workflows → + New workflow**. Enter **Flag meeting review** as its title.
2. Choose **When a tiddler is saved**. In **Filter**, enter `Meeting notes` exactly.
3. Choose **+ Add action → Set field**. Enter `Review queue` for the tiddler title, `review-status` for the field and `pending` for the value.
4. Select **Enabled** and **Save**.

## Check both outcomes

Edit Shopping list and wait for it to save. Review queue should still have no status. Now add a line to Meeting notes. After it saves, check the workflow’s latest run and reopen Review queue. Its status should read **pending**.

The title in the filter selects the note that starts the workflow. The action’s title selects the note it changes. Setting a field to the same value again avoids adding duplicate text during repeated saves.

## Try a tag and clean up

Change the filter to `tag:Meeting`. Save the workflow and tag Shopping list with `Meeting`. Give the action a new test value so you can see the second run. Edit Shopping list again and check the updated field. The on-save filter recognizes a title or `tag:Name`. A full TiddlyWiki expression such as `[tag[Meeting]]` will not match that tag.

Open the workflow, clear **Enabled** and save. This stops future runs while retaining the field already written. See [workflow fields and actions](../reference/plugins/tiddly-workflows.md) for the stored definition.
