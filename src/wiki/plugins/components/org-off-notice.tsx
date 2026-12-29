import { X } from "lucide-react";

import { Button } from "./ui/button";
import { Card } from "./ui/card";

const openPluginSettings = () => window.parent.postMessage({ type: "tiddly:open-settings", tab: "plugins" }, "*");

/** TiddlyWiki parser: the whole text as one text node, so nothing in it is read as markup. */
function OrgSourceParser(this: { tree: object[]; source: string; type: string }, type: string, text: string) {
  const attributes = { class: { type: "string", value: "whitespace-pre-wrap [overflow-wrap:anywhere]" } };
  this.tree = [{ type: "element", tag: "pre", attributes, children: [{ type: "text", text }] }];
  this.source = text;
  this.type = type;
}

/** Shows Org source as it is while the pack, which holds the real parser, is off. Never replaces that parser. */
export const installOrgPlainText = (parsers: Record<string, unknown>): void => {
  parsers["text/x-org"] ??= OrgSourceParser;
};

/** Above an Org note that shows as plain text because Org-mode is off. */
export const OrgOffNotice = ({ canOpenSettings, onDismiss }: { canOpenSettings: boolean; onDismiss: () => void }) => (
  <Card className="my-2 flex items-start gap-2 bg-muted p-2 text-sm">
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
      <span className="min-w-52 flex-1 px-1">Org-mode is off, so this note shows as plain text.</span>
      {canOpenSettings && (
        <Button className="pointer-coarse:min-h-[44px]" onClick={openPluginSettings}>
          Turn on in Settings
        </Button>
      )}
    </div>
    <Button
      variant="ghost"
      size="icon"
      aria-label="Dismiss"
      className="pointer-coarse:min-h-[44px] pointer-coarse:min-w-[44px]"
      onClick={(event) => {
        // The callout goes away: focus would drop to the page, so hand it to the note's More button.
        event.currentTarget
          .closest("[data-tiddler-title]")
          ?.querySelector<HTMLElement>('[class*="more-tiddler-actions"]')
          ?.focus();
        onDismiss();
      }}
    >
      <X />
    </Button>
  </Card>
);
