import {
  type FirstPartyTheme,
  THEME_TOKENS,
  type ThemeTokens,
} from "./first-party";

const declarations = (
  tokens: ThemeTokens,
  fonts?: FirstPartyTheme["fonts"],
): string => {
  const colours = THEME_TOKENS.map(
    (token) => `--color-${token}:${tokens[token]};`,
  ).join("");
  return fonts
    ? `${colours}--font-display:${fonts.display};--font-text:${fonts.text};`
    : colours;
};

/**
 * CSS for the given themes, each scoped to html[data-tiddly-theme="<slug>"]. Dark tokens
 * follow design/tokens.css: an explicit data-theme="dark", or the system setting when the
 * user has not picked light.
 */
export const themeCss = (themes: FirstPartyTheme[]): string =>
  themes
    .map((theme) => {
      const scope = `html[data-tiddly-theme="${theme.slug}"]`;
      const dark = declarations(theme.dark, theme.fonts);
      return [
        `${scope}{${declarations(theme.light, theme.fonts)}}`,
        `${scope}[data-theme="dark"]{${dark}}`,
        `@media (prefers-color-scheme:dark){${scope}:not([data-theme="light"]){${dark}}}`,
      ].join("\n");
    })
    .join("\n");
