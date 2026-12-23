import { type ConfirmRequest, confirmInWiki } from "../plugins/lib/confirm";

interface NavigatorEvent {
  param?: string;
  tiddlerTitle?: string;
  event?: { view?: Window | null };
}

interface NavigatorWidget {
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    tiddlerExists(title: string): boolean;
    isShadowTiddler(title: string): boolean;
  };
}

type NavigatorHandler = (this: NavigatorWidget, event: NavigatorEvent) => unknown;

interface ConfirmWidget {
  message: string;
  /** False when the wikitext says `$prompt="no"`. */
  prompt: boolean;
  invokeActions(triggeringWidget: unknown, event: unknown): boolean;
  invokeAction(triggeringWidget: unknown, event: unknown): boolean;
}

interface Tw {
  modules: {
    execute(title: "$:/core/modules/widgets/navigator.js"): {
      navigator: { prototype: Record<string, NavigatorHandler> };
    };
    execute(title: "$:/core/modules/widgets/action-confirm.js"): { "action-confirm": { prototype: ConfirmWidget } };
  };
  crypto: { setPassword(password: null): void };
  hooks: { addHook(name: string, callback: () => void): void };
  rootWidget: { eventListeners: Record<string, (() => void)[]> };
}

type Fields = Record<string, unknown>;

const QUESTIONS: Record<string, (title: string, fields: Fields) => ConfirmRequest> = {
  handleDeleteTiddlerEvent: (title, fields) => ({
    title: `Delete “${fields["draft.of"] || title}”?`,
    text: "It does not go to Trash, so you cannot restore it from there.",
    action: "Delete note",
  }),
  handleCancelTiddlerEvent: (title, fields) => ({
    title: `Discard changes to “${fields["draft.of"] || title}”?`,
    text: "The changes since your last save are lost.",
    action: "Discard changes",
  }),
  handleEditTiddlerEvent: (title) => ({
    title: `Edit “${title}”?`,
    text: "It belongs to TiddlyWiki or a plugin. Your copy will hide later updates to it.",
    action: "Edit anyway",
  }),
  handleSaveTiddlerEvent: (title, fields) => ({
    title: `Replace “${fields["draft.title"] || title}”?`,
    text: "A note with this title already exists. Saving overwrites it.",
    action: "Replace note",
  }),
};

/**
 * TiddlyWiki core asks with `window.confirm`, which answers no without a dialog on macOS.
 * Each of the navigator handlers asks before it changes anything. So the first run only
 * records the question, and a yes in our dialog runs the handler again with that answer.
 */
export const installCoreConfirm = ($tw: Tw): void => {
  const { prototype } = $tw.modules.execute("$:/core/modules/widgets/navigator.js").navigator;
  for (const [name, question] of Object.entries(QUESTIONS)) {
    const handler = prototype[name];
    prototype[name] = function (event) {
      const view = event.event?.view ?? window;
      const run = (confirm: (message?: string) => boolean): unknown => {
        const original = view.confirm;
        view.confirm = confirm;
        try {
          return handler.call(this, event);
        } finally {
          view.confirm = original;
        }
      };

      let asked: string | undefined;
      const result = run((message) => {
        asked = message;
        return false;
      });
      if (asked === undefined) return result;

      const title = event.param || event.tiddlerTitle || "";
      const isThere = () => this.wiki.tiddlerExists(title) || this.wiki.isShadowTiddler(title);
      void confirmInWiki(question(title, this.wiki.getTiddler(title)?.fields ?? {})).then((confirmed) => {
        if (confirmed && isThere()) run((message) => message === asked);
      });
      return result;
    };
  }

  const { prototype: widget } = $tw.modules.execute("$:/core/modules/widgets/action-confirm.js")["action-confirm"];
  const { invokeAction } = widget;
  widget.invokeAction = function (triggeringWidget, event) {
    if (!this.prompt) return invokeAction.call(this, triggeringWidget, event);
    void confirmInWiki({ title: "Are you sure?", text: this.message, action: "Continue" }).then((confirmed) => {
      if (confirmed) this.invokeActions(triggeringWidget, event);
    });
    return true;
  };

  const askToClearPassword = () => {
    void confirmInWiki({
      title: "Clear the password?",
      text: "TiddlyWiki then saves this wiki without encryption.",
      action: "Clear password",
    }).then((confirmed) => confirmed && $tw.crypto.setPassword(null));
  };
  // This module loads before core has a root widget and adds its own listener.
  $tw.hooks.addHook("th-page-refreshed", () => {
    $tw.rootWidget.eventListeners["tm-clear-password"] = [askToClearPassword];
  });
};
