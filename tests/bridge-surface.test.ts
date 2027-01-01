// @vitest-environment jsdom
import { expect, it } from "vitest";
import * as api from "../src/lib/api";
import { bridge } from "../src/wiki/bridge";

it("offers no terminal commands to the wiki or the shell", () => {
  expect(Object.keys({ ...bridge, ...api }).filter((name) => /^terminal/i.test(name))).toEqual([]);
});
