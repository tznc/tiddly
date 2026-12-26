// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dragTile } from "./drag-tile";

// jsdom lays nothing out, so this is the layout: four 100px tiles in two columns, in CSS `order`.
let frames: FrameRequestCallback[] = [];
let scrolled = 0;
const nextFrame = () => {
  for (const frame of frames.splice(0)) frame(0);
};

const setUp = () => {
  const grid = document.body.appendChild(document.createElement("div"));
  const tiles: HTMLElement[] = [0, 1, 2, 3].map(() => grid.appendChild(document.createElement("div")));
  const place = (tile: HTMLElement) => {
    const at = Number(tile.style.order || tiles.indexOf(tile));
    return { left: (at % 2) * 100, top: Math.floor(at / 2) * 100 };
  };
  const shift = (tile: HTMLElement) => (tile.style.transform.match(/-?[\d.]+(?=px)/g) ?? [0, 0]).map(Number);
  Object.defineProperties(grid, {
    offsetLeft: { value: 0 },
    offsetTop: { value: 0 },
    offsetWidth: { value: 200 },
    offsetHeight: { value: 200 },
  });
  grid.getBoundingClientRect = () => new DOMRect(0, 300 - scrolled, 200, 200);
  for (const tile of tiles) {
    Object.defineProperties(tile, {
      offsetLeft: { get: () => place(tile).left },
      offsetTop: { get: () => place(tile).top },
      offsetWidth: { value: 100 },
      offsetHeight: { value: 100 },
    });
    tile.getBoundingClientRect = () => {
      const [x, y] = shift(tile);
      return new DOMRect(place(tile).left + x, 300 - scrolled + place(tile).top + y, 100, 100);
    };
  }
  const handle = tiles[0].appendChild(document.createElement("button"));
  handle.setPointerCapture = () => {};
  const point = (type: string, clientX: number, clientY: number) =>
    handle.dispatchEvent(new MouseEvent(type, { clientX, clientY }));
  const drop = vi.fn();
  let under: Element[] = [];
  document.elementsFromPoint = () => under;
  document.documentElement.scrollBy = () => {};
  // The pointer goes down 10px into the first tile.
  dragTile(tiles[0], handle, new MouseEvent("pointerdown", { clientX: 10, clientY: 310 }) as PointerEvent, drop);
  return { tiles, point, drop, over: (...elements: Element[]) => (under = elements) };
};

describe("dragging a tile", () => {
  beforeEach(() => {
    scrolled = 0;
    frames = [];
    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
    vi.stubGlobal("cancelAnimationFrame", () => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it("keeps the tile under the pointer through a scroll and a swap, inside the grid", () => {
    const { tiles, point, over } = setUp();
    point("pointermove", 40, 330);
    nextFrame();
    expect(tiles[0].style.transform).toBe("translate(30px, 20px)");
    scrolled = 25;
    nextFrame();
    expect(tiles[0].style.transform).toBe("translate(30px, 45px)");
    // The dragged tile covers the pointer; the one below it counts.
    over(tiles[0], tiles[1]);
    nextFrame();
    // Its slot is now 100px to the right, so the offset is that much smaller. The grid ends on the left.
    expect(tiles[0].style.order).toBe("1");
    expect(tiles[0].style.transform).toBe("translate(-70px, 45px)");
    point("pointermove", 900, 900);
    nextFrame();
    expect(tiles[0].style.transform).toBe("translate(0px, 100px)");
  });

  it("slides the tile that makes room, and takes no notice of it until it has arrived", () => {
    const { tiles, over } = setUp();
    over(tiles[1]);
    nextFrame();
    expect(tiles[1].style.order).toBe("0");
    expect(tiles[1].style.transition).toBe("transform var(--dur-2) var(--ease-out)");
    tiles[2].getAnimations = () => [{} as Animation];
    over(tiles[2]);
    nextFrame();
    expect(tiles[0].style.order).toBe("1");
  });

  it("drops on the tile under the pointer, also while that tile still slides", () => {
    const { tiles, point, drop, over } = setUp();
    over(tiles[1]);
    nextFrame();
    let animations = [{ finish: () => (animations = []) }] as unknown as Animation[];
    tiles[2].getAnimations = () => animations;
    over(tiles[2]);
    nextFrame();
    point("pointerup", 10, 410);
    expect(drop).toHaveBeenCalledWith(2);
  });

  it.each([
    ["pointerup", true],
    ["pointercancel", false],
  ])("leaves no offset behind after %s", (type, dropped) => {
    const { tiles, point, drop, over } = setUp();
    point("pointermove", 40, 330);
    over(tiles[1]);
    nextFrame();
    point(type, 40, 330);
    expect(tiles[0].style.transform).toBe("");
    expect(tiles[0].style.order).toBe(dropped ? "1" : "0");
    expect(drop).toHaveBeenCalledWith(...(dropped ? [1] : []));
  });
});
