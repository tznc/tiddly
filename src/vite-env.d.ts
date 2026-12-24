/// <reference types="vite/client" />
/// <reference types="vitest/client" />

interface Window {
  /** Set in Vitest setup so the wiki iframe loads from disk (jsdom has no dev server). */
  __TIDDLY_WIKI_IFRAME_SRC__?: string;
  /** Approved plugin packs the wiki iframe preloads before boot (user-plugins-preload). */
  /** Where the open wiki opens, without the `#` part (NoteLinks.tsx). */
  __TIDDLY_WIKI_ADDRESS__?: string;
  __TIDDLY_BOOT_PLUGINS__?: Record<string, string>[];
  /** Set by title_bar.rs on macOS, where the page draws under the window buttons. */
  __TIDDLY_OVERLAY_TITLE_BAR__?: boolean;
  /** Lets the wiki iframe act as the title bar too (title-bar-preload). */
  __TIDDLY_ATTACH_TITLE_BAR__?: (win: Window) => void;
}
