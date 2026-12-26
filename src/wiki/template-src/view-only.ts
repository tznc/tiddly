import { onShellMessage } from "../plugins/lib/messages";
import { showNotice } from "../plugins/lib/notice";
import { isViewOnly, VIEW_ONLY_MESSAGE, VIEW_ONLY_REQUEST_MESSAGE, VIEW_ONLY_TITLE } from "../plugins/lib/view-only";

/** Note toolbar and menu buttons that write a note. The toolbar lists leave these out while view-only. */
const WRITING_BUTTONS = [
  "$:/core/ui/Buttons/edit",
  "$:/core/ui/Buttons/delete",
  "$:/core/ui/Buttons/clone",
  "$:/core/ui/Buttons/new-here",
  "$:/core/ui/Buttons/new-journal-here",
  "$:/plugins/tiddly-ai/ui/ButtonAiActions",
  "$:/plugins/tiddly-canvas/ui/ButtonDragToCanvas",
  "$:/plugins/tiddly-inbox/ui/ButtonMarkDone",
  "$:/plugins/tiddly-inbox/ui/ButtonSnooze",
  "$:/plugins/tiddly-org/ui/ButtonEditSource",
  "$:/plugins/tiddly-org/ui/ButtonTodo",
  "$:/plugins/tiddly-reminders/ui/ButtonRemind",
  "$:/plugins/tiddly-trash/ui/ButtonMoveToTrash",
  "$:/plugins/tiddly-zettelkasten/ui/ButtonAddToZettelkasten",
  "$:/plugins/tiddly-zettelkasten/ui/ButtonCycleZettelType",
];

type Wiki = {
  getTiddler(title: string): unknown;
  addTiddler(t: unknown): void;
  deleteTiddler(title: string): void;
};
type Handler = (this: unknown, event: unknown) => unknown;
type Tw = {
  wiki: Wiki;
  modules: { execute(title: string): unknown };
  hooks?: { addHook(name: string, hook: (event: unknown) => unknown): void };
};

/** Note actions of the core navigator that no hook can cancel. Without this, a key or a button still runs them. */
const WRITING_HANDLERS = ["handleNewTiddlerEvent", "handleDeleteTiddlerEvent", "handlePerformImportEvent"];

const refuse = () => {
  showNotice({ text: "View only: ask the owner for edit access" });
  return false;
};

/** The one switch: follows the role the shell sends, and cancels new and edit from any button or key. */
export function installViewOnly($tw: Tw) {
  // The core reads the result of this hook, unlike th-new-tiddler's.
  $tw.hooks?.addHook("th-editing-tiddler", (event) => (isViewOnly($tw.wiki) ? refuse() : event));
  const { navigator } = $tw.modules.execute("$:/core/modules/widgets/navigator.js") as {
    navigator: { prototype: Record<string, Handler> };
  };
  for (const name of WRITING_HANDLERS) {
    const handle = navigator.prototype[name];
    navigator.prototype[name] = function (event) {
      return isViewOnly($tw.wiki) ? refuse() : handle.call(this, event);
    };
  }
  onShellMessage(({ type, viewOnly }) => {
    if (type !== VIEW_ONLY_MESSAGE || Boolean(viewOnly) === isViewOnly($tw.wiki)) return;
    document.documentElement.toggleAttribute("data-view-only", Boolean(viewOnly));
    if (viewOnly)
      $tw.wiki.addTiddler({
        title: VIEW_ONLY_TITLE,
        text: "yes",
        list: WRITING_BUTTONS,
      });
    else $tw.wiki.deleteTiddler(VIEW_ONLY_TITLE);
  });
  window.parent.postMessage({ type: VIEW_ONLY_REQUEST_MESSAGE }, "*");
}
