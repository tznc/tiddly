import { describe, expect, it } from "vitest";

import { contrast, mixToContrast, type Rgb } from "./graph-theme";

const white: Rgb = [255, 255, 255];
const black: Rgb = [0, 0, 0];

describe("mixToContrast", () => {
  it("takes no more of the ink than it needs to reach the contrast", () => {
    const line = mixToContrast(white, black, white, 3);
    expect(contrast(line, white)).toBeGreaterThanOrEqual(3);
    expect(contrast(line, white)).toBeLessThan(3.4);
  });

  it("leaves a colour alone that already stands out", () => {
    expect(mixToContrast([20, 60, 160], black, white, 3)).toEqual([20, 60, 160]);
  });

  it("darkens a pale tag colour on a light page and keeps its hue", () => {
    const [red, green, blue] = mixToContrast([240, 170, 60], [30, 27, 50], [250, 247, 240], 3);
    expect(contrast([red, green, blue], [250, 247, 240])).toBeGreaterThanOrEqual(3);
    expect(red).toBeGreaterThan(green);
    expect(green).toBeGreaterThan(blue);
  });
});
