import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TranscludeBlock } from "./transcludeBlock";
import { cardSummary, showsAsCard, TransclusionCard } from "./transclusionCard";

afterEach(cleanup);

describe("cardSummary", () => {
  it("shows the note's words on one line, without the marks", () => {
    expect(
      cardSummary({ text: "# Intro\n\n  Why we   ''surveyed'' [[List note]].\n", type: "text/x-markdown" }),
    ).toEqual({
      snippet: "Intro Why we surveyed List note.",
      format: "Markdown",
      missing: false,
    });
    expect(cardSummary({ text: "x".repeat(200), type: "text/x-latex" }).snippet).toHaveLength(141);
  });

  it("names only other kinds of note, never a MIME type", () => {
    expect(cardSummary({ text: "a" }).format).toBe("");
    expect(cardSummary({ text: "a", type: "text/vnd.tiddlywiki" }).format).toBe("");
    expect(cardSummary({ text: "a", type: "application/json" }).format).toBe("");
    expect(cardSummary({ text: "a", type: "text/x-typst" }).format).toBe("Typst");
    // The words of a file are data: the kind says it once.
    expect(cardSummary({ text: "JVBERi0=", type: "application/pdf" })).toMatchObject({ format: "PDF", snippet: "" });
    expect(cardSummary({ text: "iVBORw0=", type: "image/png" })).toMatchObject({ format: "Image", snippet: "" });
    expect(cardSummary(undefined)).toEqual({ snippet: "", format: "", missing: true });
  });
});

describe("TransclusionCard", () => {
  const props = {
    title: "Introduction",
    summary: {
      snippet: "Why we surveyed.",
      format: "Markdown",
      missing: false,
    },
    preview: <p>Full content</p>,
    onOpen: vi.fn(),
  };

  it("is folded by default: title, format and snippet, no full content", () => {
    render(<TransclusionCard {...props} onEdit={vi.fn()} />);
    expect(screen.getByText("Introduction")).toBeTruthy();
    expect(screen.getByText("Markdown")).toBeTruthy();
    expect(screen.getByText("Why we surveyed.")).toBeTruthy();
    expect(screen.queryByText("Full content")).toBeNull();
  });

  it("expands to the full content and folds again", async () => {
    render(<TransclusionCard {...props} onEdit={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Expand Introduction" }));
    expect(screen.getByText("Full content")).toBeTruthy();
    expect(screen.queryByText("Why we surveyed.")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Fold Introduction" }));
    expect(screen.queryByText("Full content")).toBeNull();
  });

  it("has a drag handle and an edit action", async () => {
    const onEdit = vi.fn();
    render(<TransclusionCard {...props} onEdit={onEdit} />);
    expect(screen.getByLabelText("Drag to move Introduction").hasAttribute("data-drag-handle")).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Change embedded note" }));
    expect(onEdit).toHaveBeenCalled();
  });

  it("says when the note is not found", () => {
    render(<TransclusionCard {...props} summary={{ snippet: "", format: "", missing: true }} onEdit={vi.fn()} />);
    expect(screen.getByText("Note not found")).toBeTruthy();
  });
});

describe("showsAsCard", () => {
  it("folds plain transclusions but keeps templated ones (quotes, images) inline", () => {
    expect(showsAsCard({ title: "Introduction", template: null })).toBe(true);
    expect(showsAsCard({ title: "Introduction", template: "" })).toBe(true);
    expect(
      showsAsCard({
        title: "Paper.pdf/annotation/1",
        template: "$:/plugins/tiddly-pdf/ui/QuoteTemplate",
      }),
    ).toBe(false);
  });

  it("keeps drawings inline, so {{Drawing}} shows the drawing instead of its scene JSON", () => {
    expect(showsAsCard({ title: "Architecture", template: null, type: "application/vnd.excalidraw+json" })).toBe(false);
    expect(showsAsCard({ title: "Notes", template: null, type: "text/x-markdown" })).toBe(true);
  });
});

describe("TranscludeBlock", () => {
  it("is a draggable block so cards can be moved inside the editor", () => {
    expect(TranscludeBlock.config.draggable).toBe(true);
  });
});
