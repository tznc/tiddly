// esbuild's "text" loader (configured for the tiddly-shell bundle in
// vite-plugin-tiddlywiki.ts) turns this CSS import into a plain string default export,
// overriding Vite's ambient `*.css` module typing (which assumes side-effect-only imports).
declare module "@xterm/xterm/css/xterm.css" {
  const css: string;
  export default css;
}
