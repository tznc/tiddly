import { FileText, Icon } from "lucide-react";
import type { ReactElement } from "react";

import type { LucideIconNode } from "../lib/lucide-dom";
import type { NoteType } from "../lib/note-types";

/** Every lucide icon, in one library tiddler that loads when a menu first needs it. */
const ICONS_TITLE = "$:/plugins/tiddly-shell/lucide-icons.js";

declare const require: (title: string) => unknown;

/** Looks up a lucide icon by its kebab-case name. */
export const findIcon = (icons: Record<string, LucideIconNode>, name: string): LucideIconNode | undefined => {
  const key = name.replace(/(^|-)([a-z0-9])/g, (_match, _dash, first: string) => first.toUpperCase());
  return Object.hasOwn(icons, key) ? icons[key] : undefined;
};

const loadIcon = (name: string): LucideIconNode | undefined => {
  try {
    return findIcon((require(ICONS_TITLE) as { icons: Record<string, LucideIconNode> }).icons, name);
  } catch {
    return undefined;
  }
};

/** The icon a plugin named, or a plain page when lucide has no such icon. */
export function NoteTypeIcon({ name }: { name: string }): ReactElement {
  const node = loadIcon(name);
  return node ? (
    <Icon aria-hidden iconNode={node as unknown as Parameters<typeof Icon>[0]["iconNode"]} />
  ) : (
    <FileText aria-hidden />
  );
}

/** Marks a note in a list with its kind. */
export function NoteKind({ type }: { type: Pick<NoteType, "icon" | "name"> }): ReactElement {
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground [&_svg]:size-4">
      <NoteTypeIcon name={type.icon} />
      {type.name}
    </span>
  );
}
