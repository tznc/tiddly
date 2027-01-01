import { TagIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MultiSelect, type MultiSelectOption } from "../components/multi-select";
import type { TwRequire } from "../lib/tw-widget";
import { bracketProblem } from "../shared-tags";
import { TAG_NOTE_TITLE } from "../shared-utils";
import { BOARD_TAG } from "../tiddly-board/board-core";
import { TREE_ROOT_TAG } from "../tiddly-tree/tree-core";

declare const $tw: {
  browser: boolean;
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    filterTiddlers(filter: string): string[];
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    addTiddler(tiddler: unknown): void;
    deleteTiddler(title: string): void;
    getTiddlerText(title: string): string | undefined;
    getModificationFields(): Record<string, unknown>;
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

function readTags(title: string): string[] {
  return $tw.utils.parseStringArray($tw.wiki.getTiddler(title)?.fields.tags) ?? [];
}

interface TagEditorProps {
  tiddlerTitle: string;
  onChange: (tags: string[]) => void;
}

function TagEditor({ tiddlerTitle, onChange }: TagEditorProps): ReactElement {
  const options = useMemo(() => buildTagOptions(), [tiddlerTitle]);
  const { kind, own } = useMemo(() => {
    const tags = readTags(tiddlerTitle);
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
      createProblem={bracketProblem}
      label="Tags"
      placeholder="Search tags..."
      createLabel="Create tag"
      emptyText="No tags found."
      icon={<TagIcon />}
    />
  );
}

/** Adds tags to a note that is being read. Its tags already show as chips beside this. */
function AddTag({ tiddlerTitle, onChange }: TagEditorProps): ReactElement {
  const [options, setOptions] = useState<MultiSelectOption[]>([]);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if ($tw.wiki.getTiddlerText(TAG_NOTE_TITLE) !== tiddlerTitle) return;
    $tw.wiki.deleteTiddler(TAG_NOTE_TITLE);
    ref.current?.querySelector("input")?.focus();
  }, []);

  return (
    // Other notes may have gained tags since the last time.
    <span
      ref={ref}
      data-add-tag
      className="inline-block w-36 align-middle"
      onFocus={() => setOptions(buildTagOptions())}
    >
      <MultiSelect
        options={options}
        value={readTags(tiddlerTitle)}
        onValueChange={onChange}
        creatable
        createProblem={bracketProblem}
        hideSelected
        label="Add tag"
        createLabel="Create tag"
        emptyText="No tags found."
        icon={<TagIcon />}
      />
    </span>
  );
}

class TagEditorWidget extends BaseWidget {
  private root: Root | null = null;

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    const container = document.createElement(this.getAttribute("mode") === "add" ? "span" : "div");
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);
    this.renderEditor();
  }

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    // The add picker leaves out the note's tags, which its chips and other windows can change.
    if (this.getAttribute("mode") === "add" && changedTiddlers[this.getAttribute("tiddler")]) this.renderEditor();
    return false;
  }

  onDestroy(): void {
    this.root?.unmount();
    this.root = null;
  }

  private renderEditor(): void {
    const Editor = this.getAttribute("mode") === "add" ? AddTag : TagEditor;
    this.root?.render(<Editor tiddlerTitle={this.getAttribute("tiddler")} onChange={this.updateTags} />);
  }

  private updateTags = (tags: string[]): void => {
    const title = this.getAttribute("tiddler");
    if (!title) return;
    const existing = $tw.wiki.getTiddler(title);
    const adds = this.getAttribute("mode") === "add";
    // The picker may not have seen the last tag yet, and it only adds, so keep what the note has.
    const fields = { tags: $tw.utils.stringifyList(adds ? [...new Set([...readTags(title), ...tags])] : tags) };
    // A draft gets its dates when it is saved.
    const dates = adds ? $tw.wiki.getModificationFields() : {};
    $tw.wiki.addTiddler(new $tw.Tiddler(existing, fields, dates));
  };
}

if ($tw.browser) {
  exports["tiddly-tag-editor"] = TagEditorWidget;
}
