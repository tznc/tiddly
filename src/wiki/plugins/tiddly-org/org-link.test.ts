// @vitest-environment jsdom
import { fireEvent } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { showMessage } from "./babel-ui";
import { defineOrgLink } from "./org-link";

vi.mock("./babel-ui", () => ({ showMessage: vi.fn() }));

const notes = new Set(["Garden", "C# tips", "notes"]);
const dispatched = vi.fn();
const resolve = vi.fn<(link: string) => Promise<string | null>>();

class FakeWidget {
  domNodes: Node[] = [];
  parentDomNode: Node | null = null;
  document = document;
  wiki = { getTiddler: (title: string) => (notes.has(title) ? {} : undefined) };
  constructor(private attributes: Record<string, string>) {}
  computeAttributes() {}
  execute() {}
  makeChildWidgets() {}
  renderChildren() {}
  getAttribute(name: string) {
    return this.attributes[name];
  }
  getVariable() {
    return "Source";
  }
  dispatchEvent(event: unknown) {
    dispatched(event);
  }
}

const click = async (attributes: Record<string, string>) => {
  const OrgLink = defineOrgLink(FakeWidget as never) as unknown as new (
    attributes: Record<string, string>,
  ) => { render(parent: Node, next: null): void };
  const parent = document.createElement("div");
  new OrgLink(attributes).render(parent, null);
  fireEvent.click(parent.querySelector("a") as HTMLElement);
  await new Promise((done) => setTimeout(done, 0));
};
const opened = () => dispatched.mock.calls.map(([event]) => (event as { navigateTo: string }).navigateTo);

describe("org-link", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.__TW_TAURI_BRIDGE__ = { org_resolve_link: resolve } as never;
  });

  it.each([
    ["Garden", "Garden"],
    ["Garden#Prune the roses", "Garden"],
    ["C# tips", "C# tips"],
    ["C# tips#Use # here", "C# tips"],
  ])("opens the note that %j names", async (found, title) => {
    resolve.mockResolvedValue(found);
    await click({ link: "id:r2" });
    expect(resolve).toHaveBeenCalledWith("id:r2");
    expect(opened()).toEqual([title]);
  });

  it("says the note was not found", async () => {
    resolve.mockResolvedValue(null);
    await click({ link: "denote:20220610T043241" });
    expect(opened()).toEqual([]);
    expect(showMessage).toHaveBeenCalledWith("Note not found", expect.stringContaining("denote:20220610T043241"));
  });

  it("opens the file name of a file link that no note answers to", async () => {
    resolve.mockResolvedValue(null);
    await click({ link: "denote:20220610T043241", to: "notes" });
    expect(opened()).toEqual(["notes"]);
  });

  it("says so when links cannot be looked up", async () => {
    resolve.mockRejectedValue("org_resolve_link is not available on the web");
    await click({ link: "id:r2" });
    expect(showMessage).toHaveBeenCalledWith("Couldn't open the link", expect.stringContaining("id:r2"));
  });
});
