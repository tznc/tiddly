import type { Plugin } from "postcss";

// Tailwind writes `group-has-*` as `.x:is(:where(.group):has(A) *)`. Chromium cannot see which elements
// such a rule reaches, so one inserted node restyles the whole page. `:where(.group):has(A) .x` matches
// the same elements with the same specificity.
const GROUP_HAS = /:is\((:where\(\.group[^)]*\)(?:\[[^\]]*\])?:has\((?:[^()]|\([^()]*\))*\)) \*\)/;

const flatten = (selector: string): string => {
  const match = GROUP_HAS.exec(selector);
  if (!match) return selector;
  // A combinator or an open bracket before the match would change what the selector matches, so it stays as it is.
  const before = selector
    .slice(0, match.index)
    .replace(/\\./g, "")
    .replace(/\((?:[^()]|\([^()]*\))*\)/g, "");
  return /[\s>+~(]/.test(before) ? selector : `${match[1]} ${selector.replace(match[0], "")}`;
};

export const flattenGroupHas: Plugin = {
  postcssPlugin: "flatten-group-has",
  Rule(rule) {
    const selectors = rule.selectors.map(flatten);
    if (selectors.some((selector, i) => selector !== rule.selectors[i])) rule.selectors = selectors;
  },
};
