import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultEditorState, ScheduleEditorDialog } from "../src/wiki/plugins/tiddly-reminders/reminders-ui";

describe("reminder editor with an empty date", () => {
  afterEach(cleanup);

  it.each(["Once", "Recurring"])("blocks Save until the %s time is filled, and keeps the date", (tab) => {
    const onSave = vi.fn();
    render(
      <ScheduleEditorDialog
        open
        title="Edit reminder"
        initial={defaultEditorState("Stand up")}
        onCancel={() => {}}
        onSave={onSave}
      />,
    );
    fireEvent.click(screen.getByText(tab));
    const input = screen.getByLabelText<HTMLInputElement>("Time");
    const date = screen.getByRole("button", { name: /^(Date|Starting): / });
    const day = date.textContent;
    expect(day).not.toBe("Pick a date");
    const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
    fireEvent.change(input, { target: { value: "" } });

    expect(save.disabled).toBe(true);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(screen.queryByText("Pick a date and time")).not.toBeNull();
    expect(date.textContent).toBe(day);

    fireEvent.change(input, { target: { value: "03:04" } });
    expect(save.disabled).toBe(false);
    expect(screen.queryByText("Pick a date and time")).toBeNull();
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledOnce();
  });
});
