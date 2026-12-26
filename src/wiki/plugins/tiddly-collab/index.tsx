import type { ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

import { reportEditing, showPeers } from "./presence";
import { EditingNotice, PeerAvatars, showOverlayNotices } from "./presence-ui";
import { ShareButton } from "./share";
import type { TwRequire } from "../lib/tw-widget";

declare const $tw: {
  browser: boolean;
  wiki: { getTiddler: (title: string) => { fields: Record<string, unknown> } | undefined };
  Story: new () => { navigateTiddler: (title: string) => void };
};

declare const require: TwRequire;
declare const exports: Record<string, unknown>;
const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

/** A widget that mounts one React element in an inline container. */
type WidgetApi = { getAttribute: (name: string) => string };
const reactWidget = (element: (widget: WidgetApi) => ReactElement) =>
  class extends BaseWidget {
    private root: Root | null = null;

    render(parent: Element, nextSibling: Element | null): void {
      this.parentDomNode = parent;
      this.computeAttributes();
      this.execute();
      const container = document.createElement("div");
      // Hidden while empty, or it would add a blank line above every note.
      container.className = "inline-flex empty:hidden";
      parent.insertBefore(container, nextSibling);
      this.domNodes.push(container);
      this.root = createRoot(container);
      this.root.render(element(this));
    }

    refresh(_changedTiddlers: Record<string, boolean>): boolean {
      return false;
    }

    onDestroy(): void {
      this.root?.unmount();
      this.root = null;
    }
  };

/** Set by the shell's disabled list while the collab feature preview is off. */
const DISABLED_TITLE = "$:/config/Plugins/Disabled/$:/plugins/tiddly-collab";
const disabled = $tw.browser && $tw.wiki?.getTiddler(DISABLED_TITLE)?.fields.text === "yes";

if (disabled) {
  // Keep the widget names defined so the UI tiddlers render nothing, not an error.
  for (const name of ["tiddly-collab-share", "tiddly-collab-presence", "tiddly-collab-editing"]) {
    exports[name] = BaseWidget;
  }
} else if ($tw.browser) {
  const draftOf = (title: string) => {
    const of = $tw.wiki.getTiddler(title)?.fields["draft.of"];
    return typeof of === "string" ? of : undefined;
  };
  showPeers(window);
  showOverlayNotices(document, draftOf);
  reportEditing(document, (message) => window.parent.postMessage(message, "*"), draftOf);

  // Header anchors render outside the navigator, so `tm-navigate` would not
  // reach the story; drive the story list directly.
  exports["tiddly-collab-share"] = reactWidget(() => (
    <ShareButton onOpen={(title) => new $tw.Story().navigateTiddler(title)} />
  ));
  exports["tiddly-collab-presence"] = reactWidget(() => <PeerAvatars />);
  exports["tiddly-collab-editing"] = reactWidget((widget) => {
    const title = widget.getAttribute("tiddler");
    // JSON text, such as a drawing or a board, syncs as one value.
    const whole = /(\/|\+)json$/.test(String($tw.wiki.getTiddler(title)?.fields.type ?? ""));
    return <EditingNotice title={draftOf(title) ?? title} whole={whole} />;
  });
}
