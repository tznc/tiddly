import { screen } from "@testing-library/dom";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Names } from "./completion-core";
import { offerCompletion } from "./completion-menu";

const names: Names = {
  calls: () => [{ name: "toc", params: ["tag"] }],
  widgets: () => ["list"],
  attributes: () => ["filter"],
  operators: () => ["tag"],
  titles: () => ["Books"],
};

describe("the completion menu", () => {
  const user = userEvent.setup();
  const heard = vi.fn();
  let stop = () => {};

  const field = (html: string) => {
    document.body.innerHTML = `<div>${html}</div>`;
    const root = document.body.firstElementChild as HTMLElement;
    stop = offerCompletion(root, () => names);
    root.addEventListener("keydown", (event) => heard(event.key));
    const element = root.firstElementChild as HTMLTextAreaElement;
    element.focus();
    return element;
  };
  const rows = () => screen.queryAllByRole("option").map((row) => row.textContent);

  beforeEach(() => heard.mockClear());
  afterEach(() => stop());

  it("takes the selected name with Enter, and keeps that key from the block", async () => {
    const area = field('<textarea data-complete="|"></textarea>');
    await user.keyboard("<det");
    expect(rows()).toEqual(["details"]);
    await user.keyboard("{Enter}");
    expect(area.value).toBe("<details>\n<summary></summary>\n\n</details>");
    expect(heard).not.toHaveBeenCalledWith("Enter");
    await user.keyboard("More{Enter}");
    expect(area.value).toContain("<summary>More\n</summary>");
  });

  it("moves with the arrows, and takes a name with Tab or a click", async () => {
    const area = field('<textarea data-complete="|"></textarea>');
    await user.keyboard("<su");
    expect(rows().slice(0, 3)).toEqual(["sub", "summary", "sup"]);
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("option", { selected: true }).textContent).toBe("summary");
    await user.keyboard("{ArrowUp}{ArrowUp}{ArrowDown}{Tab}");
    expect(area.value).toBe("<sub></sub>");
    await user.clear(area);
    await user.keyboard("<su");
    await user.click(screen.getByText("summary"));
    expect(area.value).toBe("<summary></summary>");
    expect(document.activeElement).toBe(area);
  });

  it("closes with Escape, which then stays in the field, and opens again with Ctrl+Space", async () => {
    field('<textarea data-complete="|"></textarea>');
    await user.keyboard("<det{Escape}");
    expect(rows()).toEqual([]);
    expect(heard).not.toHaveBeenCalledWith("Escape");
    await user.keyboard("{Control>} {/Control}");
    expect(rows()).toEqual(["details"]);
    await user.keyboard("{Escape}{Escape}");
    expect(heard).toHaveBeenCalledWith("Escape");
  });

  it("does not take Enter after a space, or after a whole name", async () => {
    const area = field('<textarea data-complete="|"></textarea>');
    await user.keyboard("<div ");
    expect(rows()).toEqual([]);
    await user.keyboard("{Enter}>a < b{Enter}");
    expect(area.value).toBe("<div \n>a < b\n");
  });

  it("reads the source around a field of one name", async () => {
    const input = field('<input data-complete="<<|>>">');
    await user.keyboard("to{Enter}");
    expect(input.value).toBe("toc");
    await user.keyboard("{Enter}");
    expect(heard).toHaveBeenCalledWith("Enter");
  });

  it("goes on from a filter operator to the notes", async () => {
    const input = field(`<input data-complete='<$list |>'>`);
    await user.keyboard("fil{Enter}[[ta{Enter}");
    expect(input.value).toBe('filter="[tag[]"');
    expect(rows()).toEqual(["Books"]);
    await user.keyboard("{Enter}");
    expect(input.value).toBe('filter="[tag[Books]"');
  });

  it("leaves other fields and read-only ones alone, and goes when the field does", async () => {
    field("<textarea></textarea>");
    await user.keyboard("<det");
    expect(rows()).toEqual([]);
    stop();
    field('<textarea readonly data-complete="|"><det</textarea>');
    await user.keyboard("{Control>} {/Control}");
    expect(rows()).toEqual([]);
    stop();
    const area = field('<textarea data-complete="|"></textarea>');
    await user.keyboard("<det");
    area.blur();
    expect(rows()).toEqual([]);
  });
});
