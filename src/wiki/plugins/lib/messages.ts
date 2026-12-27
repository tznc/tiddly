type Message = { type?: unknown } & Record<string, unknown>;

/**
 * Runs `handler` for messages to `win` from the window that `sender()` returns, or from `win`
 * itself. Any other window can post here too, also a sandboxed plugin preview or an embedded
 * page, so its messages are dropped, as are those of a sender that has left `win`'s origin.
 * Returns a stop function.
 */
const listen = (win: Window, sender: () => Window | null | undefined, handler: (message: Message) => void) => {
  const onMessage = ({ source, origin, data }: MessageEvent) => {
    // Only a message that a test builds by hand has no origin. A browser says "null" at least.
    if (origin && origin !== win.location.origin) return;
    if (source && data && (source === win || source === sender())) handler(data as Message);
  };
  win.addEventListener("message", onMessage);
  return () => win.removeEventListener("message", onMessage);
};

/** The open wiki's iframe, which `Wiki.tsx` renders. */
export const wikiIframe = () => document.querySelector<HTMLIFrameElement>('iframe[aria-label="TiddlyWiki"]');

/** For the shell: listens for messages from the wiki iframe. */
export const onWikiMessage = (handler: (message: Message) => void) =>
  listen(window, () => wikiIframe()?.contentWindow, handler);

/** For the wiki iframe: listens for messages from the shell. */
export const onShellMessage = (handler: (message: Message) => void, win: Window = window) =>
  listen(win, () => win.parent, handler);
