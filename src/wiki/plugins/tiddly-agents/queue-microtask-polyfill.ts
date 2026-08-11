// Must be imported before "@xterm/xterm" in agent-terminal.tsx.
//
// TiddlyWiki's Node-based CLI build ("tiddlywiki --build app", which produces
// public/wiki/index.html) evaluates every bundled widget module once via
// `$tw.utils.evalGlobal` to register its exports -- including in Node, not just in the
// browser at runtime. That eval context doesn't carry Node's ambient `queueMicrotask`
// global, and @xterm/xterm references it unconditionally at module scope, so requiring
// it during that build-time eval throws `ReferenceError: queueMicrotask is not
// defined` and breaks the wiki build. ESM import order guarantees this file's top-level
// code runs before @xterm/xterm's, since import statements execute in source order.
const globalScope = globalThis as { queueMicrotask?: (callback: () => void) => void };

if (typeof globalScope.queueMicrotask !== "function") {
  globalScope.queueMicrotask = (callback: () => void) => {
    Promise.resolve().then(callback);
  };
}

export {};
