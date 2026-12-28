import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NOTE_TYPE_TAG } from "../lib/note-types";
import { AllListPage } from "./all-view";

const stubWiki = (tags: string) => {
  const notes: Record<string, Record<string, unknown>> = {
    Sketch: { tags },
    "$:/type/drawing": { caption: "Drawing", "new-tags": "$:/tags/Canvas" },
  };
  vi.stubGlobal("$tw", {
    wiki: {
      getTiddler: (title: string) => (notes[title] ? { fields: notes[title] } : undefined),
      filterTiddlers: (filter: string) => {
        if (filter.includes(NOTE_TYPE_TAG)) return ["$:/type/drawing"];
        return filter.startsWith("[all[tiddlers]!is") ? ["Sketch"] : [];
      },
    },
  });
};

const marks = () => screen.getByRole("button", { name: "Sketch" }).nextElementSibling!;

describe("All page row tags", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("counts the hidden tags for each screen width, without the system tags of a typed note", () => {
    stubWiki("$:/tags/Canvas one two three four");
    render(<AllListPage navigate={() => {}} />);
    const [one, two, phone, wide] = [...marks().children] as HTMLElement[];
    expect([...marks().children].map((mark) => mark.textContent)).toEqual(["one", "two", "+3", "+2", "Drawing"]);
    expect([one.title, two.title, phone.title, wide.title]).toEqual(["one", "two", "two, three, four", "three, four"]);
    expect(two.classList).toContain("max-md:hidden");
    expect(phone.classList).toContain("md:hidden");
    expect(wide.classList).toContain("max-md:hidden");
  });

  it("counts the second tag only where it is hidden", () => {
    stubWiki("$:/tags/Canvas one two");
    render(<AllListPage navigate={() => {}} />);
    expect([...marks().children].map((mark) => mark.textContent)).toEqual(["one", "two", "+1", "Drawing"]);
    expect(marks().children[2].classList).toContain("md:hidden");
  });
});
