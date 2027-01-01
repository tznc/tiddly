import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { MultiSelect } from "./multi-select";

const options = ["books", "work"].map((value) => ({ value, label: value, group: "Topics" }));

const setup = (props: Partial<Parameters<typeof MultiSelect>[0]> = {}) => {
  const onValueChange = vi.fn();
  const onKeyDown = vi.fn();
  const view = (more: typeof props) => (
    <div onKeyDown={(event) => onKeyDown(event.key)}>
      <MultiSelect label="Tags" options={options} onValueChange={onValueChange} {...more} />
      <button type="button">after</button>
    </div>
  );
  const { rerender } = render(view(props));
  const input = screen.getByRole("combobox", { name: "Tags" }) as HTMLInputElement;
  const update = (more: typeof props) => rerender(view(more));
  return { onValueChange, onKeyDown, update, input, user: userEvent.setup() };
};

describe("MultiSelect", () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = () => {};
  });
  afterEach(cleanup);

  it("shows a removable chip for every controlled value, known or not, and can be disabled", async () => {
    const values = ["books", "work", "reading list", "new one", "[x] y", "日本/語"];
    const { user, onValueChange, update, input } = setup({ defaultValue: values });
    for (const value of values) {
      expect(screen.getByRole("button", { name: `Remove ${value}` }).parentElement?.closest("button")).toBeNull();
    }
    await user.click(screen.getByRole("button", { name: "Remove new one" }));
    expect(onValueChange).toHaveBeenLastCalledWith(["books", "work", "reading list", "[x] y", "日本/語"]);
    update({ value: ["books"], disabled: true });
    expect(screen.getByRole("button", { name: "Remove books" })).toHaveProperty("disabled", true);
    expect(input.disabled).toBe(true);
    update({ value: ["alpha", "beta"] });
    await user.click(input);
    await user.tab({ shift: true });
    await user.keyboard("{Enter}");
    expect(onValueChange).toHaveBeenLastCalledWith(["alpha"]);
    await user.keyboard("{Escape}");
    screen.getByRole("button", { name: "Remove beta" }).focus();
    await user.keyboard("{Enter}");
    expect(onValueChange).toHaveBeenLastCalledWith(["alpha"]);
  });

  it("adds the highlighted match on Enter, toggles it off and creates only when allowed", async () => {
    const { user, input, onValueChange, update } = setup();
    await user.type(input, "boo{Enter}");
    expect(onValueChange).toHaveBeenLastCalledWith(["books"]);
    expect(input.value).toBe("");
    expect(screen.getByText("Topics")).toBeTruthy();
    await user.click(screen.getByRole("option", { name: "books" }));
    expect(onValueChange).toHaveBeenLastCalledWith([]);
    await user.type(input, "poetry");
    expect(screen.queryByRole("option")).toBeNull();
    update({ creatable: true, createLabel: "Create tag" });
    await user.click(screen.getByRole("option", { name: "Create tag “poetry”" }));
    expect(onValueChange).toHaveBeenLastCalledWith(["poetry"]);
  });

  it("says why it cannot create a name, in place of Create", async () => {
    const problem = (name: string) => (name.startsWith("$") ? "Not a tag." : undefined);
    const { user, input, onValueChange } = setup({ creatable: true, createProblem: problem });
    await user.type(input, "$x{Enter}");
    expect(screen.queryByRole("option")).toBeNull();
    expect(screen.getByText("Not a tag.")).toBeTruthy();
    expect(onValueChange).not.toHaveBeenCalled();
    await user.clear(input);
    await user.type(input, "x{Enter}");
    expect(onValueChange).toHaveBeenLastCalledWith(["x"]);
  });

  it("highlights and adds nothing until the user types or moves, and ArrowDown starts at the first row", async () => {
    const { user, input, onValueChange } = setup();
    const highlighted = () => screen.queryAllByRole("option", { selected: true }).map((row) => row.textContent);
    await user.click(input);
    await user.keyboard("{Enter}");
    expect(highlighted()).toEqual([]);
    expect(onValueChange).not.toHaveBeenCalled();
    await user.keyboard("{ArrowDown}");
    expect(highlighted()).toEqual(["books"]);
    await user.keyboard("{Enter}{Enter}{Escape}{ArrowDown}{Enter}");
    expect(highlighted()).toEqual([]);
    expect(onValueChange.mock.calls).toEqual([[["books"]]]);
    await user.keyboard("{Home}");
    expect(highlighted()).toEqual(["books"]);
    await user.type(input, "wo");
    expect(highlighted()).toEqual(["work"]);
    await user.clear(input);
    await user.hover(screen.getByRole("option", { name: "work" }));
    await user.keyboard("{Enter}");
    expect(onValueChange).toHaveBeenLastCalledWith(["books", "work"]);
  });

  it("lists unchosen matches, then Create, then chosen matches", async () => {
    const tags = ["proj-old", "project", "books"].map((value) => ({ value, label: value }));
    const { user, input, onValueChange } = setup({ options: tags, creatable: true, defaultValue: ["proj-old"] });
    const rows = () => screen.getAllByRole("option").map((row) => row.textContent);
    await user.type(input, "proj");
    expect(rows()).toEqual(["project", "Create “proj”", "proj-old"]);
    await user.keyboard("{Enter}");
    expect(onValueChange).toHaveBeenLastCalledWith(["proj-old", "project"]);
    await user.type(input, "proj");
    expect(rows()).toEqual(["Create “proj”", "proj-old", "project"]);
    await user.keyboard("{Enter}");
    expect(onValueChange).toHaveBeenLastCalledWith(["proj-old", "project", "proj"]);
  });

  it("lists tags that start with the typed text, then tags with a word that does, and the rest below Create", async () => {
    const tags = ["apartment", "fine-art", "modern art", "Arthur", "a/art"].map((value) => ({ value, label: value }));
    const { user, input, onValueChange } = setup({ options: tags, creatable: true });
    const rows = () => screen.getAllByRole("option").map((row) => row.textContent);
    await user.type(input, "art");
    expect(rows()).toEqual(["Arthur", "fine-art", "modern art", "a/art", "Create “art”", "apartment"]);
    await user.clear(input);
    await user.type(input, "part{Enter}");
    expect(onValueChange).toHaveBeenLastCalledWith(["part"]);
  });

  it("adds and removes nothing on Enter when the typed text is a chosen tag", async () => {
    const tags = ["work", "workshop"].map((value) => ({ value, label: value }));
    const { user, input, onValueChange } = setup({ options: tags, creatable: true, defaultValue: ["work"] });
    const highlighted = () => screen.queryAllByRole("option", { selected: true }).map((row) => row.textContent);
    await user.type(input, "Work{Enter}");
    expect(highlighted()).toEqual([]);
    expect(onValueChange).not.toHaveBeenCalled();
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onValueChange).toHaveBeenLastCalledWith(["work", "workshop"]);
  });

  it("creates a typed word that is only part of a chosen tag, and minds the typed case", async () => {
    const cased = ["books", "work", "Work"].map((value) => ({ value, label: value }));
    const { user, input, onValueChange } = setup({ options: cased, creatable: true, defaultValue: ["work"] });
    await user.type(input, "Work{Enter}");
    expect(onValueChange).toHaveBeenLastCalledWith(["work", "Work"]);
    await user.type(input, "wor{Enter}");
    expect(onValueChange).toHaveBeenLastCalledWith(["work", "Work", "wor"]);
    await user.keyboard("{ArrowDown}zz{Backspace}{Backspace}{Enter}");
    expect(onValueChange).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole("button", { name: "Remove Work" }).querySelector("svg")!);
    expect(onValueChange).toHaveBeenLastCalledWith(["work", "wor"]);
    expect(screen.getByRole("listbox")).toBeTruthy();
  });

  it("handles Backspace, Escape and Tab", async () => {
    const { user, input, onValueChange, onKeyDown } = setup({ defaultValue: ["books", "work"] });
    await user.type(input, "a{Backspace}");
    expect(onValueChange).not.toHaveBeenCalled();
    await user.keyboard("{Backspace}");
    expect(onValueChange).toHaveBeenLastCalledWith(["books"]);
    onKeyDown.mockClear();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onKeyDown).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(onKeyDown).toHaveBeenCalledWith("Escape");
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("listbox")).toBeTruthy();
    await user.tab();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "after" }));
  });
});
