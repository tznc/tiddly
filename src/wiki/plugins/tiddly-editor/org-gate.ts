/** The editor's Org-mode parts. With the plugin off a note gets plain code blocks and no task commands. */
import type { Extensions } from "@tiptap/core";

import { orgEnabled } from "../tiddly-org/enabled";
import { BabelCodeBlockBase } from "./babel-codeblock";
import { BabelCodeBlock } from "./babel-codeblock-view";
import { createOrgShortcutExtension, orgSlashItems } from "./org-commands";

/** The box the babel view draws, so a plain block still reads as code. */
const PLAIN_BLOCK =
  "my-2 overflow-x-auto rounded-[8px] border border-border bg-foreground/2 px-3 py-2 font-mono text-sm";

declare const $tw: { wiki: { getTiddlerText?(title: string): string | undefined } } | undefined;

export const orgParts = (title: string) => {
  const on = orgEnabled(typeof $tw === "undefined" ? undefined : $tw.wiki);
  return {
    codeBlock: on
      ? BabelCodeBlock.configure({ title })
      : BabelCodeBlockBase.configure({ HTMLAttributes: { class: PLAIN_BLOCK } }),
    slashItems: on ? orgSlashItems(title) : [],
    shortcuts: (on ? [createOrgShortcutExtension(title)] : []) as Extensions,
  };
};
