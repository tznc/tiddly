export function toPlainSnippet(input: string): string {
  if (!input) return "";
  return input
    .replace(/\\([\[\]])/g, "$1")
    .replace(/\[\[([^[\]]+?)\]\]/g, (_match, body: string) => {
      const [labelOrTarget] = body.split("|");
      return labelOrTarget?.trim() ?? "";
    })
    .replace(/{{[^}]+}}/g, " ")
    .replace(/''/g, "")
    .replace(/\/\/+/g, "")
    .replace(/__+/g, "")
    .replace(/~~+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
