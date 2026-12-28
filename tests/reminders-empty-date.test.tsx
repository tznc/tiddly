import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultEditorState, ScheduleEditorDialog } from "../src/wiki/plugins/tiddly-reminders/reminders-ui";

describe("reminder editor with an empty date", () => {
  afterEach(cleanup);

  it.each([
    ["Once", /Date & time/],
    ["Recurring", /Starting/],
  ])("blocks Save until the %s date is filled", (tab, label) => {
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
    const input = screen.getByLabelText<HTMLInputElement>(label);
    const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
    fireEvent.change(input, { target: { value: "" } });

    expect(save.disabled).toBe(true);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(screen.queryByText("Pick a date and time")).not.toBeNull();

    fireEvent.change(input, { target: { value: "2030-01-02T03:04" } });
    expect(save.disabled).toBe(false);
    expect(screen.queryByText("Pick a date and time")).toBeNull();
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledOnce();
  });
});
