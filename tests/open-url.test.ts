import { describe, expect, it, vi } from "vitest";

const openUrl = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));

const { bridge } = await import("../src/wiki/bridge");

describe("opening a link from a note", () => {
  it("hands web and mail addresses to the system, and nothing else", () => {
    for (const url of ["http://a.example", "https://b.example", "mailto:a@example.com"]) bridge.open_url(url);
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,x", "Plain note"]) {
      bridge.open_url(url);
    }
    expect(openUrl.mock.calls.flat()).toEqual(["http://a.example", "https://b.example", "mailto:a@example.com"]);
  });
});
