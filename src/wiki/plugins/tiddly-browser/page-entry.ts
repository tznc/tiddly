import type { ToPage } from "./messages";
import { startPageScript } from "./page-script";

type PageWindow = Window & {
  ipc?: { postMessage(text: string): void };
  __tiddlyPage?: (message: ToPage) => void;
};

const page = window as PageWindow;
// Frames inside the page stay as they are.
if (window.top === window && page.ipc) {
  const { ipc } = page;
  page.__tiddlyPage = startPageScript((text) => ipc.postMessage(text));
}
