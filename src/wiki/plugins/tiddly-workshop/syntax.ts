import { jsxLanguage } from "@codemirror/lang-javascript";

export interface SyntaxProblem {
  message: string;
  line: number;
}

/** What the JSX compiler lets through: a closing tag that does not match, and where broken code starts. */
export const findSyntaxProblem = (source: string): { tag: SyntaxProblem | null; errorLine: number | null } => {
  const lineAt = (at: number) => source.slice(0, at).split("\n").length;
  let tag: SyntaxProblem | null = null;
  let errorLine: number | null = null;
  jsxLanguage.parser.parse(source).iterate({
    enter: ({ type, name, node, from }) => {
      if (type.isError) errorLine ??= lineAt(from);
      if (name !== "JSXElement" || tag) return;
      const open = node.firstChild;
      const close = node.lastChild;
      if (!open || !close || !/^JSX(Fragment|Open)Tag$/.test(open.name) || close.name !== "JSXCloseTag") return;
      const nameOf = (from: number, to: number) => /^<\/?\s*([^\s/>]*)/.exec(source.slice(from, to))?.[1] ?? "";
      const opened = nameOf(open.from, open.to);
      const closed = nameOf(close.from, close.to);
      if (opened === closed) return;
      const line = lineAt(close.from);
      tag = { message: `<${opened}> from line ${lineAt(open.from)} is closed by </${closed}>.`, line };
    },
  });
  return { tag, errorLine };
};
