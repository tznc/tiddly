import { transform } from "sucrase";
import { findSyntaxProblem } from "./syntax";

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
 * It never runs the source. The result expects `kit`, `exports` and `require` in scope.
 */
export const compileJsx = (source: string): CompileResult => {
  let code: string;
  try {
    ({ code } = transform(source, {
      transforms: ["jsx", "imports"],
      jsxPragma: "kit.React.createElement",
      jsxFragmentPragma: "kit.React.Fragment",
      production: true,
    }));
  } catch (error) {
    const { message, loc } = error as Error & { loc?: { line: number; column: number } };
    return fail(message.replace(/\s*\(\d+:\d+\)$/, ""), loc?.line ?? null, loc?.column ?? null);
  }
  const { tag, errorLine } = findSyntaxProblem(source);
  if (tag) return fail(tag.message, tag.line);
  // Read from the compiled code: there every import is a `require` call, and one in a string is not.
  for (const [, name] of code.matchAll(/(?:^|[=;(])\s*require\('([^']+)'\)/gm)) {
    if (Object.hasOwn(IMPORTS, name)) continue;
    const line = source.split("\n").findIndex((text) => text.includes(`"${name}"`) || text.includes(`'${name}'`));
    return fail(`"${name}" is not available. Import from "react" or "tiddly".`, line + 1 || null);
  }
  if (!/\bexports\.\s*default\s*=/.test(code)) {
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
