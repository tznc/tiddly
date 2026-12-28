import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { historyListVersions } from "../src/lib/api";
import { TestWiki } from "./test-utils";

/* A rename from the title swaps the card at once. Every other change to the story keeps its animation. */
describe("renaming a note from its title", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  async function openStory(view: string) {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    const { $tw } = iframeWin as Window & { $tw?: any };
    const card = (title: string) => iframeBody.querySelector<HTMLElement>(`[data-tiddler-title="${title}"]`);
    const story = () => $tw.wiki.getTiddlerList("$:/StoryList") as string[];
    const setStory = (list: string[]) => $tw.wiki.addTiddler({ title: "$:/StoryList", list });

    setStory([]);
    $tw.wiki.addTiddler({ title: "$:/view", text: view });
    for (const title of ["Above", "My note", "Below", "Later"]) $tw.wiki.addTiddler({ title, text: `${title} body` });
    setStory(["Above", "My note", "Below"]);
    $tw.wiki.addToHistory("My note");
    await waitFor(() => expect(card("My note")?.querySelector(".ProseMirror")).toBeTruthy());
    await new Promise((resolve) => setTimeout(resolve, 500));
    return { $tw, iframeBody, user, card, story, setStory };
  }

  function firstFrame({ $tw, iframeBody, card }: Awaited<ReturnType<typeof openStory>>) {
    return new Promise<Record<string, unknown>>((resolve) => {
      let done = false;
      $tw.hooks.addHook("th-page-refreshed", () => {
        if (done || !card("Renamed")) return;
        done = true;
        queueMicrotask(() => {
          const note = card("Renamed")!;
          resolve({
            cards: iframeBody.querySelectorAll('[data-tiddler-title="Renamed"], [data-tiddler-title="My note"]').length,
            title: note.querySelector(".tc-title")?.textContent,
            body: note.querySelector(".ProseMirror")?.textContent,
            shown: note.style.display !== "none",
            moving: ["transition", "opacity", "transform", "margin-bottom"].filter((name) =>
              note.style.getPropertyValue(name),
            ),
          });
        });
      });
    });
  }

  const STILL = { cards: 1, title: "Renamed", body: "My note body", shown: true, moving: [] };

  async function typeTitle(wikiSession: Awaited<ReturnType<typeof openStory>>) {
    const title = wikiSession.card("My note")!.querySelector<HTMLElement>(".tc-title")!;
    title.focus();
    title.textContent = "Renamed";
  }

  it.each(["classic", "pop", "zoomin"])(
    "swaps the card at once in the %s view, and animates again after",
    async (view) => {
      const session = await openStory(view);
      const { $tw, card, story, setStory, user } = session;
      const scroll = vi.spyOn($tw.pageScroller, "scrollIntoView");

      await typeTitle(session);
      const frame = firstFrame(session);
      await user.keyboard("{Enter}");

      expect(await frame).toEqual(STILL);
      expect(story()).toEqual(["Above", "Renamed", "Below"]);
      const body = () => card("Renamed")!.querySelector(".ProseMirror");
      await waitFor(() => expect(body()?.ownerDocument.activeElement).toBe(body()));
      expect(scroll).not.toHaveBeenCalled();

      setStory(["Above", "Below"]);
      if (view !== "zoomin") {
        await waitFor(() => expect(card("Renamed")?.style.transition).toContain("400ms"));
      } else {
        await waitFor(() => expect(card("Above")?.style.transition).toContain("400ms"));
      }
      setStory(["Above", "Below", "Later"]);
      $tw.wiki.addToHistory("Later");
      await waitFor(() => expect(card("Later")?.style.transition).toContain("400ms"));
    },
  );

  it.each(["classic", "pop", "zoomin"])(
    "stays on the renamed note when the %s view has not yet read the history",
    async (view) => {
      const session = await openStory(view);
      const { $tw, card, user } = session;
      const list = () => card("My note")?.parentElement;
      $tw.wiki.addToHistory("Above");
      $tw.wiki.addToHistory("My note");
      await new Promise((resolve) => setTimeout(resolve, 500));
      for (const next of [view === "classic" ? "pop" : "classic", view]) {
        const old = card("My note");
        $tw.wiki.addTiddler({ title: "$:/view", text: next });
        await waitFor(() => expect(card("My note")).not.toBe(old));
      }
      await waitFor(() => expect(list()?.querySelectorAll(".ProseMirror").length).toBe(3));
      await new Promise((resolve) => setTimeout(resolve, 500));
      const scroll = vi.spyOn($tw.pageScroller, "scrollIntoView");

      await typeTitle(session);
      const frame = firstFrame(session);
      await user.keyboard("{Enter}");

      expect(await frame).toEqual(STILL);
      expect(scroll).not.toHaveBeenCalled();
      expect(card("Above")!.style.zIndex).toBe("");
      if (view === "zoomin") expect(card("Above")!.style.display).toBe("none");
    },
  );

  it("takes the note's saved versions along to the new title", async () => {
    const session = await openStory("classic");
    const { $tw, user } = session;
    const ids = async (title: string) => (await historyListVersions(title)).map(({ id }) => id);
    await waitFor(async () => expect(await ids("My note")).toHaveLength(1), { timeout: 10_000 });
    $tw.wiki.addTiddler({ title: "My note", text: "Second text" });
    await waitFor(async () => expect(await ids("My note")).toHaveLength(2), { timeout: 10_000 });
    const before = await ids("My note");

    await typeTitle(session);
    await user.keyboard("{Enter}");

    await waitFor(async () => expect(await ids("My note")).toEqual([]), { timeout: 10_000 });
    const after = await ids("Renamed");
    expect(after).toEqual(expect.arrayContaining(before));
    expect(after).toHaveLength(3);
  }, 40_000);

  it("swaps the card at once when the title is left by a click elsewhere", async () => {
    const session = await openStory("classic");
    const { card, iframeBody, user } = session;

    await typeTitle(session);
    const frame = firstFrame(session);
    await user.click(iframeBody);

    expect(await frame).toEqual(STILL);
    expect(card("Renamed")!.contains(card("Renamed")!.ownerDocument.activeElement)).toBe(false);
  });

  it("swaps the card at once when the title is left with Tab", async () => {
    const session = await openStory("classic");
    const { card, user } = session;

    await typeTitle(session);
    const frame = firstFrame(session);
    await user.keyboard("{Tab}");

    expect(await frame).toEqual(STILL);
    const body = () => card("Renamed")!.querySelector(".ProseMirror");
    await waitFor(() => expect(body()?.ownerDocument.activeElement).toBe(body()));
  });

  it("keeps the note in its place when links open at the top", async () => {
    const session = await openStory("classic");
    const { $tw, story, user } = session;
    $tw.wiki.addTiddler({ title: "$:/config/Navigation/openLinkFromInsideRiver", text: "top" });

    await typeTitle(session);
    const frame = firstFrame(session);
    await user.keyboard("{Enter}");

    expect(await frame).toEqual(STILL);
    expect(story()).toEqual(["Above", "Renamed", "Below"]);
  });

  it.each(["classic", "pop", "zoomin"])(
    "goes to the card of a missing note that is already open in the %s view",
    async (view) => {
      const session = await openStory(view);
      const { $tw, card, story, setStory, user } = session;
      setStory(["Renamed", "Above", "My note", "Below"]);
      await waitFor(() => expect(card("Renamed")).toBeTruthy());
      await new Promise((resolve) => setTimeout(resolve, 500));
      const open = card("Renamed")!;
      const old = card("My note")!;
      const navigate = vi.spyOn($tw.pageScroller, "scrollIntoView");
      const scroll = vi.fn();
      open.scrollIntoView = scroll;

      await typeTitle(session);
      await user.keyboard("{Enter}");

      if (view === "zoomin") {
        await waitFor(() => expect(open.style.display).toBe("block"));
      } else {
        await waitFor(() => expect(navigate.mock.calls.some(([target]) => target === open)).toBe(true));
        expect(old.style.transition).toContain("400ms");
      }
      expect(story()).toEqual(["Renamed", "Above", "Below"]);
      expect(card("Renamed") === open).toBe(true);
      await waitFor(() => expect(scroll).toHaveBeenCalled());
      const body = () => open.querySelector(".ProseMirror");
      expect(body()?.textContent).toBe("My note body");
      await waitFor(() => expect(body()?.ownerDocument.activeElement).toBe(body()));
    },
  );

  async function riverWithFixedScroll(
    { iframeBody, setStory, card }: Awaited<ReturnType<typeof openStory>>,
    list: string[],
  ) {
    setStory(list);
    await waitFor(() => expect(card("My note")?.querySelector(".ProseMirror")).toBeTruthy());
    await new Promise((resolve) => setTimeout(resolve, 500));
    const river = iframeBody.querySelector("main")!;
    Object.defineProperty(river, "scrollTop", { value: 100, writable: true });
    return river;
  }

  it.each([[["My note", "Above"]], [["My note"]]])("does not scroll when the top of %j is renamed", async (list) => {
    const session = await openStory("classic");
    const river = await riverWithFixedScroll(session, list);

    await typeTitle(session);
    const frame = firstFrame(session);
    await session.user.keyboard("{Enter}");
    await frame;

    expect(river.scrollTop).toBe(100);
  });

  it.each([
    ["above the others", ["Later", "My note"]],
    ["in place of the only note", ["Later"]],
  ])("scrolls to the top when a note opens %s", async (_, list) => {
    const session = await openStory("classic");
    const river = await riverWithFixedScroll(session, ["My note"]);

    session.setStory(list);

    await waitFor(() => expect(river.scrollTop).toBe(0));
  });
});
