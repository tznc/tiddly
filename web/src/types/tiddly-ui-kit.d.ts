// The plugin UI kit (../src/wiki/plugins/tiddly-ui/kit.ts), aliased in
// plugins/app-shell.ts. Its types come from the repository root's React, so
// the site does not type-check against them.
declare module "@tiddly/ui-kit" {
  const kit: Record<string, unknown> & { React: typeof import("react") };
  export = kit;
}
