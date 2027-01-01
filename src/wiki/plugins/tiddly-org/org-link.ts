/**
 * `org-link` widget, made by `org-parser.ts` for `id:` and `denote:` links, and for `file:` links to a
 * denote-named file. A click asks the wiki store which note the link names, and opens it.
 * Exported by `$:/plugins/tiddly-app-org/org.js`.
 */
import type { TauriBridge } from "../../bridge";
import type { TwWidgetClass } from "../lib/tw-widget";
import { showMessage } from "./babel-ui";

/** The store answers `Title` or `Title#Heading`, and a title can hold "#" itself. */
const noteTitle = (found: string, exists: (title: string) => boolean): string => {
  for (let end = found.length; end > 0; end = found.lastIndexOf("#", end - 1))
    if (exists(found.slice(0, end))) return found.slice(0, end);
  return found;
};

export const defineOrgLink = (BaseWidget: TwWidgetClass) =>
  class OrgLinkWidget extends BaseWidget {
    declare document: Document;
    declare makeChildWidgets: () => void;
    declare renderChildren: (parent: Node, nextSibling: Node | null) => void;

    render(parent: Element, nextSibling: Element | null): void {
      this.parentDomNode = parent;
      this.computeAttributes();
      const anchor = this.document.createElement("a");
      anchor.className = "tc-tiddlylink";
      anchor.setAttribute("href", "#");
      anchor.addEventListener("click", (event: Event) => {
        event.preventDefault();
        event.stopPropagation();
        void this.open(event);
      });
      parent.insertBefore(anchor, nextSibling);
      this.domNodes.push(anchor);
      this.makeChildWidgets();
      this.renderChildren(anchor, null);
    }

    async open(event: Event): Promise<void> {
      const link = this.getAttribute("link") ?? "";
      let found: string | null;
      try {
        found = await (window.__TW_TAURI_BRIDGE__ as TauriBridge).org_resolve_link(link);
      } catch (error) {
        console.error("[tiddly] org_resolve_link", link, error);
        await showMessage("Couldn't open the link", `Tiddly could not look up ${link}.`);
        return;
      }
      // A `file:` link falls back to the note named like its file.
      const to = found
        ? noteTitle(found, (title) => !!(this.wiki as { getTiddler(title: string): unknown }).getTiddler(title))
        : this.getAttribute("to");
      if (!to) {
        await showMessage("Note not found", `No note in this wiki answers to ${link}.`);
        return;
      }
      this.dispatchEvent({
        type: "tm-navigate",
        navigateTo: to,
        navigateFromTitle: this.getVariable("storyTiddler"),
        navigateFromNode: this,
        event,
      });
    }
  };
