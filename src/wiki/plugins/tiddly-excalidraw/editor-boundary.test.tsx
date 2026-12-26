import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { EditorBoundary } from "./editor-boundary";

const Broken = (): never => {
  throw new Error("boom");
};

describe("EditorBoundary", () => {
  it("reports an error thrown inside the editor", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const onError = vi.fn();
    const root = createRoot(document.createElement("div"));
    await act(async () =>
      root.render(
        <EditorBoundary onError={onError}>
          <Broken />
        </EditorBoundary>,
      ),
    );
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "boom" })));
    act(() => root.unmount());
    consoleError.mockRestore();
  });
});
