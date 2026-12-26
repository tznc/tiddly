import { describe, expect, it } from "vitest";
import { FIRST_PARTY_THEMES } from "./first-party";
import { BUNDLED_THEMES, TIDDLY_THEME, parseTwList, readThemePack, tiddlySlug, tiddlyStyleTitle } from "./contract";

const pack = (fields: Record<string, string>, tiddlers: Record<string, Record<string, string>>) => ({
  "plugin-type": "theme",
  type: "application/json",
  text: JSON.stringify({ tiddlers }),
  ...fields,
});

/* A theme pack lists styles and layouts as tagged inner tiddlers and its colour schemes in a field. */
describe("theme contract", () => {
  it("reads styles, layouts and colour schemes from a theme pack", () => {
    const dusk = pack(
      {
        title: "$:/themes/acme/dusk",
        name: "Dusk",
        description: "Warm dark theme",
        "tiddly-color-schemes": "light dark",
      },
      {
        "$:/themes/acme/dusk/styles/ember": {
          title: "$:/themes/acme/dusk/styles/ember",
          tags: "$:/tags/Tiddly/ThemeStyle",
          caption: "Ember",
          description: "Warm reds",
          text: "body{}",
        },
        "$:/themes/acme/dusk/layouts/wide": {
          title: "$:/themes/acme/dusk/layouts/wide",
          tags: "[[$:/tags/Layout]] other",
          name: "Wide",
          description: "Full-width story river",
        },
        "$:/themes/acme/dusk/base": {
          title: "$:/themes/acme/dusk/base",
          tags: "$:/tags/Stylesheet",
          text: "",
        },
      },
    );
    expect(readThemePack(dusk)).toEqual({
      title: "$:/themes/acme/dusk",
      name: "Dusk",
      description: "Warm dark theme",
      styles: [
        {
          title: "$:/themes/acme/dusk/styles/ember",
          caption: "Ember",
          description: "Warm reds",
        },
      ],
      layouts: [
        {
          title: "$:/themes/acme/dusk/layouts/wide",
          name: "Wide",
          description: "Full-width story river",
        },
      ],
      colorSchemes: ["light", "dark"],
      canToggleColorScheme: true,
    });
  });

  it("treats a theme without the contract as one light scheme with no styles or layouts", () => {
    const plain = readThemePack(pack({ title: "$:/themes/tiddlywiki/vanilla" }, {}));
    expect(plain?.name).toBe("vanilla");
    expect(plain?.styles).toEqual([]);
    expect(plain?.layouts).toEqual([]);
    expect(plain?.colorSchemes).toEqual(["light"]);
    expect(plain?.canToggleColorScheme).toBe(false);
  });

  it("keeps a dark-only theme from offering the light/dark toggle", () => {
    const night = readThemePack(pack({ title: "$:/themes/acme/night", "tiddly-color-schemes": "dark bogus" }, {}));
    expect(night?.colorSchemes).toEqual(["dark"]);
    expect(night?.canToggleColorScheme).toBe(false);
  });

  it("falls back to the caption or title when a style or layout has no name", () => {
    const theme = readThemePack(
      pack(
        { title: "$:/themes/acme/min" },
        {
          "$:/themes/acme/min/styles/plain": {
            title: "$:/themes/acme/min/styles/plain",
            tags: "$:/tags/Tiddly/ThemeStyle",
          },
          "$:/themes/acme/min/layouts/one": {
            title: "$:/themes/acme/min/layouts/one",
            tags: "$:/tags/Layout",
            caption: "One column",
          },
        },
      ),
    );
    expect(theme?.styles[0]?.caption).toBe("plain");
    expect(theme?.layouts[0]?.name).toBe("One column");
  });

  it("reads preview colours of a theme and its styles; a style without its own takes the theme's", () => {
    const style = (slug: string, fields: Record<string, string> = {}) => ({
      title: slug,
      tags: "$:/tags/Tiddly/ThemeStyle",
      ...fields,
    });
    const theme = readThemePack(
      pack(
        { title: "$:/themes/acme/dusk", "tiddly-preview": "#1d1a24 #272331 #e9e2f2 #b9f" },
        { ember: style("ember", { "tiddly-preview": "#1d1a24  #272331 #E9E2F2 #f29d52" }), tide: style("tide") },
      ),
    );
    const base = { bg: "#1d1a24", surface: "#272331", ink: "#e9e2f2", action: "#b9f" };
    expect(theme?.preview).toEqual(base);
    expect(theme?.styles.map((entry) => entry.preview)).toEqual([{ ...base, ink: "#E9E2F2", action: "#f29d52" }, base]);
  });

  it("shows no preview unless a theme lists four hex colours, so a theme cannot load a URL", () => {
    const preview = (value: string) =>
      readThemePack(pack({ title: "$:/themes/acme/dusk", "tiddly-preview": value }, {}))?.preview;
    expect(preview("#111 #222 #333")).toBeUndefined();
    expect(preview("#111 #222 #333 #444 #555")).toBeUndefined();
    expect(preview("#111 #222 #333 url(https://example.com/x.png)")).toBeUndefined();
    expect(preview("red #222 #333 #444")).toBeUndefined();
    expect(preview("")).toBeUndefined();
  });

  it("ignores packs that are not themes or whose text is not JSON", () => {
    expect(
      readThemePack({
        title: "$:/plugins/acme/x",
        "plugin-type": "plugin",
        text: "{}",
      }),
    ).toBeNull();
    expect(
      readThemePack({
        title: "$:/themes/acme/bad",
        "plugin-type": "theme",
        text: "nope",
      })?.styles,
    ).toEqual([]);
  });

  it("parses TiddlyWiki title lists", () => {
    expect(parseTwList("a [[b c]]  d")).toEqual(["a", "b c", "d"]);
    expect(parseTwList(undefined)).toEqual([]);
  });

  it("describes the Tiddly theme with its default palette first, then every first-party palette", () => {
    expect(TIDDLY_THEME.title).toBe("$:/themes/tiddly-theme");
    expect(TIDDLY_THEME.colorSchemes).toEqual(["light", "dark"]);
    expect(TIDDLY_THEME.canToggleColorScheme).toBe(true);
    expect(TIDDLY_THEME.styles.map((style) => style.caption)).toEqual([
      "Tiddly",
      ...FIRST_PARTY_THEMES.map((theme) => theme.name),
    ]);
    expect(TIDDLY_THEME.styles[1]?.title).toBe(tiddlyStyleTitle(FIRST_PARTY_THEMES[0]?.slug ?? ""));
  });

  it("offers the Tiddly theme first, then TiddlyWiki's own themes in light and dark", () => {
    expect(BUNDLED_THEMES.map((theme) => theme.name)).toEqual(["Tiddly", "Snow White", "Vanilla"]);
    expect(BUNDLED_THEMES.every((theme) => theme.canToggleColorScheme)).toBe(true);
  });

  it("picks the Tiddly palette from the selected style, the old slug, or the default", () => {
    const tiddly = TIDDLY_THEME.title;
    expect(tiddlySlug({ theme: tiddly, style: tiddlyStyleTitle("nord"), legacy: "sepia" })).toBe("nord");
    expect(tiddlySlug({ theme: tiddly, style: tiddlyStyleTitle("default"), legacy: "sepia" })).toBe("");
    expect(tiddlySlug({ theme: undefined, style: undefined, legacy: " mono " })).toBe("mono");
    expect(tiddlySlug({ theme: tiddly, style: "$:/themes/acme/dusk/styles/ember", legacy: "mono" })).toBe("");
    expect(tiddlySlug({ theme: "$:/themes/acme/dusk", style: tiddlyStyleTitle("nord"), legacy: "mono" })).toBe("");
    for (const theme of ["$:/themes/tiddlywiki/snowwhite", "$:/themes/tiddlywiki/vanilla"]) {
      expect(tiddlySlug({ theme, style: tiddlyStyleTitle("nord"), legacy: "mono" })).toBe("tiddlywiki");
    }
  });
});
