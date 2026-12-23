import type { ReactElement } from "react";

import { Button } from "../components/ui/button";
import { NEW_NOTE_EVENT } from "../lib/note-types";
import { TREE_ROOT_TAG } from "./tree-core";

declare const $tw: { wiki: { getTiddlersWithTag(tag: string): string[] } };

const TREE_NOTE_TYPE = "$:/plugins/tiddly-tree/note-types/tree";

/** The `<$tiddly-tree-page/>` view: a list of the wiki's trees. Each one opens as a note in the river. */
export function TreePage(): ReactElement {
  const roots = [...$tw.wiki.getTiddlersWithTag(TREE_ROOT_TAG)].sort((a, b) => a.localeCompare(b));
  const open = (title: string): void => {
    window.dispatchEvent(new CustomEvent("tiddly-shell:navigate-open-solo", { detail: { title } }));
  };

  return (
    <div className="mx-auto max-w-[720px] px-7 py-8">
      <div className="mb-1.5 flex items-center justify-between">
        <h1 className="text-[20px] font-semibold text-foreground">Trees</h1>
        <Button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent(NEW_NOTE_EVENT, { detail: TREE_NOTE_TYPE }))}
        >
          + New tree
        </Button>
      </div>
      <p className="mb-5 text-[12.5px] text-muted-foreground">
        Fan out an idea into cards: start a root, then branch children column by column — the way{" "}
        <a className="underline" href="https://gingkowriter.com/" target="_blank" rel="noreferrer">
          Gingko Writer
        </a>{" "}
        organizes drafts and outlines.
      </p>
      {roots.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-8 text-center text-[13px] text-muted-foreground">
          No trees yet. Create one to start fanning out cards.
        </div>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {roots.map((title) => (
            <li key={title}>
              <button
                type="button"
                className="w-full truncate rounded-md border border-border px-3.5 py-2.5 text-left text-[13.5px] text-foreground hover:bg-foreground/[0.04]"
                onClick={() => open(title)}
              >
                {title}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
