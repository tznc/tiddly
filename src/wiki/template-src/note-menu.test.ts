import { describe, expect, it } from "vitest";
import { placeMenu } from "./note-menu";

const bounds = { left: 100, top: 40, right: 500, bottom: 640 };
const trigger = (left: number, top: number) => ({ left, top, right: left + 24, bottom: top + 24 });

describe("placeMenu", () => {
  it("opens below the button, with the right edges in line", () => {
    expect(placeMenu(trigger(450, 100), { width: 220, height: 300 }, bounds)).toEqual({
      left: 254,
      top: 128,
      maxHeight: 508,
    });
  });

  it("moves right when it would run over the sidebar", () => {
    expect(placeMenu(trigger(200, 100), { width: 220, height: 300 }, bounds).left).toBe(104);
  });

  it("opens above when the room below is too small and the room above is larger", () => {
    expect(placeMenu(trigger(450, 500), { width: 220, height: 300 }, bounds)).toEqual({
      left: 254,
      top: 196,
      maxHeight: 452,
    });
  });

  it("scrolls inside the larger side when it fits on neither", () => {
    expect(placeMenu(trigger(450, 300), { width: 220, height: 900 }, bounds)).toEqual({
      left: 254,
      top: 328,
      maxHeight: 308,
    });
  });
});
