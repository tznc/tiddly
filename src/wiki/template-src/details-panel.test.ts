import { expect, it } from "vitest";
import { isDetailsPanelShortcut } from "./details-panel";

const press = (init: KeyboardEventInit) => isDetailsPanelShortcut(new KeyboardEvent("keydown", init));

it("takes the backslash key with Cmd or Ctrl, also where a layout prints another character on it", () => {
  expect(press({ key: "\\", metaKey: true })).toBe(true);
  expect(press({ key: "\\", ctrlKey: true })).toBe(true);
  expect(press({ key: "#", code: "Backslash", ctrlKey: true })).toBe(true);
});

it("leaves typing alone: a bare backslash, and AltGr, which arrives as Ctrl+Alt", () => {
  expect(press({ key: "\\" })).toBe(false);
  expect(press({ key: "\\", ctrlKey: true, altKey: true })).toBe(false);
  expect(press({ key: "|", code: "Backslash", ctrlKey: true, shiftKey: true })).toBe(false);
});
