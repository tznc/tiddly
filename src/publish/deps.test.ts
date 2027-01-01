import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { supabasePublishDeps } from "./deps";

describe("supabasePublishDeps", () => {
  it("needs the wiki iframe to build", () => {
    const user = createClient("http://127.0.0.1:54321", "anon-key");
    expect(() => supabasePublishDeps(user, () => null).tw()).toThrow("Open the wiki first");
  });

  it("renders drawings with the wiki's own drawing plugin", async () => {
    const user = createClient("http://127.0.0.1:54321", "anon-key");
    const renderSvg = async (scene: { elements: { id: string }[] }) => {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.textContent = scene.elements[0].id;
      return svg;
    };
    const modules = {
      execute: (title: string) => (title === "$:/plugins/tiddly-app-excalidraw/editor.js" ? { renderSvg } : {}),
    };
    const iframe = { contentWindow: { $tw: { modules } } } as unknown as HTMLIFrameElement;
    const scene = '{"elements":[{"id":"a"}]}';
    expect(await supabasePublishDeps(user, () => iframe).drawings([scene])).toEqual({
      [scene]: '<svg xmlns="http://www.w3.org/2000/svg">a</svg>',
    });
  });
});
