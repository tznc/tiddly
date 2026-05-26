/**
 * Two-letter monogram for the shell chrome from `$:/SiteTitle`.
 * Splits on whitespace and underscores; two+ segments → first grapheme each;
 * single segment → first two graphemes. Empty / unusable → `TW`.
 */
export const siteTitleBrandMark = (siteTitle: string): string => {
  const trimmed = siteTitle.trim();
  if (!trimmed) return "TW";

  const segments = trimmed.split(/[\s_]+/).filter((s) => s.length > 0);
  if (segments.length === 0) return "TW";

  if (segments.length >= 2) {
    const a = Array.from(segments[0]!)[0] ?? "";
    const b = Array.from(segments[1]!)[0] ?? "";
    const mark = `${a}${b}`;
    return mark ? mark.toUpperCase() : "TW";
  }

  return Array.from(segments[0]!)
    .slice(0, 2)
    .join("")
    .toUpperCase();
};
