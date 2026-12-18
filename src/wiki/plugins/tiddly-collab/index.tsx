import type { ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

import { reportEditing, showPeers } from "./presence";
import { EditingNotice, PeerAvatars } from "./presence-ui";
import { ShareButton } from "./share";
import type { TwRequire } from "../lib/tw-widget";

declare const $tw: {
  browser: boolean;
  wiki: { getTiddler: (title: string) => { fields: Record<string, unknown> } | undefined };
};

declare const require: TwRequire;
declare const exports: Record<string, unknown>;
const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

/** A widget that mounts one React element in an inline container. */
const reactWidget = (element: (widget: { getAttribute: (name: string) => string }) => ReactElement) =>
  class extends BaseWidget {
    private root: Root | null = null;

    render(parent: Element, nextSibling: Element | null): void {
      this.parentDomNode = parent;
      this.computeAttributes();
      this.execute();
      const container = document.createElement("div");
      container.style.display = "inline-flex";
      parent.insertBefore(container, nextSibling);
      this.domNodes.push(container);
      this.root = createRoot(container);
      this.root.render(element(this));
    }

    refresh(_changedTiddlers: Record<string, boolean>): boolean {
      return false;
    }

    destroy(): void {
      this.root?.unmount();
      this.root = null;
    }
  };

if ($tw.browser) {
  const draftOf = (title: string) => {
    const of = $tw.wiki.getTiddler(title)?.fields["draft.of"];
    return typeof of === "string" ? of : undefined;
  };
  showPeers(window);
  reportEditing(document, (message) => window.parent.postMessage(message, "*"), draftOf);

  exports["tiddly-collab-share"] = reactWidget(() => <ShareButton />);
  exports["tiddly-collab-presence"] = reactWidget(() => <PeerAvatars />);
  exports["tiddly-collab-editing"] = reactWidget((widget) => {
    const title = widget.getAttribute("tiddler");
    return <EditingNotice title={draftOf(title) ?? title} />;
  });
}
