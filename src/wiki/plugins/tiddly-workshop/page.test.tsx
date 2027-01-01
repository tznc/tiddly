import { createHash } from "node:crypto";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIRM_EVENT, type ConfirmEvent } from "../lib/confirm";
import { SAVE_NOW_EVENT } from "../lib/save-now";
import { type Draft, draftFields, listDrafts, newDraft, packMark } from "./drafts";
import { buildWorkshopPack } from "./pack";
import { SAVE_DELAY_MS, takeDeleted, WorkshopPage, wikiStore } from "./page";
import { NotesPanel } from "./panels";

const sha256LikeTheWikis = (text: string) => createHash("sha256").update(text).digest("hex");
beforeEach(() => void vi.stubGlobal("$tw", { utils: { sha256: sha256LikeTheWikis } }));

const wikiOf = () => {
  const tiddlers = new Map<string, Record<string, string>>();
  const wiki = {
    allTitles: () => [...tiddlers.keys()],
    getTiddler: (title: string) => (tiddlers.has(title) ? { fields: tiddlers.get(title)! } : undefined),
    addTiddler: (fields: Record<string, string>) => void tiddlers.set(fields.title, fields),
    deleteTiddler: (title: string) => void tiddlers.delete(title),
  };
  return { tiddlers, wiki };
};

const setup = () => {
  const { tiddlers, wiki } = wikiOf();
  const [on, edited, review, draft] = ["Clock", "Diary", "Maps", "Quotes"].map((name) => newDraft(wiki, name));
  const packs = [on, edited, review].map((plugin) => buildWorkshopPack(plugin));
  for (const fields of packs) wiki.addTiddler(fields);
  for (const plugin of [on, { ...edited, name: "Diary 2" }, review, draft]) wiki.addTiddler(draftFields(plugin));
  const bridge = { tw_put_tiddler: vi.fn() };
  const shell = { __TW_TAURI_BRIDGE__: bridge, __TIDDLY_BOOT_PLUGINS__: packs.slice(0, 2) };
  render(<WorkshopPage store={wikiStore(wiki, shell, () => {})} />);
  return { tiddlers, user: userEvent.setup() };
};
const row = (name: string) => within(screen.getByText(name).closest("li")!);

describe("WorkshopPage", () => {
  afterEach(cleanup);

  it("shows which plugins are on, and which wait for the user", () => {
    setup();
    expect(row("Clock").getByText("On")).toBeTruthy();
    expect(row("Diary 2").getByText("Needs update")).toBeTruthy();
    expect(row("Maps").getByText("Needs review")).toBeTruthy();
    expect(row("Quotes").getByText("Draft")).toBeTruthy();
  });

  it("lets forms in the preview submit, but never gives the frame the app's origin", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Edit Quotes" }));
    expect(screen.getByLabelText("Plugin preview").getAttribute("sandbox")).toBe("allow-scripts allow-forms");
  });

  it("lets a file drag pass over the preview, which would keep the drop", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Edit Quotes" }));
    const preview = screen.getByLabelText("Plugin preview");
    expect(preview.classList).not.toContain("pointer-events-none");
    fireEvent.dragOver(document.body, { dataTransfer: { types: ["Files"] } });
    expect(preview.classList).toContain("pointer-events-none");
    await waitFor(() => expect(preview.classList).not.toContain("pointer-events-none"));
  });

  it("warns that a plugin is on before it deletes it, and only then", async () => {
    const { tiddlers, user } = setup();
    const warned: string[] = [];
    for (const name of ["Clock", "Diary 2", "Maps", "Quotes"]) {
      await user.click(screen.getByRole("button", { name: `Delete ${name}` }));
      const dialog = within(await screen.findByRole("dialog", { name: `Delete ${name}?` }));
      if (dialog.queryByText(/It is on\. Notes that use it will show “Undefined widget”, and the wiki restarts\./))
        warned.push(name);
      await user.click(dialog.getByRole("button", { name: "Cancel" }));
    }
    expect(warned).toEqual(["Clock", "Diary 2"]);
    await user.click(screen.getByRole("button", { name: "Delete Clock" }));
    await user.click(await screen.findByRole("button", { name: "Delete plugin" }));
    expect([...tiddlers.keys()].filter((title) => title.endsWith("clock"))).toEqual([]);
  });
});

