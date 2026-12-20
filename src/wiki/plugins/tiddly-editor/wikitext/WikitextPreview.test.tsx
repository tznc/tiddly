import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { WikitextPreview } from "./WikitextPreview";

type Tree = {
  type: string;
  attributes?: Record<string, unknown>;
  children?: Tree[];
}[];

const stubTw = () => {
  const made: { tree: Tree; variables?: Record<string, string> }[] = [];
  (globalThis as unknown as { $tw: unknown }).$tw = {
    rootWidget: {},
    wiki: {
      parseText: (_type: string, text: string) => ({
        tree: [{ type: "text", text }],
      }),
      makeWidget: (
        parser: { tree: Tree },
        options: { variables?: Record<string, string> },
      ) => {
        made.push({ tree: parser.tree, variables: options.variables });
        return { render: vi.fn(), destroy: vi.fn() };
      },
    },
  };
  return made;
};

afterEach(() => {
  cleanup();
  delete (globalThis as unknown as { $tw?: unknown }).$tw;
});

describe("WikitextPreview", () => {
  it("imports global procedures and macros, as the page does, so <<bibliography>> and core macros render", () => {
    const made = stubTw();
    render(<WikitextPreview text="<<bibliography>>" title="Paper draft" />);
    const [{ tree, variables }] = made;
    expect(tree[0]).toMatchObject({
      type: "importvariables",
      attributes: {
        filter: {
          type: "indirect",
          textReference: "$:/core/config/GlobalImportFilter",
        },
      },
      children: [{ type: "text", text: "<<bibliography>>" }],
    });
    expect(variables).toEqual({ currentTiddler: "Paper draft" });
  });
});
