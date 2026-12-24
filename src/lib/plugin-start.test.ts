import { beforeEach, describe, expect, it } from "vitest";
import { faultyPlugins, markRepaired, markStartedWell } from "./plugin-start";

const pack = (name: string, text = "one") => ({ title: `$:/plugins/user/${name}`, text });
const [maps, mapsExtra, clock] = ["maps", "maps-extra", "clock"].map((name) => pack(name));

describe("faultyPlugins", () => {
  beforeEach(() => localStorage.clear());

  it("names the plugin whose code is innermost in the error", () => {
    markStartedWell("w", [maps]);
    const stack = `at eval ($:/plugins/user/maps-extra/a.js:3:1)\nat eval ($:/plugins/user/clock/b.js:9:2)`;
    expect(faultyPlugins("w", [maps, mapsExtra, clock], stack)).toEqual([mapsExtra]);
  });

  it("names the plugins that are new or changed since the last good start", () => {
    markStartedWell("w", [maps, clock]);
    const changed = pack("clock", "two");
    expect(faultyPlugins("w", [maps, mapsExtra, changed])).toEqual([mapsExtra, changed]);
    expect(faultyPlugins("w", [maps, clock])).toEqual([]);
    expect(faultyPlugins("other", [maps, clock])).toEqual([]);
  });

  it("names the only plugin, also when no good start is known", () => {
    expect(faultyPlugins("w", [maps])).toEqual([maps]);
  });

  it("names none when the start fails again after a repair, until a start goes well", () => {
    markStartedWell("w", []);
    markRepaired("w");
    expect(faultyPlugins("w", [maps], "$:/plugins/user/maps/a.js")).toEqual([]);
    markStartedWell("w", []);
    expect(faultyPlugins("w", [maps])).toEqual([maps]);
  });
});
