import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TiddlerImportDropzone from "./TiddlerImportDropzone";
import { workshopAt } from "./workshop-at";

type Position = { x: number; y: number };
type Payload = { position?: Position } & ({ type: "enter" | "over" | "leave" } | { type: "drop"; paths: string[] });
const drag = vi.hoisted(() => ({ emit: (_event: { payload: unknown }) => {} }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: (handler: typeof drag.emit) => {
      drag.emit = handler;
      return Promise.resolve(() => {});
    },
  }),
}));
const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));
const zoom = vi.hoisted(() => ({ percent: 100 }));
vi.mock("./lib/api", () => ({
  uiZoom: async () => zoom.percent,
  readPluginAssetFile: async (path: string) => {
    if (path.endsWith(".exe")) throw "run.exe cannot be added.";
    return "YWFh";
  },
}));

const emit = (payload: Payload) => act(async () => drag.emit({ payload: { position: { x: 0, y: 0 }, ...payload } }));

const wikiFrame = () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const wiki = frame.contentDocument!;
  wiki.body.innerHTML = '<p>A note</p><section class="tiddly-workshop"><p>Code</p></section>';
  frame.getBoundingClientRect = () => new DOMRect(0, 40, 1000, 800);
  document.elementFromPoint = () => frame;
  wiki.elementFromPoint = (_x, y) => wiki.querySelector(y < 300 ? "p" : ".tiddly-workshop p");
  return frame;
};

describe("dropping files on the app window", () => {
  afterEach(() => {
    cleanup();
    document.body.replaceChildren();
    zoom.percent = 100;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("gives them to the plugin that is open in the workshop, and says which it cannot", async () => {
    const workshop = { postMessage: vi.fn() };
    render(<TiddlerImportDropzone getWorkshop={() => workshop as unknown as Window} />);
    await emit({ type: "enter" });
    expect(screen.getByText("Drop to add to the plugin")).toBeTruthy();
    await emit({ type: "drop", paths: ["/tmp/look.css", "/tmp/run.exe"] });
    await waitFor(() =>
      expect(workshop.postMessage).toHaveBeenCalledWith(
        { type: "tiddly:workshop-files", files: [{ name: "look.css", base64: "YWFh" }] },
        "*",
      ),
    );
    expect(toastError).toHaveBeenCalledWith("run.exe cannot be added.");
    expect(screen.queryByText("Drop to add to the plugin")).toBeNull();
  });

  it("imports them as notes when no plugin is open", async () => {
    render(<TiddlerImportDropzone getWorkshop={() => null} />);
    await emit({ type: "enter" });
    expect(screen.getByText("Drop to import")).toBeTruthy();
    await emit({ type: "drop", paths: ["/tmp/Note.tid"] });
    expect(screen.getByText("Import 1 file?")).toBeTruthy();
  });

  it.each([
    { system: "Windows", agent: "Windows NT 10.0", ratio: 2, percent: 100 },
    { system: "macOS", agent: "Macintosh", ratio: 2, percent: 200 },
    { system: "Linux", agent: "X11; Linux x86_64", ratio: 1, percent: 200 },
  ])("on $system, gives the plugin only the files dropped on the workshop", async ({ agent, ratio, percent }) => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(agent);
    vi.stubGlobal("devicePixelRatio", ratio);
    zoom.percent = percent;
    const frame = wikiFrame();
    const posted = vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation(() => {});
    render(<TiddlerImportDropzone getWorkshop={(point) => workshopAt(frame, point)} />);

    const onNote = { x: 200, y: 640 };
    await emit({ type: "enter", position: onNote });
    await emit({ type: "over", position: onNote });
    expect(screen.getByText("Drop to import")).toBeTruthy();
    await emit({ type: "drop", paths: ["/tmp/Note.tid"], position: onNote });
    expect(screen.getByText("Import 1 file?")).toBeTruthy();
    expect(posted).not.toHaveBeenCalled();

    const onWorkshop = { x: 200, y: 700 };
    await emit({ type: "over", position: onWorkshop });
    expect(screen.getByText("Drop to add to the plugin")).toBeTruthy();
    await emit({ type: "drop", paths: ["/tmp/look.css"], position: onWorkshop });
    await waitFor(() => expect(posted).toHaveBeenCalled());
  });

  it("imports a file dropped on something that covers the wiki", async () => {
    const frame = wikiFrame();
    document.elementFromPoint = () => document.body;
    expect(workshopAt(frame, { x: 100, y: 400 })).toBeNull();
  });
});
