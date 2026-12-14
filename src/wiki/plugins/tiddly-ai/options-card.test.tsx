import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { OptionsCard } from "./options-card";
import { parseOptionsBlock } from "./options";

const questions = parseOptionsBlock(
  "x\n```options\n" +
    JSON.stringify([
      { question: "Layout?", options: [{ label: "Kanban", description: "Columns by status" }, { label: "List" }] },
      { question: "Columns?", multiple: true, allowOther: false, options: ["Todo", "Running", "Done"] },
      { question: "Owner?", options: ["Me", "Agent"] },
    ]) +
    "\n```",
).questions;

const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

afterEach(() => cleanup());

describe("OptionsCard", () => {
  it("shows one question at a time with Back, Skip and Next, and submits on the last", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<OptionsCard disabled={false} onSubmit={onSubmit} questions={questions} />);

    expect(screen.getByText("1 of 3")).toBeTruthy();
    expect(screen.getByText("Columns by status")).toBeTruthy();
    expect(screen.queryByText("Columns?")).toBeNull();
    expect(button("Back").disabled).toBe(true);
    expect(button("Next").disabled).toBe(true);

    await user.click(screen.getByRole("radio", { name: "Other" }));
    await user.type(screen.getByPlaceholderText("Type your own answer"), "Timeline");
    await user.click(button("Next"));

    expect(screen.getByText("2 of 3")).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: "Todo" }));
    await user.click(screen.getByRole("checkbox", { name: "Done" }));
    await user.click(button("Back"));
    expect(screen.getByText("1 of 3")).toBeTruthy();
    expect((screen.getByPlaceholderText("Type your own answer") as HTMLInputElement).value).toBe("Timeline");
    await user.click(button("Next"));
    expect((screen.getByRole("checkbox", { name: "Done" }) as HTMLInputElement).checked).toBe(true);
    await user.click(button("Next"));

    expect(screen.getByText("3 of 3")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    expect(button("Submit").disabled).toBe(true);
    await user.click(button("Skip"));

    expect(onSubmit).toHaveBeenCalledWith("Layout?: Timeline\nColumns?: Todo, Done\nOwner?: (no answer)");
  });

  it("skips a question without answering it, and locks when disabled", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const { rerender } = render(<OptionsCard disabled={false} onSubmit={onSubmit} questions={questions} />);
    await user.click(screen.getByRole("radio", { name: /List/ }));
    await user.click(button("Skip"));
    expect(screen.getByText("2 of 3")).toBeTruthy();
    await user.click(button("Skip"));
    await user.click(screen.getByRole("radio", { name: "Agent" }));
    await user.click(button("Submit"));
    expect(onSubmit).toHaveBeenCalledWith("Layout?: (no answer)\nColumns?: (no answer)\nOwner?: Agent");

    rerender(<OptionsCard disabled onSubmit={vi.fn()} questions={questions} />);
    expect(button("Back").disabled).toBe(true);
    expect(button("Skip").disabled).toBe(true);
    expect(button("Submit").disabled).toBe(true);
  });
});
