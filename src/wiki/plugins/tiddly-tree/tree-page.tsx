import { useState, type ReactElement } from "react";

import { Button } from "../components/ui/button";
import { confirmInWiki } from "../lib/confirm";
import { Board } from "./board";
import { TREE_ACTIVE_ROOT_STATE_TITLE, TREE_ROOT_FIELD, TREE_ROOT_TAG } from "./tree-core";

declare const $tw: {
  wiki: {
    filterTiddlers(filter: string): string[];
    getTiddlersWithTag(tag: string): string[];
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string, defaultText?: string): string;
    addTiddler(tiddler: unknown): void;
    deleteTiddler(title: string): void;
  };
  Tiddler: new (...parts: unknown[]) => unknown;
};

function readActiveRoot(): string {
  return $tw.wiki.getTiddlerText(TREE_ACTIVE_ROOT_STATE_TITLE, "").trim();
}

function writeActiveRoot(title: string): void {
  const prev = $tw.wiki.getTiddler(TREE_ACTIVE_ROOT_STATE_TITLE);
  $tw.wiki.addTiddler(new $tw.Tiddler(prev, { title: TREE_ACTIVE_ROOT_STATE_TITLE, text: title }));
}

function listTreeRoots(): string[] {
  return $tw.wiki
    .getTiddlersWithTag(TREE_ROOT_TAG)
    .slice()
    .sort((a, b) => a.localeCompare(b));
}

function nextTreeTitle(existing: ReadonlySet<string>): string {
  let n = 1;
  let candidate = "Untitled Tree";
  while (existing.has(candidate)) {
    n += 1;
    candidate = `Untitled Tree ${n}`;
  }
  return candidate;
}

function createTreeRoot(): string {
  const existing = new Set($tw.wiki.filterTiddlers("[all[tiddlers]]"));
  const title = nextTreeTitle(existing);
  $tw.wiki.addTiddler(new $tw.Tiddler({ title, type: "text/vnd.tiddlywiki", tags: TREE_ROOT_TAG, text: "" }));
  return title;
}

function deleteTreeRoot(title: string): void {
  const cardTitles = $tw.wiki
    .filterTiddlers("[all[tiddlers]]")
    .filter((t) => String($tw.wiki.getTiddler(t)?.fields[TREE_ROOT_FIELD] ?? "") === title);
  for (const t of cardTitles) $tw.wiki.deleteTiddler(t);
  $tw.wiki.deleteTiddler(title);
}

/**
 * Top-level `<$tiddly-tree-page/>` view: a picker over tree-root documents
 * (Gingko Writer-style card trees) that opens into the fan-out Board.
 */
export function TreePage(): ReactElement {
  const [activeRoot, setActiveRoot] = useState<string>(() => readActiveRoot());

  const openRoot = (title: string): void => {
    writeActiveRoot(title);
    setActiveRoot(title);
  };

  const backToList = (): void => {
    writeActiveRoot("");
    setActiveRoot("");
  };

  if (activeRoot) {
    return <Board rootTitle={activeRoot} onBack={backToList} />;
  }

  return <TreeDocList onOpen={openRoot} />;
}

function TreeDocList({ onOpen }: { onOpen: (title: string) => void }): ReactElement {
  const [roots, setRoots] = useState<string[]>(() => listTreeRoots());

  const refresh = (): void => setRoots(listTreeRoots());

  return (
    <div className="mx-auto max-w-[720px] px-7 py-8">
      <div className="mb-1.5 flex items-center justify-between">
        <h1 className="text-[20px] font-semibold text-foreground">Trees</h1>
        <Button
          type="button"
          onClick={() => {
            const title = createTreeRoot();
            refresh();
            onOpen(title);
          }}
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
            <li key={title} className="flex items-center gap-1.5">
              <button
                type="button"
                className="flex-1 truncate rounded-md border border-border px-3.5 py-2.5 text-left text-[13.5px] text-foreground hover:bg-foreground/[0.04]"
                onClick={() => onOpen(title)}
              >
                {title}
              </button>
              <Button
                type="button"
                variant="ghost"
                className="h-9 px-2.5 text-[12px] text-muted-foreground"
                aria-label={`Delete ${title}`}
                onClick={async () => {
                  const ok = await confirmInWiki({
                    title: `Delete “${title}”?`,
                    text: "This also deletes all of its cards. This cannot be undone.",
                    action: "Delete tree",
                  });
                  if (!ok) return;
                  if ($tw.wiki.getTiddler(title)) deleteTreeRoot(title);
                  refresh();
                }}
              >
                Delete
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
