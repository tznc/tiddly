import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ReviewCard } from "../src/wiki/plugins/tiddly-srs/review-card";
import { newCardState } from "../src/wiki/plugins/tiddly-srs/srs-core";

/* tiddly.app's docs show this card outside a wiki, so it must work without $tw. */
describe("review card", () => {
  it("reveals and grades a card from its props alone, by mouse and keyboard", async () => {
    const user = userEvent.setup();
    const onGrade = vi.fn();
    const now = new Date("2027-01-01T09:00:00Z");
    render(
      <ReviewCard
        question="Capital of <b>France</b>"
        answer="Paris"
        from="From Capitals"
        state={newCardState(now)}
        now={now}
        onGrade={onGrade}
      />,
    );
    expect(screen.getByText("France").tagName).toBe("B");
    expect(screen.queryByText("Paris")).toBeNull();
    await user.keyboard("3");
    expect(onGrade).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /Show answer/ }));
    expect(screen.getByText("Paris")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^Easy 8d/ }));
    expect(onGrade).toHaveBeenLastCalledWith("easy");
    expect(screen.queryByText("Paris")).toBeNull();

    await user.keyboard(" 3");
    expect(onGrade).toHaveBeenLastCalledWith("good");
    expect(screen.queryByRole("button", { name: /From Capitals/ })).toBeNull();
  });
});
