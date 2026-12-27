import { act, render } from "@testing-library/react";
import { afterAll, describe, expect, it, vi } from "vitest";

import { orgViewCommands, useOrgViewMode } from "./org-views";

const View = () => {
  const [mode, , ref] = useOrgViewMode();
  return <div ref={ref}>{mode}</div>;
};
const run = (id: string) => act(() => orgViewCommands.find((command) => command.id === id)!.run(""));

describe("the view a palette command asks for", () => {
  vi.stubGlobal("$tw", { hooks: { invokeHook: (_name: string, event: object) => event } });
  afterAll(() => vi.unstubAllGlobals());

  it("switches the tab on screen, and a tab Calendar removed from the page, still mounted, does not use it up", () => {
    const shown = render(<View />);
    run("org-open-board");
    expect(shown.container.textContent).toBe("board");
    run("org-open-agenda");
    expect(shown.container.textContent).toBe("agenda");

    shown.container.remove();
    run("org-open-board");
    expect(render(<View />).container.textContent).toBe("board");
  });
});
