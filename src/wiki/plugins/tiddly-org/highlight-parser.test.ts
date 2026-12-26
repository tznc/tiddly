import { org } from "@orgajs/cm-lang";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { orgLanguage } from "./highlight-parser";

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
    const text = "* TODO [#A] Buy *bread* :home:\n** Ärger [[https://a.example][link]]\nplain";
    const shape = (support: ReturnType<typeof org>) => support.language.parser.parse(text).toString();
    expect(shape(orgLanguage())).toBe(shape(org()).replace("todo,", ""));
  });
});
