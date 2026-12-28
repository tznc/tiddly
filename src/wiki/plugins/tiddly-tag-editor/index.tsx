import { TagIcon } from "lucide-react";
import { useMemo, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MultiSelect, type MultiSelectOption } from "../components/multi-select";
import type { TwRequire } from "../lib/tw-widget";
import { BOARD_TAG } from "../tiddly-board/board-core";
import { TREE_ROOT_TAG } from "../tiddly-tree/tree-core";

declare const $tw: {
  browser: boolean;
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    filterTiddlers(filter: string): string[];
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    addTiddler(tiddler: unknown): void;
  };
  utils: {
    parseStringArray(value: unknown): string[] | null;
    stringifyList(value: string[]): string;
  };
};

declare const require: TwRequire;
declare const exports: Record<string, unknown>;
const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

/** Tags that make a note a tree or a board. They are not the user's own, so the field keeps them but does not show them. */
const KIND_TAGS: string[] = [TREE_ROOT_TAG, BOARD_TAG];

function buildTagOptions(): MultiSelectOption[] {
  const tags = new Set($tw.wiki.filterTiddlers("[tags[]!is[system]]"));
  for (const tag of [...tags]) {
    for (let at = tag.indexOf("/", 1); at > 0; at = tag.indexOf("/", at + 1)) {
      if (tag[at - 1] !== "/") tags.add(tag.slice(0, at));
    }
  }
  for (const tag of KIND_TAGS) tags.delete(tag);
  return [...tags].sort((a, b) => a.localeCompare(b)).map((tag) => ({ value: tag, label: tag }));
}

interface TagEditorProps {
  tiddlerTitle: string;
  onChange: (tags: string[]) => void;
}

function TagEditor({ tiddlerTitle, onChange }: TagEditorProps): ReactElement {
  const options = useMemo(() => buildTagOptions(), [tiddlerTitle]);
  const { kind, own } = useMemo(() => {
    const tags = $tw.utils.parseStringArray($tw.wiki.getTiddler(tiddlerTitle)?.fields.tags) ?? [];
    return {
      kind: tags.filter((tag) => KIND_TAGS.includes(tag)),
      own: tags.filter((tag) => !KIND_TAGS.includes(tag)),
    };
  }, [tiddlerTitle]);

  return (
    <MultiSelect
      options={options}
      defaultValue={own}
      onValueChange={(tags) => onChange([...new Set([...kind, ...tags])])}
      creatable
      label="Tags"
      placeholder="Search tags..."
      createLabel="Create tag"
      emptyText="No tags found."
      icon={<TagIcon />}
    />
  );
}

class TagEditorWidget extends BaseWidget {
  private root: Root | null = null;

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    const container = document.createElement("div");
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);
    this.root.render(<TagEditor tiddlerTitle={this.getAttribute("tiddler")} onChange={this.updateTags} />);
  }

  refresh(_changedTiddlers: Record<string, boolean>): boolean {
    return false;
  }

  onDestroy(): void {
    this.root?.unmount();
    this.root = null;
  }

  private updateTags = (tags: string[]): void => {
    const title = this.getAttribute("tiddler");
    if (!title) return;
    const existing = $tw.wiki.getTiddler(title);
    $tw.wiki.addTiddler(new $tw.Tiddler(existing, { tags: $tw.utils.stringifyList(tags) }));
  };
}

if ($tw.browser) {
  exports["tiddly-tag-editor"] = TagEditorWidget;
}
