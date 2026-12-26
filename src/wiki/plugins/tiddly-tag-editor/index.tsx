import { TagIcon } from "lucide-react";
import { useMemo, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MultiSelect, type MultiSelectOption } from "../components/multi-select";
import type { TwRequire } from "../lib/tw-widget";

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

function buildTagOptions(): MultiSelectOption[] {
  const tags = new Set($tw.wiki.filterTiddlers("[tags[]!is[system]]"));
  for (const tag of [...tags]) {
    for (let at = tag.indexOf("/", 1); at > 0; at = tag.indexOf("/", at + 1)) {
      if (tag[at - 1] !== "/") tags.add(tag.slice(0, at));
    }
  }
  return [...tags].sort((a, b) => a.localeCompare(b)).map((tag) => ({ value: tag, label: tag }));
}

interface TagEditorProps {
  tiddlerTitle: string;
  onChange: (tags: string[]) => void;
}

function TagEditor({ tiddlerTitle, onChange }: TagEditorProps): ReactElement {
  const options = useMemo(() => buildTagOptions(), [tiddlerTitle]);
  const defaultValue = useMemo(() => {
    const fields = $tw.wiki.getTiddler(tiddlerTitle)?.fields;
    return $tw.utils.parseStringArray(fields?.tags) ?? [];
  }, [tiddlerTitle]);

  return (
    <MultiSelect
      options={options}
      defaultValue={defaultValue}
      onValueChange={onChange}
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
