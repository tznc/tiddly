import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { openTitles, TestWiki } from "../test-utils";

describe("trash list paging", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  const rows = (doc: Document) => Array.from(doc.querySelectorAll<HTMLElement>(".tiddly-trash-table tbody tr"));
  const rowTitle = (row: Element) => row.querySelector("td:nth-child(2)")!.firstChild!.textContent;
  const name = (i: number) => `T ${String(i).padStart(3, "0")}`;
  const entry = (title: string, age: number) => ({
    fields: { title, text: `body of ${title}` },
    trashedAt: new Date(Date.UTC(2026, 0, 1) - age * 60_000).toISOString(),
  });

  const openMany = async (count: number) => {
    render(<App />);
    wiki = new TestWiki();
    const session = await wiki.open();
    const $tw = (session.iframeWin as any).$tw;
    const items = Object.fromEntries(Array.from({ length: count }, (_, i) => [name(i + 1), entry(name(i + 1), i)]));
    const setTrash = (next: object) =>
      $tw.wiki.addTiddler({
        title: "$:/TiddlyTrash",
        type: "application/json",
        text: JSON.stringify({ version: 1, items: next }),
      });
    setTrash(items);
    await session.user.click(await session.iframeQueries.findByText("Trash", { selector: "button *" }));
    await waitFor(() => expect(rows(session.iframeDoc).length).toBeGreaterThan(0));
    await settle();
    const stored = () => Object.keys(JSON.parse($tw.wiki.getTiddlerText("$:/TiddlyTrash")).items);
    const button = (label: string) => session.iframeQueries.getByRole("button", { name: label });
    const box = (title: string) =>
      session.iframeDoc.querySelector<HTMLInputElement>(`input[aria-label="Select “${title}”"]`)!;
    const countDraws = () => {
      const view = session.iframeDoc.defaultView as unknown as typeof globalThis;
      let draws = 0;
      new view.MutationObserver((records) => {
        draws += records.flatMap((record) => [...record.addedNodes]).filter((node) => node.nodeName === "TABLE").length;
      }).observe(session.iframeDoc.querySelector(".tiddly-trash-manager")!, { childList: true, subtree: true });
      return () => draws;
    };
    return { ...session, $tw, items, setTrash, stored, button, box, countDraws };
  };

  it("draws 100 rows, the rest with Show more, and draws once for each action", async () => {
    const { iframeDoc, iframeQueries, user, button, countDraws, stored } = await openMany(250);
    expect(rows(iframeDoc)).toHaveLength(100);

    let draws = countDraws();
    await user.click(button("Restore “T 001”"));
    await settle();
    expect(draws()).toBe(1);
    expect(rows(iframeDoc)).toHaveLength(100);
    expect(stored()).toHaveLength(249);

    draws = countDraws();
    await user.click(button("Delete “T 002” forever"));
    const dialog = within(await iframeQueries.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "Delete forever" }));
    await settle();
    expect(draws()).toBe(1);
    expect(stored()).toHaveLength(248);

    button("Show more (148 left)").focus();
    await user.keyboard("{Enter}");
    expect(rows(iframeDoc)).toHaveLength(200);
    expect(iframeDoc.activeElement).toBe(rows(iframeDoc)[100]);
    await user.click(button("Show more (48 left)"));
    expect(rows(iframeDoc)).toHaveLength(248);
    expect(iframeQueries.queryByRole("button", { name: /^Show more/ })).toBeNull();
  });

  it("changes nothing in Trash or the story when Enter is held after Show more or Restore", async () => {
    const { iframeDoc, user, button, stored } = await openMany(150);
    button("Show more (50 left)").focus();
    await user.keyboard("{Enter>5/}");
    expect(rows(iframeDoc)).toHaveLength(150);
    expect(stored()).toHaveLength(150);

    button("Restore “T 120”").focus();
    await user.keyboard("{Enter>5/}");
    fireEvent.keyDown(iframeDoc.activeElement!, { key: "Enter", repeat: true });
    await settle();
    expect(stored()).toHaveLength(149);
    expect(openTitles(iframeDoc).filter((title) => title?.startsWith("T "))).toEqual([]);
    expect(iframeDoc.activeElement).toBe(rows(iframeDoc)[119]);
    expect(rowTitle(rows(iframeDoc)[119])).toBe("T 121");
  });

  it("empties all of Trash, drawn or not, and searches all of it", async () => {
    const { iframeDoc, iframeQueries, user, box, stored, button } = await openMany(150);
    const search = iframeQueries.getByRole("searchbox", { name: "Search trash" });
    await user.type(search, "body of T 14");
    await waitFor(() => expect(rows(iframeDoc)).toHaveLength(10));
    await user.clear(search);
    await user.click(box("T 001"));
    await user.click(box("T 002"));
    await user.click(button("Empty trash"));
    const dialog = within(await iframeQueries.findByRole("alertdialog", { name: "Delete 150 notes in the trash?" }));
    await user.click(dialog.getByRole("button", { name: "Empty trash" }));
    await iframeQueries.findByText("Trash is empty.");
    expect(stored()).toEqual([]);
  });

  it("keeps a ticked row drawn past the limit, and acts on all ticked rows", async () => {
    const { iframeDoc, iframeQueries, user, box, button, stored } = await openMany(150);
    const search = iframeQueries.getByRole("searchbox", { name: "Search trash" });
    await user.type(search, "T 130");
    await user.click(box("T 130"));
    await user.clear(search);
    expect(rows(iframeDoc)).toHaveLength(101);
    expect(box("T 130").checked).toBe(true);
    button("Show more (49 left)");
    await user.click(box("T 001"));
    await user.click(rows(iframeDoc)[0].querySelector<HTMLElement>('button[title="Restore 2 selected notes"]')!);
    expect(stored()).toHaveLength(148);
    expect(stored()).not.toContain("T 130");
  });

  it("starts at 100 rows again after a search, and keeps the last row and its focus when new entries arrive", async () => {
    const { iframeDoc, iframeQueries, user, button, items, setTrash } = await openMany(150);
    const last = () => rows(iframeDoc)[rows(iframeDoc).length - 1];
    last().querySelector("input")!.focus();
    setTrash({ ...items, New: entry("New", -1) });
    await waitFor(() => expect(rowTitle(rows(iframeDoc)[0])).toBe("New"));
    expect(rows(iframeDoc)).toHaveLength(101);
    expect(iframeDoc.activeElement).toBe(last().querySelector("input"));
    expect(rowTitle(last())).toBe("T 100");

    await user.click(button("Show more (50 left)"));
    const search = iframeQueries.getByRole("searchbox", { name: "Search trash" });
    await user.type(search, "T 0");
    await user.clear(search);
    expect(rows(iframeDoc)).toHaveLength(100);
  });

  const ticked = (doc: Document) => doc.querySelectorAll("tbody input:checked").length;

  it("ticks nothing with Space after a Restore or Show more", async () => {
    const { iframeDoc, iframeQueries, user, button, stored } = await openMany(150);
    const rowNamed = (title: string) => iframeQueries.getByRole("row", { name: `“${title}”` });

    await user.click(button("Restore “T 002”"));
    expect(iframeDoc.activeElement).toBe(rowNamed("T 003"));
    await user.keyboard(" ");
    expect(ticked(iframeDoc)).toBe(0);

    button("Restore “T 005”").focus();
    await user.keyboard(" ");
    await user.keyboard(" ");
    expect(stored()).toHaveLength(148);
    expect(ticked(iframeDoc)).toBe(0);
    expect(iframeDoc.activeElement).toBe(rowNamed("T 006"));

    await user.click(button("Show more (48 left)"));
    await user.keyboard(" ");
    expect(ticked(iframeDoc)).toBe(0);
    expect(iframeDoc.activeElement).toBe(rows(iframeDoc)[100]);
    await user.tab();
    expect(iframeDoc.activeElement).toBe(rows(iframeDoc)[100].querySelector("input"));
  });

  it("keeps a focused button that is not in a row, and never moves to the first row when it goes", async () => {
    const { iframeDoc, iframeQueries, $tw, button, items, setTrash } = await openMany(150);
    $tw.wiki.addTiddler({ title: "$:/TiddlyTrash/damaged/2026-01-01T00:00:00.000Z", text: "x" });
    await waitFor(() => button("Delete copy"));
    button("Delete copy").focus();
    const more = () => iframeQueries.getByRole("button", { name: /^Show more/ });
    setTrash({ ...items, New: entry("New", -1) });
    await waitFor(() => expect(rows(iframeDoc)).toHaveLength(101));
    expect(iframeDoc.activeElement).toBe(button("Delete copy"));

    more().focus();
    setTrash({ ...items, New: entry("New", -1), Newer: entry("Newer", -2) });
    await waitFor(() => expect(rows(iframeDoc)).toHaveLength(102));
    expect(iframeDoc.activeElement).toBe(more());

    setTrash(Object.fromEntries(Object.entries(items).slice(0, 50)));
    await waitFor(() => expect(rows(iframeDoc)).toHaveLength(50));
    expect(iframeDoc.activeElement).toBe(iframeQueries.getByRole("searchbox", { name: "Search trash" }));
  });

  it("shows more in one copy of the view while another searches", async () => {
    const { iframeDoc, $tw, user } = await openMany(150);
    const copy = iframeDoc.body.appendChild(iframeDoc.createElement("div"));
    const parser = $tw.wiki.parseText("text/vnd.tiddlywiki", "<$tiddly-trash-manager/>");
    $tw.wiki.makeWidget(parser, { document: iframeDoc, parentWidget: $tw.rootWidget }).render(copy, null);
    const [first, second] = [...iframeDoc.querySelectorAll<HTMLElement>(".tiddly-trash-manager")].map((view) =>
      within(view),
    );
    await user.type(first.getByRole("searchbox"), "T 0");
    await user.click(second.getByRole("button", { name: "Show more (50 left)" }));
    expect(second.queryByRole("button", { name: /^Show more/ })).toBeNull();
    await user.type(first.getByRole("searchbox"), "1");
    await user.click(second.getByRole("button", { name: "Restore “T 002”" }));
    expect(second.queryByRole("button", { name: /^Show more/ })).toBeNull();
  });

  it("draws 100 rows for a search that is the name of a built-in property", async () => {
    const { iframeDoc, iframeQueries, iframeWin, user, items, setTrash } = await openMany(150);
    setTrash(
      Object.fromEntries(
        Object.entries(items).map(([title, { fields, ...rest }]) => [
          title,
          { ...rest, fields: { ...fields, text: "a constructor and a __proto__" } },
        ]),
      ),
    );
    const search = iframeQueries.getByRole("searchbox", { name: "Search trash" });
    for (const word of ["constructor", "__proto__"]) {
      await user.clear(search);
      await user.type(search, word);
      await settle();
      expect(rows(iframeDoc)).toHaveLength(100);
    }
    const plain = new (iframeWin as any).Object();
    expect(plain.last).toBeUndefined();
  });

  it("keeps the focus in the view when the last row goes", async () => {
    const { iframeDoc, iframeQueries, user, button } = await openMany(1);
    await user.click(button("Restore “T 001”"));
    expect(iframeDoc.activeElement).toBe(iframeQueries.getByText("Trash is empty."));
  });
});
