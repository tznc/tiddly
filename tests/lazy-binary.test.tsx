import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { bridge } from "../src/wiki/bridge";
import { TestWiki } from "./test-utils";

type Fields = Record<string, unknown>;
type TwWindow = Window & {
  $tw: {
    Tiddler: new (...fields: Fields[]) => unknown;
    saverHandler: { saveWiki(options: { template: string; variables: Fields }): void };
    rootWidget: { invokeActionString(actions: string): void; dispatchEvent(event: Fields): void };
    wiki: {
      getTiddler(title: string): { fields: Fields } | undefined;
      getTiddlerText(title: string): string | null;
      addTiddler(tiddler: unknown): void;
      renameTiddler(from: string, to: string): void;
      renderTiddler(type: string, title: string, options: Fields): string;
    };
  };
};

const DATA = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const PICTURES = ["Shown", "Tagged", "Renamed", "Trashed", "Exported"].map((name) => `${name}.png`);

describe("pictures and PDFs, fetched when first used", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
    vi.restoreAllMocks();
  });

  it("reads none at launch, and never writes one back without its data", async () => {
    const reads = vi.spyOn(bridge, "tw_get_tiddler");
    const read = () => reads.mock.calls.map(([title]) => title).filter((title) => title.endsWith(".png"));
    render(<App />);
    wiki = new TestWiki();
    mkdirSync(wiki.tiddlersDir, { recursive: true });
    for (const title of PICTURES) {
      writeFileSync(join(wiki.tiddlersDir, `${title}.tid`), `title: ${title}\ntype: image/png\n\n${DATA}`);
    }
    const files = () =>
      readdirSync(wiki!.tiddlersDir).map((name) => readFileSync(join(wiki!.tiddlersDir, name), "utf8"));
    const onDisk = (title: string) => files().find((file) => file.includes(`title: ${title}\n`)) ?? "";

    await wiki.open();
    const frame = () => document.querySelector("iframe")!.contentWindow as unknown as TwWindow;
    await waitFor(() => expect(frame().$tw.wiki.getTiddler("Shown.png")).toBeDefined());
    const { $tw } = frame();
    expect(read()).toEqual([]);

    expect($tw.wiki.getTiddlerText("Shown.png")).toBeNull();
    await waitFor(() => expect($tw.wiki.getTiddler("Shown.png")?.fields.text).toBe(DATA), { timeout: 5000 });
    expect(read()).toEqual(["Shown.png"]);

    const tagged = $tw.wiki.getTiddler("Tagged.png") as unknown as Fields;
    $tw.wiki.addTiddler(new $tw.Tiddler(tagged, { tags: "kept" }));
    await waitFor(() => expect(onDisk("Tagged.png")).toContain("tags: kept"), { timeout: 5000 });
    expect(onDisk("Tagged.png")).toContain(DATA);

    $tw.wiki.renameTiddler("Renamed.png", "New name.png");
    await waitFor(() => expect(onDisk("Renamed.png")).toBe(""), { timeout: 5000 });
    expect(onDisk("New name.png")).toContain(DATA);

    $tw.rootWidget.invokeActionString('<$action-movetotrash $tiddler="Trashed.png"/>');
    await waitFor(() => expect(onDisk("Trashed.png")).toBe(""), { timeout: 5000 });
    expect(onDisk("$:/TiddlyTrash")).toContain(DATA);
    $tw.rootWidget.invokeActionString('<$action-restorefromtrash $tiddler="Trashed.png"/>');
    await waitFor(() => expect(onDisk("Trashed.png")).toContain(DATA), { timeout: 5000 });

    let exported = "";
    $tw.saverHandler.saveWiki = ({ template, variables }) => {
      exported = $tw.wiki.renderTiddler("text/plain", template, { variables });
    };
    $tw.rootWidget.dispatchEvent({
      type: "tm-download-file",
      param: "$:/core/templates/exporters/JsonFile",
      paramObject: { exportFilter: "[[Exported.png]]" },
    });
    await waitFor(() => expect(exported).toContain(DATA), { timeout: 5000 });

    for (const file of files()) expect(file).not.toContain("_is_skinny");
    expect(read()).toEqual(["Shown.png", "Tagged.png", "Renamed.png", "Trashed.png", "Exported.png"]);
  }, 40000);
});
