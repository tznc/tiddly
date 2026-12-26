import { cleanup, render, screen } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkflowsPage, type WorkflowWiki } from "../src/wiki/plugins/tiddly-workflows/workflows";

class Tiddler {
  constructor(public fields: Record<string, string>) {}
}

describe("the workflow editor", () => {
  afterEach(cleanup);

  const openNewWorkflow = async () => {
    const addTiddler = vi.fn();
    const wiki: WorkflowWiki = {
      filterTiddlers: () => [],
      getTiddler: () => undefined,
      deleteTiddler: () => {},
      addTiddler,
    };
    const user = userEvent.setup();
    render(<WorkflowsPage wiki={wiki} Tiddler={Tiddler as never} />);
    await user.click(screen.getByRole("button", { name: "+ New workflow" }));
    return { user, saved: () => (addTiddler.mock.calls[0]?.[0] as Tiddler | undefined)?.fields };
  };

  const titleInput = () => screen.getByPlaceholderText("Daily Standup Reminder");
  const save = (user: UserEvent) => user.click(screen.getByRole("button", { name: "Save" }));
  const chooseOnlySelect = (user: UserEvent, value: string) => user.selectOptions(screen.getByRole("combobox"), value);

  it("takes a title, Enabled and each trigger setting", async () => {
    const { user, saved } = await openNewWorkflow();
    await user.type(titleInput(), "ab");
    await user.click(screen.getByRole("checkbox", { name: "Enabled" }));
    await chooseOnlySelect(user, "daily");
    const time = document.querySelector<HTMLInputElement>('input[type="time"]')!;
    await user.clear(time);
    await user.type(time, "10:45");
    await chooseOnlySelect(user, "onSave");
    await user.type(screen.getByPlaceholderText("Exact tiddler title, or tag:SomeTag"), "tag:x");
    await save(user);

    expect(saved()).toMatchObject({
      title: "ab",
      "workflow-enabled": "yes",
      "workflow-trigger": "onSave",
      "workflow-daily-time": "10:45",
      "workflow-onsave-filter": "tag:x",
    });
  });

  it("lets the interval be cleared and typed again", async () => {
    const { user, saved } = await openNewWorkflow();
    await user.type(titleInput(), "ab");
    await chooseOnlySelect(user, "interval");
    const interval = screen.getByRole("spinbutton");
    await user.clear(interval);
    await save(user);
    expect(saved()).toBeUndefined();
    expect(screen.getByText("Enter a whole number of minutes, 1 or more.")).toBeTruthy();

    await user.type(interval, "30");
    await save(user);
    expect(saved()).toMatchObject({ "workflow-interval-minutes": "30" });
  });

  it("keeps the title and text of a step when its type changes", async () => {
    const { user, saved } = await openNewWorkflow();
    await user.type(titleInput(), "ab");
    await user.click(screen.getByRole("button", { name: "+ Add action" }));
    await user.type(screen.getByPlaceholderText("Tiddler title"), "Log");
    await user.type(screen.getByPlaceholderText("Text"), "hello");
    await user.selectOptions(screen.getByDisplayValue("Create tiddler"), "appendText");
    await save(user);

    expect(JSON.parse(saved()!.text)).toEqual({ actions: [{ type: "appendText", title: "Log", text: "hello" }] });
  });
});
