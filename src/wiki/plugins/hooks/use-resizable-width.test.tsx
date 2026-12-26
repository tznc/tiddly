import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { useResizableWidth } from "./use-resizable-width";

const Box = ({ edge }: { edge: "left" | "right" }) => {
  const { width, handle } = useResizableWidth({
    label: "Resize box",
    storageKey: "box",
    initial: 200,
    min: 100,
    max: 300,
    edge,
  });
  return <div style={{ width }}>{handle}</div>;
};
const width = () => Number(screen.getByRole("separator").getAttribute("aria-valuenow"));
const pointer = (type: "pointerDown" | "pointerMove" | "pointerUp", clientX: number) => {
  const handle = screen.getByRole("separator", { name: "Resize box" });
  const event = createEvent[type](handle);
  Object.assign(event, { clientX, button: 0, pointerId: 1 });
  fireEvent(handle, event);
};

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it("follows a handle on its right edge, and keeps the width for the next time", async () => {
  const { unmount } = render(<Box edge="right" />);
  pointer("pointerDown", 200);
  pointer("pointerMove", 250);
  pointer("pointerUp", 250);
  expect(width()).toBe(250);
  await userEvent.tab();
  await userEvent.keyboard("{ArrowRight}");
  expect(width()).toBe(266);
  unmount();
  render(<Box edge="right" />);
  expect(width()).toBe(266);
});

it("grows to the left from a handle on its left edge", () => {
  render(<Box edge="left" />);
  pointer("pointerDown", 200);
  pointer("pointerMove", 150);
  expect(width()).toBe(250);
});
