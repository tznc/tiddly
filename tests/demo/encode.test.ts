import { describe, expect, it } from "vitest";
import { clipArgs } from "../../e2e/demo/encode.ts";

describe("demo clip encode", () => {
  const args = clipArgs("in.mkv", "out.mp4", 30);

  it("makes a 30 fps clip from 0 with filters ffmpeg 4.4 has, without 5.1's -fps_mode", () => {
    expect(args).not.toContain("-fps_mode");
    expect(args[args.indexOf("-vf") + 1]).toBe("setpts=PTS-STARTPTS,fps=30");
  });

  it("reads the recording and writes the clip", () => {
    expect(args[args.indexOf("-i") + 1]).toBe("in.mkv");
    expect(args.at(-1)).toBe("out.mp4");
  });
});
