import type { PrismTheme } from "prism-react-renderer";

// One code theme for both site themes: the tokens in design/tokens.css switch with data-theme.
// Green mixes in some ink, so it stays readable on the recessed ground.
const string = "color-mix(in srgb, var(--color-success) 80%, var(--color-ink))";

export const codeTheme: PrismTheme = {
  plain: { color: "var(--color-ink)", backgroundColor: "var(--color-surface-2)" },
  styles: [
    { types: ["comment", "prolog", "doctype", "cdata"], style: { color: "var(--color-muted)" } },
    { types: ["string", "attr-value", "char", "inserted", "url"], style: { color: string } },
    {
      types: ["keyword", "tag", "selector", "function", "class-name", "builtin", "atrule"],
      style: { color: "var(--color-action)" },
    },
    { types: ["property", "attr-name", "key"], style: { color: "var(--color-accent-soft-ink)" } },
    { types: ["number", "boolean", "constant", "symbol", "deleted"], style: { color: "var(--color-danger)" } },
  ],
};
