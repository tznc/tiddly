/**
 * Anchors: named places in Tiddly's built-in UI where user plugins insert content. A
 * tiddler tagged `$:/tags/tiddly/anchor/<name>` is rendered (as wikitext) at that place,
 * in tag order. Every anchor container also has `data-tiddly-anchor="<name>"` for CSS.
 * Pure data: read by the Anchor component, the agent guide and its tests.
 */
export interface AnchorInfo {
  name: string;
  description: string;
}

export const ANCHOR_TAG_PREFIX = "$:/tags/tiddly/anchor/";

export const ANCHORS: AnchorInfo[] = [
  {
    name: "sidebar-nav",
    description: "Sidebar, after the built-in views (Home, Inbox, ...). Use for links to your own views.",
  },
  { name: "sidebar-footer", description: "Sidebar footer, above Trash and Settings." },
  { name: "header-actions", description: "Top bar, before the view controls and search." },
  { name: "inbox-top", description: "Inbox view, above the inbox list." },
  { name: "inbox-bottom", description: "Inbox view, below the inbox list." },
  { name: "board-top", description: "Agent board view, above the board." },
  {
    name: "calendar-views",
    description: "Calendar page, as tabs after Events. Each tagged tiddler is one tab, named by its caption field.",
  },
  {
    name: "board-columns",
    description: "Agent board, after the built-in columns. Each top-level element is one more column.",
  },
];

export const anchorTag = (name: string) => `${ANCHOR_TAG_PREFIX}${name}`;

/** Wikitext that renders every tiddler tagged for `name`, in tag order. Inline, so a
 *  link or button sits in the anchor without a paragraph around it. */
export const anchorWikitext = (name: string) =>
  `<$list filter="[all[shadows+tiddlers]tag[${anchorTag(name)}]!has[draft.of]]"><$transclude mode="inline"/></$list>`;
