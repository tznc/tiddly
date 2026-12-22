# Formal verification (LemmaScript)

This file applies to the verified plugin modules listed in `LemmaScript-files.txt` at the repository root. Paths below are relative to the repository root.

`npm run verify` translates `//@`-annotated TypeScript to Lean 4 and runs `lake build`. CI fails if a committed generated file is stale.

- **Setup.** Install elan. Clone `midspiral/LemmaScript` to `../LemmaScript` and `namin/velvet` (branch `lemma2`) to `../velvet`. Run `lake exe cache get` once.
- **Files.** `<m>.types.lean` and `<m>.def.lean` are generated: commit them and never edit them. You write `<m>.spec.lean` and `<m>.proof.lean`. Always set `//@ lean-module <plugin>-<file>`, because Lean module names are global.
- **Add a module.** Mark the function `//@ verify`. Add the file to `LemmaScript-files.txt` and to the `changes` path list in `.github/workflows/lemmascript.yml`. Add a `lean_lib` to `lakefile.lean`.
- **Limits (v0.6.22).**
  - A type with a `Record` or `Map` field does not build. Mark it `//@ skip` (see `trash-core.ts`).
  - `.indexOf()` and spreading a `Record` are not supported.
  - Velvet checks loop invariants on `break`. Use a loop condition instead.
  - Wrap regex, `$tw` and nested `Array.from` in an `//@ extern` helper. Do not add `//@ ensures` to an extern unless you must, because it becomes a trusted axiom.
- **Pin.** The `lemmascript@` version in `package.json` must match `ls-ref` in the workflow.
