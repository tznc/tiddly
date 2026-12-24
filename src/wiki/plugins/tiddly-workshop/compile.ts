import { transform } from "sucrase";
import { readSyntax } from "./syntax";

export type CompileResult =
  { ok: true; code: string } | { ok: false; message: string; line: number | null; column: number | null };

/** What workshop source can import, and the expression each name stands for in the pack. */
export const IMPORTS: Record<string, string> = { react: "kit.React", tiddly: "kit" };

const fail = (message: string, line: number | null = null, column: number | null = null): CompileResult => ({
  ok: false,
  message,
  line,
  column,
});

/**
 * Compiles workshop source (one module with JSX and `import`) to a CommonJS body.
 * It never runs the source. `runs` is what to compile in its place, with the same lines. The result expects `kit`, `exports` and `require` in scope.
 */
export const compileJsx = (source: string, runs = source): CompileResult => {
  const { tag, errorLine, imports } = readSyntax(source);
  // An error before the tag can be why the tag looks unclosed.
  const tagFirst = tag && (errorLine === null || errorLine >= tag.line);
  let code: string;
  try {
    ({ code } = transform(runs, {
      transforms: ["jsx", "typescript", "imports"],
      jsxPragma: "kit.React.createElement",
      jsxFragmentPragma: "kit.React.Fragment",
      keepUnusedImports: true,
      production: true,
    }));
  } catch (error) {
    if (tagFirst) return fail(tag.message, tag.line);
    const { message, loc } = error as Error & { loc?: { line: number; column: number } };
    // The compiler often notices the mistake only lines later, or blames the start of the function.
    const line = errorLine ?? loc?.line ?? null;
    return fail(message.replace(/\s*\(\d+:\d+\)$/, ""), line, line === loc?.line ? (loc?.column ?? null) : null);
  }
  if (tagFirst) return fail(tag.message, tag.line);
  const unknown = imports.find(({ name }) => !Object.hasOwn(IMPORTS, name));
  if (unknown) return fail(`"${unknown.name}" is not available. Import from "react" or "tiddly".`, unknown.line);
  if (!/\bexports\.\s*default\s*=|\w+From\(\w+, 'default',/.test(code)) {
    return fail("Export your component: export default function MyPlugin() { … }");
  }
  try {
    // The JSX compiler lets some broken JavaScript through. This parses it and never calls it.
    new Function("kit", "exports", "require", code);
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error), errorLine);
  }
  return { ok: true, code };
};
