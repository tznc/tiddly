import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DocRequest } from "../../../lib/api";
import { Preview } from "./preview";

const request = (text: string): DocRequest => ({
  title: "Paper",
  authors: [],
  sections: [{ title: null, format: "markdown", source: text }],
});

const frame = () => screen.getByTitle("Document preview");

afterEach(cleanup);

describe("Preview", () => {
  it("shows Weavon's HTML in a fully sandboxed frame", async () => {
    const renderHtml = vi.fn(async () => "<p>Rendered</p>");
    render(
      <Preview request={request("a")} renderHtml={renderHtml} delayMs={0} />,
    );
    await waitFor(() =>
      expect(frame().getAttribute("srcdoc")).toBe("<p>Rendered</p>"),
    );
    expect(frame().getAttribute("sandbox")).toBe("");
    expect(renderHtml).toHaveBeenCalledWith(request("a"));
  });

  it("re-renders once after a burst of edits", async () => {
    const renderHtml = vi.fn(
      async (r: DocRequest) => `<p>${r.sections[0].source}</p>`,
    );
    const { rerender } = render(
      <Preview request={request("a")} renderHtml={renderHtml} delayMs={30} />,
    );
    await waitFor(() => expect(renderHtml).toHaveBeenCalledTimes(1));
    rerender(
      <Preview request={request("ab")} renderHtml={renderHtml} delayMs={30} />,
    );
    rerender(
      <Preview request={request("abc")} renderHtml={renderHtml} delayMs={30} />,
    );
    await waitFor(() =>
      expect(frame().getAttribute("srcdoc")).toBe("<p>abc</p>"),
    );
    expect(renderHtml).toHaveBeenCalledTimes(2);
  });

  it("does not re-render when an equal request is rebuilt", async () => {
    const renderHtml = vi.fn(async () => "<p>x</p>");
    const { rerender } = render(
      <Preview request={request("a")} renderHtml={renderHtml} delayMs={0} />,
    );
    await waitFor(() => expect(renderHtml).toHaveBeenCalledTimes(1));
    rerender(
      <Preview request={request("a")} renderHtml={renderHtml} delayMs={0} />,
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(renderHtml).toHaveBeenCalledTimes(1);
  });

  it("shows render and assembly errors", async () => {
    const renderHtml = vi.fn(async () =>
      Promise.reject("latex: unbalanced braces"),
    );
    const { rerender } = render(
      <Preview request={request("a")} renderHtml={renderHtml} delayMs={0} />,
    );
    expect(await screen.findByText("latex: unbalanced braces")).toBeTruthy();
    rerender(
      <Preview
        request={null}
        error="Circular transclusion: A → B → A"
        renderHtml={renderHtml}
        delayMs={0}
      />,
    );
    expect(
      await screen.findByText("Circular transclusion: A → B → A"),
    ).toBeTruthy();
  });
});
