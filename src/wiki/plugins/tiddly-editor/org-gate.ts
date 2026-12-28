/** The editor's Org-mode parts. With the plugin off a note gets no Run button and no task commands. */
import type { Extensions } from "@tiptap/core";

import { orgEnabled } from "../tiddly-org/enabled";
import { BabelCodeBlock } from "./babel-codeblock-view";
import { createOrgShortcutExtension, orgSlashItems } from "./org-commands";

declare const $tw: { wiki: { getTiddlerText?(title: string): string | undefined } } | undefined;

export const orgParts = (title: string) => {
  const on = orgEnabled(typeof $tw === "undefined" ? undefined : $tw.wiki);
  return {
    codeBlock: BabelCodeBlock.configure({ title, org: on }),
    slashItems: on ? orgSlashItems(title) : [],
    shortcuts: (on ? [createOrgShortcutExtension(title)] : []) as Extensions,
  };
};
