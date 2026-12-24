import { tsxLanguage } from "@codemirror/lang-javascript";

export interface SyntaxProblem {
  message: string;
  line: number;
}

export interface SourceImport {
  name: string;
  line: number;
}

/** What the JSX compiler does not report well: tags that are not closed, where broken code starts, and imports. */
export const readSyntax = (
  source: string,
): { tag: SyntaxProblem | null; errorLine: number | null; imports: SourceImport[] } => {
  const lineAt = (at: number) => source.slice(0, at).split("\n").length;
  const imports: SourceImport[] = [];
  let tag: SyntaxProblem | null = null;
  let errorLine: number | null = null;
  tsxLanguage.parser.parse(source).iterate({
    enter: ({ type, name, node, from }) => {
      if (type.isError) errorLine ??= lineAt(from);
      const called = name === "CallExpression" && /^require\s*\(/.test(source.slice(from, node.to));
      if (called || name === "ImportDeclaration" || name === "ExportDeclaration" || name === "DynamicImport") {
        const text = (called ? node.getChild("ArgList") : node)?.getChild("String");
        if (text) imports.push({ name: source.slice(text.from + 1, text.to - 1), line: lineAt(text.from) });
      }
      if (name !== "JSXElement" || tag) return;
      const open = node.firstChild;
      const close = node.lastChild;
      if (!open || !close || !/^JSX(Fragment|Open)Tag$/.test(open.name)) return;
      const nameOf = (from: number, to: number) => /^<\/?\s*([^\s/>]*)/.exec(source.slice(from, to))?.[1] ?? "";
      const opened = nameOf(open.from, open.to);
      const line = lineAt(open.from);
      if (close.name !== "JSXCloseTag") {
        tag = { message: `<${opened}> is not closed. Add </${opened}>.`, line };
        return;
      }
      const closed = nameOf(close.from, close.to);
      if (opened === closed) return;
      tag = { message: `<${opened}> from line ${line} is closed by </${closed}>.`, line: lineAt(close.from) };
    },
  });
  return { tag, errorLine, imports };
};
