import { describe, expect, it } from "vitest";

import {
  ANKI_PROFILE_PREFIX,
  buildAnkiCsv,
  csvEscapeField,
  defaultExportFileName,
  DEFAULT_PROFILE_DEFAULTS,
  parseProfileTiddler,
  profileTitleForName,
  sanitizeAnkiTag,
  serializeProfile,
  slugifyProfileName,
  tiddlerAnkiTags,
  type AnkiExportProfile,
} from "./anki-core";

function profile(overrides: Partial<AnkiExportProfile> = {}): AnkiExportProfile {
  return {
    title: `${ANKI_PROFILE_PREFIX}spanish-vocab`,
    name: "Spanish vocab",
    filter: "[tag[Spanish]]",
    deckName: "Spanish vocab",
    noteType: DEFAULT_PROFILE_DEFAULTS.noteType,
    frontField: DEFAULT_PROFILE_DEFAULTS.frontField,
    backField: DEFAULT_PROFILE_DEFAULTS.backField,
    includeTags: false,
    ...overrides,
  };
}

describe("slugifyProfileName", () => {
  it("lowercases and dashes non-alphanumeric runs", () => {
    expect(slugifyProfileName("Spanish Vocab!!")).toBe("spanish-vocab");
  });

  it("falls back to 'export' when nothing alphanumeric survives", () => {
    expect(slugifyProfileName("???")).toBe("export");
  });
});

describe("profileTitleForName", () => {
  it("returns the base title when unused", () => {
    expect(profileTitleForName("Spanish vocab", [])).toBe(`${ANKI_PROFILE_PREFIX}spanish-vocab`);
  });

  it("appends a numeric suffix on collision", () => {
    const existing = [`${ANKI_PROFILE_PREFIX}spanish-vocab`, `${ANKI_PROFILE_PREFIX}spanish-vocab-2`];
    expect(profileTitleForName("Spanish vocab", existing)).toBe(`${ANKI_PROFILE_PREFIX}spanish-vocab-3`);
  });
});

describe("serializeProfile / parseProfileTiddler round trip", () => {
  it("round-trips all profile fields", () => {
    const p = profile({ includeTags: true, deckName: "Custom Deck" });
    const text = serializeProfile(p);
    const parsed = parseProfileTiddler(p.title, text);
    expect(parsed).toEqual(p);
  });

  it("returns null for malformed JSON", () => {
    expect(parseProfileTiddler("$:/x", "not json")).toBeNull();
  });

  it("returns null when name or filter is missing", () => {
    expect(parseProfileTiddler("$:/x", JSON.stringify({ filter: "[all[tiddlers]]" }))).toBeNull();
    expect(parseProfileTiddler("$:/x", JSON.stringify({ name: "X" }))).toBeNull();
  });

  it("fills in defaults for missing optional fields", () => {
    const parsed = parseProfileTiddler("$:/x", JSON.stringify({ name: "Bare", filter: "[all[tiddlers]]" }));
    expect(parsed).toEqual({
      title: "$:/x",
      name: "Bare",
      filter: "[all[tiddlers]]",
      deckName: "Bare",
      noteType: "Basic",
      frontField: "title",
      backField: "text",
      includeTags: false,
    });
  });
});

describe("csvEscapeField", () => {
  it("passes through plain text unquoted", () => {
    expect(csvEscapeField("hola")).toBe("hola");
  });

  it("quotes and doubles internal quotes when the field has a comma, quote, or newline", () => {
    expect(csvEscapeField('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(csvEscapeField("line1\nline2")).toBe('"line1\nline2"');
  });
});

describe("sanitizeAnkiTag", () => {
  it("collapses internal whitespace to underscores", () => {
    expect(sanitizeAnkiTag("  irregular verb  ")).toBe("irregular_verb");
  });
});

describe("tiddlerAnkiTags", () => {
  it("parses a TW list-field string and sanitizes each tag", () => {
    expect(tiddlerAnkiTags({ tags: "Spanish [[irregular verb]]" })).toEqual(["Spanish", "irregular_verb"]);
  });

  it("returns an empty list when there is no tags field", () => {
    expect(tiddlerAnkiTags({})).toEqual([]);
  });
});

describe("buildAnkiCsv", () => {
  it("emits Anki directive lines followed by Front,Back rows", () => {
    const csv = buildAnkiCsv(profile(), [
      { title: "Hola", fields: { text: "Hello" } },
      { title: "Adios", fields: { text: "Goodbye" } },
    ]);
    expect(csv).toBe(
      ["#separator:Comma", "#html:false", "#notetype:Basic", "#deck:Spanish vocab", "Hola,Hello", "Adios,Goodbye", ""].join("\n"),
    );
  });

  it("adds a tags column and #tags directive when includeTags is set", () => {
    const csv = buildAnkiCsv(profile({ includeTags: true }), [{ title: "Hola", fields: { text: "Hello", tags: "Spanish greeting" } }]);
    expect(csv).toContain("#tags column:3");
    expect(csv).toContain("Hola,Hello,Spanish greeting");
  });

  it("skips rows whose front field is blank", () => {
    const csv = buildAnkiCsv(profile({ frontField: "missing" }), [{ title: "Hola", fields: { text: "Hello" } }]);
    expect(csv).toBe(["#separator:Comma", "#html:false", "#notetype:Basic", "#deck:Spanish vocab", ""].join("\n"));
  });

  it("escapes commas and quotes in field values", () => {
    const csv = buildAnkiCsv(profile(), [{ title: 'Say "hi"', fields: { text: "a, b" } }]);
    expect(csv).toContain('"Say ""hi""","a, b"');
  });

  it("uses the tiddler title as the front field by default", () => {
    const csv = buildAnkiCsv(profile({ frontField: "title", backField: "text" }), [{ title: "Casa", fields: { text: "House" } }]);
    expect(csv).toContain("Casa,House");
  });
});

describe("defaultExportFileName", () => {
  it("uses the deck name with a .csv extension", () => {
    expect(defaultExportFileName(profile({ deckName: "Spanish vocab" }))).toBe("Spanish vocab.csv");
  });

  it("falls back to the profile name when deck name is blank", () => {
    expect(defaultExportFileName(profile({ deckName: "", name: "Fallback name" }))).toBe("Fallback name.csv");
  });
});