describe("a draft that cannot be read", () => {
  afterEach(cleanup);
  const TITLE = "$:/config/Tiddly/Workshop/diary";
  const open = () => {
    const copyToClipboard = vi.fn();
    vi.stubGlobal("$tw", { utils: { sha256: sha256LikeTheWikis, copyToClipboard } });
    const { tiddlers, wiki } = wikiOf();
    wiki.addTiddler(buildWorkshopPack(newDraft(wiki, "Diary")));
    wiki.addTiddler({ title: TITLE, text: '{"name":"Diary","source":"export def' });
    const store = wikiStore(wiki, {}, () => {});
    const paint = () => <WorkshopPage store={store} />;
    const { rerender } = render(paint());
    return { tiddlers, copyToClipboard, repaint: () => rerender(paint()), user: userEvent.setup() };
  };

  it("is listed, and its text can be copied", async () => {
    const { copyToClipboard, user } = open();
    expect(row("diary").getByText("Cannot be read")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Edit/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Copy the text of diary" }));
    expect(copyToClipboard).toHaveBeenCalledWith('{"name":"Diary","source":"export def');
  });

  it("is deleted only after a question, and leaves the installed plugin to edit", async () => {
    const { tiddlers, repaint, user } = open();
    const answers = [false, true];
    const answerAsTheShellDoes = (event: Event) => {
      event.preventDefault();
      (event as ConfirmEvent).detail.answer(answers.shift()!);
    };
    window.addEventListener(CONFIRM_EVENT, answerAsTheShellDoes);
    const remove = () => user.click(screen.getByRole("button", { name: "Delete the draft of diary" }));
    await remove();
    expect(tiddlers.has(TITLE)).toBe(true);
    await remove();
    window.removeEventListener(CONFIRM_EVENT, answerAsTheShellDoes);
    repaint();
    expect(tiddlers.has(TITLE)).toBe(false);
    expect(screen.getByRole("button", { name: "Edit Diary" })).toBeTruthy();
  });
});

describe("NotesPanel", () => {
  it("says that what the plugin saves is not listed, and that a change removes it", () => {
    render(<NotesPanel notes={[]} onChange={vi.fn()} />);
    expect(screen.getByText(/Notes your plugin saves are not listed here/).textContent).toContain("removes them");
    cleanup();
  });
});

describe("saving to the app", () => {
  afterEach(cleanup);

  const open = async () => {
    const { wiki } = wikiOf();
    const saved: Record<string, string>[] = [];
    const bridge = {
      tw_put_tiddler: async (_title: string, fields: Record<string, string>) => void saved.push(fields),
    };
    const store = wikiStore(wiki, { __TW_TAURI_BRIDGE__: bridge }, () => {});
    const draft = store.create("Diary");
    return { saved, store, draft, user: userEvent.setup() };
  };

  it("writes the draft before the review, because the approval reloads the wiki", async () => {
    const { saved, store, draft } = await open();
    await store.turnOn(draft, store.pack(draft));
    expect(saved.map(({ title }) => title)).toEqual([draftFields(draft).title, buildWorkshopPack(draft).title]);
    expect(JSON.parse(saved[0].text)).toMatchObject({ source: draft.source });
  });

  it("asks to keep the old version only when the write replaces the running one", async () => {
    const { wiki } = wikiOf();
    const draft = newDraft(wiki, "Diary");
    const deletedButStillBooted = buildWorkshopPack({ ...draft, source: "export default () => <p>deleted</p>;" });
    const bridge = {
      tw_put_tiddler: async (_title: string, fields: Record<string, string>) => wiki.addTiddler(fields),
    };
    const store = wikiStore(
      wiki,
      { __TW_TAURI_BRIDGE__: bridge, __TIDDLY_BOOT_PLUGINS__: [deletedButStillBooted] },
      () => {},
    );
    const post = vi.spyOn(window.parent, "postMessage");
    const keeps = async () => {
      await store.turnOn(draft, store.pack(draft));
      return (post.mock.lastCall![0] as { keep: boolean }).keep;
    };

    expect(await keeps()).toBe(false);
    expect(await keeps()).toBe(false);
    wiki.addTiddler(deletedButStillBooted);
    expect(await keeps()).toBe(true);
    post.mockRestore();
  });

  it("writes the last edits when the page closes, and nothing when there are none", async () => {
    const { saved, store, user } = await open();
    render(<WorkshopPage store={store} />);
    await user.click(screen.getByRole("button", { name: "Edit Diary" }));
    window.dispatchEvent(new Event("pagehide"));
    expect(saved).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.type(screen.getByLabelText("Description"), "Mine");
    window.dispatchEvent(new Event("pagehide"));
    expect(saved.map(({ text }) => JSON.parse(text).description)).toEqual(["Mine"]);
  });

  it("saves a plugin with large files less often, and at once when the app is about to leave", async () => {
    const { store, draft } = await open();
    const text = "x".repeat(4_000_000);
    store.save({ ...draft, assets: [{ name: "big.txt", type: "text/plain", text }] });
    render(<WorkshopPage store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Diary" }));
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const type = (value: string) => fireEvent.change(screen.getByLabelText("Description"), { target: { value } });
    const saved = () => store.drafts()[0].description;
    vi.useFakeTimers();
    try {
      type("One");
      act(() => void vi.advanceTimersByTime(SAVE_DELAY_MS));
      expect(saved()).toBe("One");
      type("Two");
      act(() => void vi.advanceTimersByTime(SAVE_DELAY_MS));
      type("Three");
      act(() => void vi.advanceTimersByTime(2000));
      expect(saved()).toBe("One");
      act(() => void vi.advanceTimersByTime(2000));
      expect(saved()).toBe("Three");
      type("Four");
      window.dispatchEvent(new Event(SAVE_NOW_EVENT));
      expect(saved()).toBe("Four");
    } finally {
      vi.useRealTimers();
    }
  });

  it("saves at once when the app is about to leave, and writes nothing after that", async () => {
    const { saved, store, user } = await open();
    render(<WorkshopPage store={store} />);
    await user.click(screen.getByRole("button", { name: "Edit Diary" }));
    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.type(screen.getByLabelText("Description"), "Mine");
    window.dispatchEvent(new Event(SAVE_NOW_EVENT));
    expect(store.drafts()[0].description).toBe("Mine");
    window.dispatchEvent(new Event("pagehide"));
    expect(saved).toEqual([]);
  });
});

describe("WorkshopPage with work from elsewhere", () => {
  afterEach(cleanup);

  const open = async (prepare: (wiki: ReturnType<typeof wikiOf>["wiki"], draft: Draft) => void = () => {}) => {
    const { wiki } = wikiOf();
    const user = userEvent.setup();
    const draft = newDraft(wiki, "Diary");
    wiki.addTiddler(draftFields(draft));
    prepare(wiki, draft);
    let loading = false;
    const store = wikiStore(
      wiki,
      {},
      () => {},
      () => loading,
    );
    const { rerender } = render(<WorkshopPage store={store} />);
    const paint = () => act(() => rerender(<WorkshopPage store={store} />));
    const saved = () => listDrafts(wiki)[0];
    const edit = async () => {
      await user.click(screen.getByRole("button", { name: "Edit Diary" }));
      await user.click(screen.getByRole("button", { name: "Settings" }));
    };
    const pause = () => act(() => new Promise((resolve) => setTimeout(resolve, SAVE_DELAY_MS + 50)));
    return { wiki, user, draft, store, paint, saved, edit, pause, setLoading: (value: boolean) => (loading = value) };
  };
  const description = () => screen.getByLabelText<HTMLInputElement>("Description");

  it("gives the preview the network only when the user allows it, and not for code from elsewhere", async () => {
    const { wiki, user, draft, edit, paint } = await open();
    await edit();
    const search = () => new URL(screen.getByLabelText<HTMLIFrameElement>("Plugin preview").src).search;
    const network = () => screen.getByRole("switch", { name: "Allow network" });
    expect(search()).toBe("?workshop=1");
    await user.click(network());
    expect(search()).toBe("?workshop=1&network=1");
    await user.click(network());
    expect(search()).toBe("?workshop=1");
    await user.click(network());
    act(() => wiki.addTiddler(draftFields({ ...draft, source: "export default () => <p>Theirs</p>;" })));
    paint();
    await waitFor(() => expect(search()).toBe("?workshop=1"));
    expect(network().getAttribute("aria-checked")).toBe("false");
  });

  it("follows what another window saves, and does not save over it", async () => {
    const { wiki, user, draft, saved, edit, pause, paint } = await open();
    await edit();
    wiki.addTiddler(draftFields({ ...draft, description: "From window A" }));
    paint();
    expect(description().value).toBe("From window A");
    await user.type(description(), "!");
    await pause();
    expect(saved().description).toBe("From window A!");
  });

  it("opens the plugin that its page asks for, and once only", async () => {
    const ask = (wiki: ReturnType<typeof wikiOf>["wiki"]) =>
      wiki.addTiddler({ title: "$:/temp/tiddly-workshop/open", text: "$:/plugins/user/diary/page" });
    const { wiki, user, paint } = await open(ask);
    const back = () => user.click(screen.getByRole("button", { name: "All plugins" }));
    expect(screen.getByLabelText("Plugin preview")).toBeTruthy();
    await back();
    expect(screen.queryByLabelText("Plugin preview")).toBeNull();
    ask(wiki);
    paint();
    expect(screen.getByLabelText("Plugin preview")).toBeTruthy();
  });

  it("asks which version to keep when both windows changed it", async () => {
    const { wiki, user, draft, saved, edit, pause, paint } = await open();
    for (const [button, kept] of [
      ["Use that version", "Theirs"],
      ["Keep my version", "Mine"],
    ]) {
      wiki.addTiddler(draftFields(draft));
      paint();
      await edit();
      await user.type(description(), "Mine");
      wiki.addTiddler(draftFields({ ...draft, description: "Theirs" }));
      await pause();
      expect(saved().description).toBe("Theirs");
      await user.click(screen.getByRole("button", { name: button }));
      expect(description().value).toBe(kept);
      await user.click(screen.getByRole("button", { name: "All plugins" }));
      expect(saved().description).toBe(kept);
    }
  });

  const copy = "Diary (your version)";
  const versions = (store: ReturnType<typeof wikiStore>) =>
    Object.fromEntries(store.drafts().map(({ name, description }) => [name, description]));

  it.each(["changed", "deleted"])("keeps unsaved typing as a second draft when leaving a %s plugin", async (how) => {
    const { wiki, user, draft, store, edit } = await open();
    await edit();
    await user.type(description(), "Mine");
    if (how === "changed") wiki.addTiddler(draftFields({ ...draft, description: "Theirs" }));
    else wiki.deleteTiddler(draftFields(draft).title);
    await user.click(screen.getByRole("button", { name: "All plugins" }));
    expect(versions(store)).toEqual({ ...(how === "changed" && { Diary: "Theirs" }), [copy]: "Mine" });
  });

  it("writes that second draft once when the app leaves or the page closes during a conflict", async () => {
    for (const event of [SAVE_NOW_EVENT, "pagehide"]) {
      const { wiki, user, draft, store, edit } = await open();
      const written: string[] = [];
      store.write = async ({ name }) => void written.push(name);
      await edit();
      await user.type(description(), "Mine");
      wiki.addTiddler(draftFields({ ...draft, description: "Theirs" }));
      window.dispatchEvent(new Event(event));
      window.dispatchEvent(new Event("pagehide"));
      cleanup();
      expect(versions(store)).toEqual({ Diary: "Theirs", [copy]: "Mine" });
      expect(written).toEqual(event === "pagehide" ? [copy] : []);
    }
  });

  it("does not bring back a plugin that another window deleted", async () => {
    const { wiki, user, draft, saved, edit, pause } = await open();
    await edit();
    wiki.deleteTiddler(draftFields(draft).title);
    await user.type(description(), "x");
    await pause();
    expect(saved()).toBeUndefined();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(saved()).toBeUndefined();
  });

  it("asks before an older draft replaces a version that was installed after it", async () => {
    const newer = (draft: Draft) => buildWorkshopPack({ ...draft, description: "Newer" }, { version: "0.8.9" });
    const { user, draft, saved, edit } = await open((wiki, own) => wiki.addTiddler(newer(own)));
    await edit();
    expect(screen.getByRole("alert").textContent).toContain("Another version of this plugin was installed");
    expect(screen.getByRole("button", { name: "Update" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Use the installed version" }));
    expect(description().value).toBe("Newer");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(saved()).toMatchObject({ description: "Newer", installed: packMark(newer(draft)) });
  });

  const withCode = (own: Draft, extra: Record<string, Record<string, string>>) => {
    const pack = buildWorkshopPack(own);
    const { tiddlers } = JSON.parse(pack.text) as { tiddlers: Record<string, unknown> };
    return { ...pack, text: JSON.stringify({ tiddlers: { ...tiddlers, ...extra } }) };
  };
  const hidden = {
    "$:/plugins/user/diary/helper.js": { type: "application/javascript", "module-type": "startup", text: "" },
    "$:/plugins/user/diary/readme": { "module-type": "startup", text: "" },
    "$:/core/ui/PageTemplate": { text: "" },
  };
  const titlesIn = (wiki: ReturnType<typeof wikiOf>["wiki"]) =>
    Object.keys(JSON.parse(wiki.getTiddler("$:/plugins/user/diary")!.fields.text).tiddlers);
  const turnOn = () => screen.getByRole("button", { name: "Turn on" });

  it("lists code the editor does not show, and removes it before Turn on", async () => {
    const { wiki, user, edit } = await open((own, made) => own.addTiddler(withCode(made, hidden)));
    await edit();
    const notice = screen.getByRole("alert").textContent;
    expect(notice).toContain("code that the editor does not show: readme, helper.js, $:/core/ui/PageTemplate.");
    await user.click(screen.getByRole("button", { name: "Remove it" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(titlesIn(wiki).filter((title) => title in hidden)).toEqual([]);
    expect(turnOn()).toBeTruthy();
  });

  it("asks once about code the user keeps, and again when it changes", async () => {
    localStorage.clear();
    const { wiki, user, draft, edit, paint } = await open((own, made) => own.addTiddler(withCode(made, hidden)));
    await edit();
    await user.click(screen.getByRole("button", { name: "Keep it" }));
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(screen.getByRole("button", { name: "All plugins" }));
    await edit();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(titlesIn(wiki)).toContain("$:/plugins/user/diary/helper.js");
    wiki.addTiddler(withCode(draft, { "$:/plugins/user/diary/other.js": { text: "" } }));
    paint();
    expect(screen.getByRole("alert").textContent).toContain("does not show: other.js.");
  });

  it("does not list what the workshop writes itself", async () => {
    const assets = [{ name: "a.css", type: "text/css", text: "p {}" }];
    const { edit } = await open((own, made) => {
      own.addTiddler(draftFields({ ...made, assets }));
      own.addTiddler(buildWorkshopPack({ ...made, assets }));
    });
    await edit();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not take the version put back after a declined update for someone else's", async () => {
    const { wiki } = wikiOf();
    const draft = newDraft(wiki, "Diary");
    const old = buildWorkshopPack(draft);
    wiki.addTiddler(old);
    wiki.addTiddler(draftFields({ ...draft, description: "Two", installed: packMark(old) }));
    const bridge = {
      tw_put_tiddler: async (_title: string, fields: Record<string, string>) => wiki.addTiddler(fields),
    };
    const store = wikiStore(wiki, { __TW_TAURI_BRIDGE__: bridge, __TIDDLY_BOOT_PLUGINS__: [old] }, () => {});
    const user = userEvent.setup();
    const first = render(<WorkshopPage store={store} />);
    await user.click(screen.getByRole("button", { name: "Edit Diary" }));
    const source = screen.getByLabelText<HTMLIFrameElement>("Plugin preview").contentWindow!;
    const post = vi.spyOn(source, "postMessage").mockImplementation(() => {});
    const answerForTheFrameThatDoesNotRunHere = (data: object) =>
      act(
        () =>
          void window.dispatchEvent(
            new CustomEvent("tiddly:sandbox-message", {
              detail: { source, data },
            }),
          ),
      );
    answerForTheFrameThatDoesNotRunHere({ type: "tiddly:workshop-ready" });
    await vi.waitFor(() => expect(post).toHaveBeenCalled());
    answerForTheFrameThatDoesNotRunHere({ type: "tiddly:workshop-rendered", run: 1 });
    await user.click(screen.getByRole("button", { name: "Update" }));
    first.unmount();
    const putOldPackBackAsTheShellDoesOnNotNow = () => wiki.addTiddler(old);
    putOldPackBackAsTheShellDoesOnNotNow();
    render(<WorkshopPage store={store} />);
    expect(screen.getByText("Needs update")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Edit Diary" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/Diary is on\./)).toBeNull();
    sessionStorage.clear();
  });

  it("waits until the wiki has loaded, because a draft can come after its plugin", async () => {
    const { setLoading, paint } = await open();
    setLoading(true);
    paint();
    expect(screen.getByRole("status").textContent).toBe("Loading your plugins…");
    expect(screen.queryByRole("button")).toBeNull();
    setLoading(false);
    expect(await screen.findByRole("button", { name: "Edit Diary" })).toBeTruthy();
  });

  it("comes back to a plugin that was just turned on, and says so once", async () => {
    const { wiki } = wikiOf();
    const draft = newDraft(wiki, "Diary");
    const pack = buildWorkshopPack(draft);
    sessionStorage.setItem("tiddly.workshop.turned-on", `diary ${packMark(pack)}`);
    wiki.addTiddler(draftFields(draft));
    wiki.addTiddler(pack);
    const store = wikiStore(wiki, { __TIDDLY_BOOT_PLUGINS__: [pack] }, () => {});
    render(<WorkshopPage store={store} />);
    expect(screen.getByText(/Diary is on\./).textContent).toContain("write <$user-diary/>");
    expect(screen.getByText("On")).toBeTruthy();
    expect(store.takeTurnedOn()).toBeNull();
  });

  it("does not offer to turn on a plugin while the UI kit is off", async () => {
    const { edit } = await open((wiki) =>
      wiki.addTiddler({ title: "$:/config/Plugins/Disabled/$:/plugins/tiddly-app-ui", text: "yes" }),
    );
    await edit();
    expect(screen.getByText(/The UI kit is off/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Turn on" }).hasAttribute("disabled")).toBe(true);
  });

  it("does not say that a plugin is on while the UI kit it needs is off", async () => {
    const { wiki } = wikiOf();
    const draft = newDraft(wiki, "Diary");
    const pack = buildWorkshopPack(draft);
    wiki.addTiddler(draftFields(draft));
    wiki.addTiddler(pack);
    wiki.addTiddler({ title: "$:/config/Plugins/Disabled/$:/plugins/tiddly-app-ui", text: "yes" });
    render(<WorkshopPage store={wikiStore(wiki, { __TIDDLY_BOOT_PLUGINS__: [pack] }, () => {})} />);
    expect(row("Diary").getByText("Needs UI kit")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "Edit Diary" }));
    expect(screen.getByText(/The UI kit is off/)).toBeTruthy();
    expect(screen.queryByText("On")).toBeNull();
    expect(screen.queryByRole("button", { name: /Turn on|Update/ })).toBeNull();
  });

  it("takes what a deleted plugin added out of the wiki at once", async () => {
    const { wiki, draft, store } = await open((own, made) => own.addTiddler(buildWorkshopPack(made)));
    const calls: unknown[] = [];
    const title = buildWorkshopPack(draft).title;
    const approval = "$:/config/Tiddly/PluginApprovals/1a2b/$:/plugins/user/";
    for (const slug of ["diary", "other"]) wiki.addTiddler({ title: approval + slug, text: "v1" });
    Object.assign(wiki, {
      getPluginInfo: () => ({ tiddlers: { [`${title}/nav`]: {} } }),
      unregisterPluginTiddlers: (_type: null, titles: string[]) => calls.push(["unregister", titles]),
      unpackPluginTiddlers: () => calls.push(["unpack"]),
      enqueueTiddlerEvent: (changed: string) => calls.push(["changed", changed]),
    });
    store.remove(draft);
    expect(calls).toEqual([["unregister", [title]], ["unpack"], ["changed", `${title}/nav`]]);
    expect(wiki.allTitles()).toEqual([`${approval}other`]);
  });

  it("leaves a plugin that the workshop did not make, under the same tag", async () => {
    let title = "";
    const { wiki, user, draft } = await open((own, made) => {
      title = buildWorkshopPack(made).title;
      own.addTiddler({ title, name: "Books I lent", text: JSON.stringify({ tiddlers: { [`${title}/lent.js`]: {} } }) });
    });
    await user.click(screen.getByRole("button", { name: "Edit Diary" }));
    expect(screen.getByText(/“Books I lent” is another plugin with the tag <\$user-diary\/>/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Update" }).hasAttribute("disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: "Remove it" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "All plugins" }));
    await user.click(screen.getByRole("button", { name: "Delete Diary" }));
    const dialog = within(screen.getByRole("dialog", { name: "Delete Diary?" }));
    expect(dialog.getByText(/“Books I lent” is another plugin with the same tag, and it stays/)).toBeTruthy();
    await user.click(dialog.getByRole("button", { name: "Delete draft" }));
    expect(wiki.allTitles()).toEqual([title]);
    expect(wiki.getTiddler(draftFields(draft).title)).toBeUndefined();
  });

  it("deletes notes saved over the plugin's own tiddlers, and no other note", async () => {
    const { wiki, draft, store } = await open((own, made) => own.addTiddler(buildWorkshopPack(made)));
    const pack = "$:/plugins/user/diary";
    const kept = [`${pack}/data`, "$:/plugins/user/diary-2/page", "My diary"];
    for (const title of [`${pack}/page`, ...kept]) wiki.addTiddler({ title, text: "mine" });
    await store.remove(draft);
    expect(wiki.allTitles()).toEqual(kept);
  });

  it("restarts the wiki after a running plugin's deletion is saved, and only then", async () => {
    const { wiki } = wikiOf();
    const [running, idle] = ["Clock", "Maps"].map((name) => newDraft(wiki, name));
    const packs = [running, idle].map((plugin) => buildWorkshopPack(plugin));
    for (const fields of [...packs, draftFields(running), draftFields(idle)]) wiki.addTiddler(fields);
    const log: string[] = [];
    const waitForSaves = async (change: () => Promise<unknown>) => {
      log.push(`saved without ${wiki.getTiddler(packs[0].title) ? "nothing" : "Clock"}`);
      return change();
    };
    vi.stubGlobal("__TIDDLY_LEAVE_WIKI__", waitForSaves);
    const post = vi.spyOn(window, "postMessage").mockImplementation((message) => void log.push(message.type));
    const store = wikiStore(wiki, { __TIDDLY_BOOT_PLUGINS__: [packs[0]] }, () => {});
    await store.remove(idle);
    expect(log).toEqual([]);
    await store.remove(running);
    expect(log).toEqual(["saved without Clock", "tiddly:restart-wiki"]);
    expect([takeDeleted(), takeDeleted()]).toEqual([true, false]);
    post.mockRestore();
    vi.unstubAllGlobals();
  });

  it("lists a plugin whose name was emptied, and asks for a tag when a name gives none", async () => {
    const { user } = await open((wiki, own) => wiki.addTiddler(draftFields({ ...own, name: " " })));
    expect(screen.getByText("Untitled plugin")).toBeTruthy();
    await user.type(screen.getByLabelText("New plugin"), "読書");
    await user.type(screen.getByLabelText(/Latin letters/), "Reading");
    await user.click(screen.getByRole("button", { name: "Create plugin" }));
    await user.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.getByText("<$user-reading/>")).toBeTruthy();
  });

  it("says why a name kept for the built-in plugins cannot be used", async () => {
    const { user, store } = await open();
    const before = store.drafts().length;
    await user.type(screen.getByLabelText("New plugin"), "Tiddly App Notes");
    await user.click(screen.getByRole("button", { name: "Create plugin" }));
    expect(screen.getByRole("alert").textContent).toMatch(/reserved/);
    expect(store.drafts()).toHaveLength(before);
  });
});

describe("a large installed plugin with hidden code", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  const title = "$:/plugins/user/diary/helper.js";
  const withHidden = (own: Draft, text: string) => {
    const pack = buildWorkshopPack(own);
    const { tiddlers } = JSON.parse(pack.text) as { tiddlers: Record<string, unknown> };
    const helper = { type: "application/javascript", "module-type": "startup", text };
    return { ...pack, text: JSON.stringify({ tiddlers: { ...tiddlers, [title]: helper } }) };
  };
  const open = async (size: number, override: Partial<ReturnType<typeof wikiStore>> = {}) => {
    const { wiki } = wikiOf();
    const draft = newDraft(wiki, "Diary");
    wiki.addTiddler(draftFields(draft));
    wiki.addTiddler(withHidden(draft, "a".repeat(size)));
    const newStore = () => ({ ...wikiStore(wiki, {}, () => {}), ...override });
    const store = newStore();
    const view = render(<WorkshopPage store={store} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Edit Diary" }));
    await user.click(screen.getByRole("button", { name: "Settings" }));
    return { wiki, draft, user, paint: () => act(() => view.rerender(<WorkshopPage store={newStore()} />)) };
  };

  const withoutTheReadsOfDraftsTs = { status: () => "edited" as const, other: () => null };
  const isLarge = (text: unknown) => String(text).length > 100_000;

  it("does not read or write the hidden code again for a keystroke", async () => {
    const { user } = await open(200_000, withoutTheReadsOfDraftsTs);
    expect(screen.getByRole("alert").textContent).toContain("does not show: helper.js.");
    const parse = vi.spyOn(JSON, "parse");
    const stringify = vi.spyOn(JSON, "stringify");
    await user.type(screen.getByLabelText("Description"), "Mine");
    expect(parse.mock.calls.filter(([text]) => isLarge(text)).length).toBe(0);
    expect(stringify.mock.results.filter(({ value }) => isLarge(value)).length).toBe(0);
  });

  it("does not read the hidden code again when the wiki repaints the page", async () => {
    const { paint } = await open(300_000, withoutTheReadsOfDraftsTs);
    const parse = vi.spyOn(JSON, "parse");
    const digest = vi.spyOn(
      (globalThis as unknown as { $tw: { utils: { sha256: () => string } } }).$tw.utils,
      "sha256",
    );
    paint();
    paint();
    expect(screen.getByRole("alert").textContent).toContain("does not show: helper.js.");
    expect(digest).not.toHaveBeenCalled();
    expect(parse.mock.calls.filter(([text]) => isLarge(text)).length).toBe(0);
  });

  it("keeps several megabytes of hidden code by a short mark, and asks again when it changes", async () => {
    const { wiki, draft, user, paint } = await open(6_000_000);
    await user.click(screen.getByRole("button", { name: "Keep it" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(localStorage.getItem("tiddly.workshop.kept:diary")!.length).toBeLessThan(100);
    wiki.addTiddler(withHidden(draft, "b".repeat(6_000_000)));
    paint();
    expect(screen.getByRole("alert").textContent).toContain("does not show: helper.js.");
  });

  it("goes on when the browser cannot store the choice", async () => {
    const { user, paint } = await open(10);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    await user.click(screen.getByRole("button", { name: "Keep it" }));
    paint();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("typing with large files", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const countLargeJson = () => {
    const isLarge = (text: unknown) => String(text).length > 100_000;
    const parse = vi.spyOn(JSON, "parse");
    const stringify = vi.spyOn(JSON, "stringify");
    return () => ({
      parses: parse.mock.calls.filter(([text]) => isLarge(text)).length,
      stringifies: stringify.mock.results.filter(({ value }) => isLarge(value)).length,
    });
  };

  it("does not read or write the files again for a keystroke", async () => {
    const { wiki } = wikiOf();
    const assets = [{ name: "a.txt", type: "text/plain", text: "a".repeat(200_000) }];
    const draft = { ...newDraft(wiki, "Diary"), assets };
    const pack = buildWorkshopPack(draft);
    wiki.addTiddler(pack);
    wiki.addTiddler(draftFields({ ...draft, installed: packMark(pack) }));
    render(<WorkshopPage store={wikiStore(wiki, {}, () => {})} />);
    const user = userEvent.setup();

    let counted = countLargeJson();
    await user.type(screen.getByLabelText("New plugin"), "Maps");
    expect(counted()).toEqual({ parses: 0, stringifies: 0 });
    vi.restoreAllMocks();

    await user.click(screen.getByRole("button", { name: "Edit Diary" }));
    await user.click(screen.getByRole("button", { name: "Settings" }));
    counted = countLargeJson();
    await user.type(screen.getByLabelText("Description"), "Mine");
    expect(counted()).toEqual({ parses: 0, stringifies: 0 });
    expect(screen.getByRole("button", { name: "Update" })).toBeTruthy();
  });
});
