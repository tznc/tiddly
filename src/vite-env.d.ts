/// <reference types="vite/client" />
/// <reference types="vitest/client" />

interface Window {
  /** Set in Vitest setup so the wiki iframe loads from disk (jsdom has no dev server). */
  __TIDDLY_WIKI_IFRAME_SRC__?: string;
}
