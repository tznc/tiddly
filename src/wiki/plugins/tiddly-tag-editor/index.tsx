import { useMemo, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

import { buildTagTree, parseTwList, stringifyTwList } from "../shared-tags";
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
};

declare const require: TwRequire;
declare const exports: Record<string, unknown>;
const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

function buildTagOptions(): MultiSelectOption[] {
  const allTags = $tw.wiki.filterTiddlers("[tags[]]");
  const tagToTitles = new Map<string, string[]>();
  for (const tag of allTags) tagToTitles.set(tag, []);
  const tree = buildTagTree(tagToTitles);

  const options: MultiSelectOption[] = [];
  const walk = (nodes: typeof tree, depth: number) => {
    for (const node of nodes) {
      const prefix = depth > 0 ? `${"  ".repeat(depth)}› ` : "";
      options.push({ value: node.path, label: `${prefix}${node.name}` });
      walk(node.children, depth + 1);
    }
  };
  walk(tree, 0);
  return options;
}

interface TagEditorProps {
  tiddlerTitle: string;
  onChange: (tags: string[]) => void;
}

function TagEditor({ tiddlerTitle, onChange }: TagEditorProps): ReactElement {
  const options = useMemo(() => buildTagOptions(), [tiddlerTitle]);
  const defaultValue = useMemo(() => {
    const fields = $tw.wiki.getTiddler(tiddlerTitle)?.fields;
    return parseTwList(fields?.tags);
  }, [tiddlerTitle]);

  return (
    <MultiSelect
      options={options}
      defaultValue={defaultValue}
      onValueChange={onChange}
      placeholder="Add tags"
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
    this.root.render(
      <TagEditor tiddlerTitle={this.getAttribute("tiddler")} onChange={this.updateTags} />,
    );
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
    $tw.wiki.addTiddler(new $tw.Tiddler(existing, { tags: stringifyTwList(tags) }));
  };
}

if ($tw.browser) {
  exports["tiddly-tag-editor"] = TagEditorWidget;
}
