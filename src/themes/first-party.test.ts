import { describe, expect, it } from "vitest";

import {
  FIRST_PARTY_THEMES,
  THEME_TOKENS,
  type ThemeTokens,
} from "./first-party";
import { themeCss } from "./css";

const channel = (value: number) => {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) =>
    Number.parseInt(hex.slice(i, i + 2), 16),
  );
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};

const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const textPairs: Array<[keyof ThemeTokens, keyof ThemeTokens]> = [
  ["ink", "bg"],
  ["ink", "surface"],
  ["ink", "surface-2"],
  ["muted", "bg"],
  ["muted", "surface"],
  ["action-ink", "action"],
  ["accent-soft-ink", "accent-soft"],
];

describe("first-party themes", () => {
  it("ships Nord, Solarized, Mono and Sepia", () => {
    expect(FIRST_PARTY_THEMES.map((theme) => theme.slug)).toEqual([
      "nord",
      "solarized",
      "mono",
      "sepia",
    ]);
  });

  for (const theme of FIRST_PARTY_THEMES) {
    for (const mode of ["light", "dark"] as const) {
      it(`${theme.slug} ${mode} defines every token as a hex colour`, () => {
        for (const token of THEME_TOKENS) {
          expect(theme[mode][token]).toMatch(/^#[0-9a-f]{6}$/);
        }
      });

      for (const [text, ground] of textPairs) {
        it(`${theme.slug} ${mode}: ${text} on ${ground} meets WCAG AA`, () => {
          expect(
            contrast(theme[mode][text], theme[mode][ground]),
          ).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
  }
});

describe("themeCss", () => {
  const nord = FIRST_PARTY_THEMES[0];
  const css = themeCss([nord]);

  it("scopes light tokens to the theme attribute", () => {
    expect(css).toContain(
      `html[data-tiddly-theme="nord"]{--color-bg:${nord.light.bg};`,
    );
  });

  it("scopes dark tokens to the explicit and the system dark mode", () => {
    expect(css).toContain(
      `html[data-tiddly-theme="nord"][data-theme="dark"]{--color-bg:${nord.dark.bg};`,
    );
    expect(css).toContain(
      `@media (prefers-color-scheme:dark){html[data-tiddly-theme="nord"]:not([data-theme="light"]){--color-bg:${nord.dark.bg};`,
    );
  });

  it("sets fonts only for themes that define them", () => {
    expect(css).not.toContain("--font-text");
    const mono = FIRST_PARTY_THEMES.find((theme) => theme.slug === "mono");
    expect(themeCss(mono ? [mono] : [])).toContain(
      `--font-text:${mono?.fonts?.text}`,
    );
  });
});
