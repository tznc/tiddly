import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { PdfViewer } from "./viewer";

vi.mock("./highlights", () => ({
  HighlightLayer: () => null,
  selectionOnPage: () => ({ page: 1, rects: [], quote: "Ship it" }),
}));

const page = { getViewport: () => ({ width: 100, height: 100 }), getAnnotations: () => new Promise(() => {}) };
const doc = { numPages: 1, getPage: async () => page, loadingTask: { destroy: async () => {} } };

it("offers a reader who cannot write no way to annotate", async () => {
  vi.spyOn(window, "getSelection").mockReturnValue({
    getRangeAt: () => ({ getBoundingClientRect: () => ({ left: 0, bottom: 0 }) }),
  } as never);
  const props = { title: "Paper.pdf", loadDocument: async () => ({ pdfjs: {}, doc }) as never, annotations: [] };
  const none = () => {};
  const rest = { onOpenAnnotation: none, onTargetShown: none, onExport: async () => {}, onSync: none };
  const view = render(<PdfViewer {...props} {...rest} writeBack="off" writtenStamp="" onCreate={none} />);
  fireEvent.mouseUp(await screen.findByLabelText("Page 1"));
  expect(screen.getByRole("toolbar", { name: "Annotate selection" })).toBeTruthy();

  view.rerender(<PdfViewer {...props} {...rest} writeBack="off" writtenStamp="" />);
  fireEvent.mouseUp(screen.getByLabelText("Page 1"));
  expect(screen.queryByRole("toolbar")).toBeNull();
  expect(screen.queryByRole("button", { name: "Region" })).toBeNull();
});
