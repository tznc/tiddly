import { org } from "@orgajs/cm-lang";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { orgLanguage } from "./highlight-parser";

const text = "* TODO [#A] Buy *bread* :home:\n** Ärger [[https://a.example][link]]\nplain";
const shapeBeforeOrgLanguageRan = org().language.parser.parse(text).toString();

describe("Org editor highlighting", () => {
  beforeAll(() => vi.spyOn(console, "log").mockImplementation(() => {}));
  afterAll(() => vi.restoreAllMocks());

  it.each(["* TODO", "** TODO\nx", "* TODOS for today", "#+TODO: WAIT | DONE\n* WAIT", "* ЖДУ\n#+TODO: ЖДУ | DONE"])(
    "parses %j, which plain orga throws on",
    (text) => {
      const tree = orgLanguage().language.parser.parse(text);
      expect(tree.toString()).toContain("headline(stars");
      expect(tree.length).toBe(text.length);
    },
  );

  it("gives the same highlighting nodes as the plain Org parser where that one works", () => {
    expect(orgLanguage().language.parser.parse(text).toString()).toBe(shapeBeforeOrgLanguageRan.replace("todo,", ""));
  });

  it("changes the parser that all editors share only once", () => {
    const { createParse } = orgLanguage().language.parser;
    expect(orgLanguage().language.parser.createParse).toBe(createParse);
  });
});
