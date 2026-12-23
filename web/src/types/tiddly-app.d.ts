// The web app shell, aliased to ../src/web/entry.tsx by plugins/app-shell.ts.
// The site does not typecheck the app's sources: the root `tsc` does.
declare module "@tiddly/app" {
  import type { ComponentType } from "react";
  const App: ComponentType;
  export default App;
}
