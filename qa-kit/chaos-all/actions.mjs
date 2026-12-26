// Real user actions per plugin. Each action returns what it was allowed to change (see invariants.mjs),
// or { skip: "reason" }. All parameters come from ctx.rand (seeded).
export const rng = (seed) => () => { // mulberry32
  let t = (seed = (seed + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const WORDS = ["alpha", "brook", "cedar", "delta", "ember", "fjord", "grove", "harbor", "iris", "juniper", "kelp", "lumen"];
const V = "$:/plugins/tiddly-";
export const VIEWS = {
  home: "$:/plugins/tiddly-home/ui/HomeView", inbox: V + "inbox/ui/InboxView", journal: V + "journal/ui/JournalView",
  all: V + "all/ui/AllView", calendar: V + "calendar/ui/CalendarView", zettelkasten: V + "zettelkasten/ui/ZettelkastenView",
  trash: V + "trash/ui/TrashView", reminders: V + "reminders/ui/RemindersView", graph: V + "graph/ui/GraphView",
};
const STORE_REM = V + "reminders/Store", STORE_TRASH = "$:/TiddlyTrash";

export const context = (bed, seed) => {
  const rand = rng(seed);
  const c = {
    bed, rand,
    get p() { return bed.page; },
    get f() { return bed.frame; },
    int: (n) => Math.floor(rand() * n),
    pick: (a) => a[Math.floor(rand() * a.length)],
    word: () => `${c.pick(WORDS)}${c.int(1000)}`,
    wait: (ms = 350) => bed.page.waitForTimeout(ms),
    tw: (fn, arg) => c.f.evaluate(fn, arg),
    filter: (filter) => c.tw((x) => $tw.wiki.filterTiddlers(x), filter),
    fields: (title) => c.tw((t) => $tw.wiki.getTiddler(t)?.getFieldStrings() ?? null, title),
    store: async (title) => JSON.parse((await c.fields(title))?.text || '{"items":{}}').items,
    /** Ordinary notes (no system, no pdf, no drawing, no outline bullets). */
    notes: (extra = "") => c.filter(`[all[tiddlers]!is[system]!has[draft.of]!type[application/pdf]!type[application/vnd.excalidraw+json]${extra}sort[title]] -[[Outline note]] -[[Embeds note]] -[[first bullet]] -[[second bullet]] -[[third bullet]]`),
    /** Puts a page on top of the story, running the same navigation hooks as a link. */
    async goto(title, { alone = false } = {}) {
      await c.tw(([title, alone]) => {
        const to = $tw.hooks.invokeHook("th-navigating", { navigateTo: title }).navigateTo;
        const rest = alone ? [] : $tw.wiki.getTiddlerList("$:/StoryList").filter((t) => t !== to);
        $tw.wiki.addTiddler({ title: "$:/StoryList", list: [to, ...rest].slice(0, 3) });
      }, [title, alone]);
      await c.wait(600);
    },
    frameOf: (title) => c.f.locator(`.tc-tiddler-frame[data-tiddler-title=${JSON.stringify(title)}]`),
    async click(locator) { await locator.first().click(); await c.wait(); },
    button: (name, scope) => (scope ?? c.f).getByRole("button", { name, exact: typeof name === "string" }),
    /** An entry of the note's More menu. */
    async more(title, name) {
      await c.click(c.frameOf(title).getByRole("button", { name: "more", exact: true }));
      const menu = c.f.locator(".tiddly-note-menu");
      await c.click(menu.getByRole("button", { name, exact: true }).or(menu.getByRole("menuitem", { name, exact: true })));
    },
    async confirm(name) { await c.click(c.f.locator("[role=alertdialog],[role=dialog]").last().getByRole("button", { name })); },
    /** Clicks at the end of the note's body and leaves the caret there. */
    async caretToEnd(scope) {
      const editor = scope.locator(".ProseMirror").first();
      await editor.locator(":scope > p, :scope > h1, :scope > h2, :scope > h3").last().click().catch(() => editor.click());
      await c.p.keyboard.press("Control+End");
      await c.p.keyboard.press("End");
      return editor;
    },
  };
  return c;
};

const change = (map) => ({ change: map });
/** A nested tag "a/b/c" is listed as "› c". */
const tagOption = (c, tag) => c.f.locator("[cmdk-item]").filter({ hasText: new RegExp(`^[\\s›]*${tag.split("/").pop().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) });
const typed = (title, ...words) => ({ change: { [title]: ["text", "created"] }, typed: { [title]: words } });
const skip = (why) => ({ skip: why });
const some = async (c, extra) => { const n = await c.notes(extra); return n.length ? c.pick(n) : null; };
const TEXTY = "!type[text/x-markdown]!tag[CalendarEvent]";

const typeAtEnd = async (c, title) => {
  await c.goto(title);
  const w = c.word();
  await c.caretToEnd(c.frameOf(title));
  await c.p.keyboard.press("Enter");
  await c.p.keyboard.type(w, { delay: 5 });
  await c.wait(900);
  return w;
};

export const ACTIONS = {
  "tiddly-editor": {
    async type(c) { const t = await some(c, TEXTY); if (!t) return skip("no note"); return typed(t, await typeAtEnd(c, t)); },
    async nestList(c) {
      await c.goto("List note"); if (!(await c.fields("List note"))) return skip("gone");
      await c.click(c.frameOf("List note").locator(".ProseMirror li p").first());
      await c.p.keyboard.press("End"); await c.p.keyboard.press("Enter");
      const w = c.word(); await c.p.keyboard.type(w);
      await c.p.keyboard.press(c.pick(["Tab", "Shift+Tab"])); await c.wait(900);
      return typed("List note", w);
    },
    async toggleTask(c) {
      if (!(await c.fields("Markdown note"))) return skip("gone");
      await c.goto("Markdown note");
      await c.click(c.frameOf("Markdown note").getByRole("checkbox").nth(c.int(2))); await c.wait(600);
      return change({ "Markdown note": ["text"] });
    },
    async rename(c) {
      const t = await some(c, TEXTY + "!prefix[20]"); if (!t) return skip("no note");
      await c.goto(t);
      const to = `${t} ${c.word()}`;
      await c.click(c.frameOf(t).getByRole("textbox", { name: "Title" }));
      await c.p.keyboard.press("End"); await c.p.keyboard.type(to.slice(t.length)); await c.p.keyboard.press("Enter"); await c.wait(900);
      return { rename: [t, to] };
    },
    async typeThenUndo(c) {
      const t = await some(c, TEXTY); if (!t) return skip("no note");
      await c.goto(t);
      await c.caretToEnd(c.frameOf(t));
      await c.p.keyboard.type(c.word()); await c.p.keyboard.press("Control+z"); await c.wait(900);
      return change({ [t]: ["text"] });
    },
    async slashHeading(c) {
      const t = await some(c, TEXTY); if (!t) return skip("no note");
      await c.goto(t);
      await c.caretToEnd(c.frameOf(t)); await c.p.keyboard.press("Enter");
      await c.p.keyboard.type("## "); const w = c.word(); await c.p.keyboard.type(w); await c.wait(900);
      return typed(t, w);
    },
    async divider(c) {
      const t = await some(c, TEXTY); if (!t) return skip("no note");
      await c.goto(t);
      await c.caretToEnd(c.frameOf(t)); await c.p.keyboard.press("Enter");
      await c.p.keyboard.type("---"); const w = c.word(); await c.p.keyboard.type(w); await c.wait(900);
      return typed(t, w);
    },
  },

  "tiddly-bullets": Object.fromEntries(Object.entries({
    add: async (c, row) => { await row.click(); await c.p.keyboard.press("End"); await c.p.keyboard.press("Enter"); await c.p.keyboard.type(c.word()); await c.p.keyboard.press("Enter"); },
    indent: async (c, row) => { await row.click(); await c.p.keyboard.press("Tab"); },
    outdent: async (c, row) => { await row.click(); await c.p.keyboard.press("Shift+Tab"); },
    move: async (c, row) => { await row.click(); await c.p.keyboard.press(c.pick(["Alt+ArrowUp", "Alt+ArrowDown"])); },
    rename: async (c, row) => { await row.click(); await c.p.keyboard.press("End"); await c.p.keyboard.type(` ${c.word()}`); await c.p.keyboard.press("Tab"); },
    toggleDone: async (c, row, box) => { await box.getByRole("checkbox").click(); },
    removeEmpty: async (c, row) => { await row.click(); await c.p.keyboard.press("End"); await c.p.keyboard.press("Enter"); await c.wait(); await c.p.keyboard.press("Backspace"); },
  }).map(([name, run]) => [name, async (c) => {
    if (!(await c.fields("Outline note"))) return skip("gone");
    await c.goto("Outline note");
    const rows = c.frameOf("Outline note").locator("[data-bullet-row]");
    const n = await rows.count();
    if (!n) return skip("no bullets");
    const box = rows.nth(c.int(n));
    await run(c, box.locator("input[data-bullet-id]"), box);
    await c.click(c.frameOf("Outline note").locator(".tc-titlebar"));
    await c.wait(700);
    return { bullets: true };
  }])),

  "tiddly-tag-editor": Object.fromEntries(Object.entries({
    addNew: async (c) => { const w = `tag ${c.word()}`; await c.p.keyboard.type(w); await c.p.keyboard.press("Enter"); return { add: [w] }; },
    addExisting: async (c, have) => { const o = (await c.filter("[tags[]!prefix[$:/]]")).filter((t) => !have.includes(t)); if (!o.length) return null; const w = c.pick(o); await c.click(tagOption(c, w)); return { add: [w] }; },
    remove: async (c, have) => { if (!have.length) return null; const w = c.pick(have); await c.click(tagOption(c, w)); return { remove: [w] }; },
    swap: async (c, have) => { if (!have.length) return null; const w = c.pick(have), to = c.word(); await c.click(tagOption(c, w)); await c.click(c.f.locator("[cmdk-input]")); await c.p.keyboard.type(to); await c.p.keyboard.press("Enter"); return { add: [to], remove: [w] }; },
    discard: async (c) => { await c.p.keyboard.type(c.word()); await c.p.keyboard.press("Enter"); return { discard: true }; },
  }).map(([name, run]) => [name, async (c) => {
    const t = await some(c, TEXTY + "!prefix[20]"); if (!t) return skip("no note");
    await c.goto(t);
    const have = await c.tw((t) => $tw.utils.parseStringArray($tw.wiki.getTiddler(t).getFieldString("tags")) ?? [], t);
    await c.more(t, "Edit this tiddler");
    await c.click(c.f.locator("button:has(svg.lucide-chevrons-up-down)"));
    const did = await run(c, have);
    await c.p.keyboard.press("Escape"); await c.wait();
    await c.click(c.button(!did || did.discard ? /Discard changes/ : /Confirm changes/));
    if (!did || did.discard) { await c.f.locator("[role=alertdialog]").getByRole("button", { name: /Discard|OK/ }).click({ timeout: 800 }).catch(() => {}); return change({}); }
    const want = [...have.filter((x) => !did.remove?.includes(x)), ...(did.add ?? [])].sort();
    return {
      change: { [t]: ["tags", "text"] },
      expect: async () => { const got = (await c.tw((t) => $tw.wiki.getTiddler(t)?.fields.tags ?? [], t)).slice().sort(); return String(got) === String(want) ? undefined : `tags of ${t}: wanted ${want} got ${got}`; },
    };
  }])),

  // tiddly-ui is a library with no screen of its own: these mount its widget() and use the shared primitives.
  "tiddly-ui": {
    async kitMountRefreshUnmount(c) {
      const bad = await c.tw(async () => {
        const kit = $tw.modules.execute("$:/plugins/tiddly-ui/kit.js");
        if (typeof kit.widget !== "function") return "kit.widget missing: " + Object.keys(kit);
        const Base = $tw.modules.execute("$:/core/modules/widgets/widget.js").widget;
        const W = kit.widget(Base, () => null);
        const w = new W({ type: "widget", attributes: {}, children: [] }, { wiki: $tw.wiki, document });
        const div = document.createElement("div");
        w.render(div, null); await new Promise((r) => setTimeout(r, 50)); w.refresh({ "Plain note": {} }); w.destroy?.(); w.onDestroy?.();
      });
      return { expect: async () => bad };
    },
    async newMenuEscape(c) { await c.click(c.button("New…")); await c.p.keyboard.press("Escape"); await c.wait(); return {}; },
    async themeTwice(c) { for (let i = 0; i < 2; i++) await c.click(c.button(/Switch to (dark|light)/)); return { change: {} , systemOk: /theme|palette/i }; },
    async sidebarTags(c) { const b = c.button(/^Tags$/); await c.click(b); await c.click(b); return {}; },
    async resize(c) { await c.p.setViewportSize({ width: c.pick([900, 1024]), height: 700 }); await c.wait(); await c.p.setViewportSize({ width: 1280, height: 800 }); await c.wait(); return {}; },
  },

  "tiddly-calendar": {
    async newEvent(c) {
      await c.goto(VIEWS.calendar);
      await c.click(c.button("New event"));
      const w = `Event ${c.word()}`;
      const d = c.f.locator("[role=dialog]");
      await d.getByPlaceholder("Team sync").fill(w);
      await c.click(d.getByRole("button", { name: "Create" }));
      return { create: [w], expect: async () => ((await c.fields(w))?.["calendar-start"] ? undefined : `${w} has no calendar-start`) };
    },
    async editLocation(c) {
      const e = await c.filter("[tag[CalendarEvent]!has[draft.of]]"); if (!e.length) return skip("no event");
      const t = c.pick(e); await c.goto(VIEWS.calendar);
      const card = c.f.getByRole("button", { name: t, exact: true });
      if (!(await card.count())) return skip("event not listed");
      await c.click(card);
      const w = c.word(), d = c.f.locator("[role=dialog]");
      await d.getByPlaceholder("Optional").first().fill(w);
      await c.click(d.getByRole("button", { name: "Save" }));
      return { change: { [t]: ["calendar-location", "text", "calendar-start", "calendar-end", "calendar-uid", "type"] }, keepText: [t], expect: async () => ((await c.fields(t))?.["calendar-location"] === w ? undefined : `location of ${t} not saved`) };
    },
    async deleteEvent(c) {
      const e = await c.filter("[tag[CalendarEvent]!has[draft.of]]"); if (!e.length) return skip("no event");
      const t = c.pick(e); await c.goto(VIEWS.calendar);
      const card = c.f.getByRole("button", { name: t, exact: true });
      if (!(await card.count())) return skip("event not listed");
      await c.click(card);
      await c.click(c.f.locator("[role=dialog]").getByRole("button", { name: "Delete" }));
      await c.f.locator("[role=alertdialog]").getByRole("button", { name: /Delete/ }).click({ timeout: 800 }).catch(() => {});
      return { del: [t] };
    },
    async reminderDone(c) {
      await c.goto(VIEWS.calendar);
      const box = c.f.getByRole("checkbox", { name: /Mark reminder done:/ });
      const n = await box.count(); if (!n) return skip("no reminder");
      await c.click(box.nth(c.int(n)));
      return { reminders: { change: 1 } };
    },
    async listTabs(c) {
      await c.goto(VIEWS.calendar);
      for (const n of [/^Reminders$/, /^Events$/]) { const t = c.f.locator(".tc-story-river").getByRole("button", { name: n }).or(c.f.locator(".tc-story-river").getByRole("tab", { name: n })); if (await t.count()) await c.click(t); }
      return {};
    },
    async newThenCancel(c) {
      await c.goto(VIEWS.calendar); await c.click(c.button("New event"));
      await c.f.locator("[role=dialog]").getByPlaceholder("Team sync").fill(c.word());
      await c.p.keyboard.press("Escape"); await c.wait();
      return {};
    },
  },

  "tiddly-reminders": {
    async add(c) {
      await c.goto(VIEWS.reminders);
      const w = c.word();
      await c.f.getByPlaceholder(/Remind me to/).first().fill(`remind ${w}`);
      await c.click(c.button(c.pick(["Later today", "Tomorrow morning", "Next week", "Every day", "Every week"])));
      return { reminders: { add: 1 } };
    },
    async addTwo(c) {
      await c.goto(VIEWS.reminders);
      const box = c.f.getByPlaceholder(/Remind me to/).first();
      await box.fill(`${c.word()}\n${c.word()}`); await box.press("Enter"); await c.wait();
      await c.click(c.button("Create 2 reminders"));
      return { reminders: { add: 2 } };
    },
    async done(c) {
      await c.goto(VIEWS.reminders);
      const box = c.f.getByRole("checkbox", { name: "Mark reminder done", exact: true });
      const n = await box.count(); if (!n) return skip("none");
      await c.click(box.nth(c.int(n)));
      return { reminders: { change: 1 } };
    },
    async restore(c) {
      await c.goto(VIEWS.reminders);
      const show = c.button(/Show completed/);
      if (await show.count()) await c.click(show);
      const box = c.f.getByRole("checkbox", { name: "Restore reminder", exact: true });
      if (!(await box.count())) {
        const open = c.f.getByRole("checkbox", { name: "Mark reminder done", exact: true });
        if (!(await open.count())) return skip("none");
        await c.click(open); // recurring ones never complete, so this may still find none
        if (await c.button(/Show completed/).count()) await c.click(c.button(/Show completed/));
        if (!(await box.count())) return { reminders: { change: 1 } };
        await c.click(box);
        return {}; // done then restored leaves a once-reminder as it was
      }
      await c.click(box);
      return { reminders: { change: 1 } };
    },
    async snooze(c) { // there is no snooze button: edit and pick a later preset
      await c.goto(VIEWS.reminders);
      const edit = c.f.locator(".tiddly-reminders-manager").getByRole("button", { name: "Edit" });
      const n = await edit.count(); if (!n) return skip("none");
      await c.click(edit.nth(c.int(n)));
      const d = c.f.locator("[role=dialog]");
      await c.click(d.getByRole("button", { name: c.pick(["Tomorrow morning", "Next week"]) }));
      await c.click(d.getByRole("button", { name: "Save" }));
      return { reminders: { change: 1 } };
    },
    async dismiss(c) {
      await c.goto(VIEWS.reminders);
      const del = c.f.locator(".tiddly-reminders-manager").getByRole("button", { name: "Delete" });
      const n = await del.count(); if (!n) return skip("none");
      await c.click(del.nth(c.int(n)));
      return { reminders: { remove: 1 } };
    },
    async fromNote(c) {
      const t = await some(c); if (!t) return skip("no note");
      await c.goto(t); await c.more(t, "Remind me about this");
      return { reminders: { add: 1 } };
    },
  },

  "tiddly-journal": {
    async typeToday(c) { return journalType(c, 0); },
    async typeYesterday(c) { return journalType(c, -1); },
    async typeMissedDay(c) { return journalType(c, -2 - c.int(3)); },
    async openEntryNote(c) {
      await c.goto(VIEWS.journal);
      const b = c.button(/^Open the note /); if (!(await b.count())) return skip("no entry");
      await c.click(b); return {};
    },
    async newFromMenu(c) {
      await c.click(c.button("New…")); await c.click(c.f.getByRole("menuitem", { name: /Journal/ }));
      const w = c.word(); await c.wait(500);
      const t = dayKey(0);
      await c.caretToEnd(c.frameOf(t).or(c.f.locator(`section[data-day="${t}"]`))); await c.p.keyboard.type(` ${w}`); await c.wait(900);
      return typed(t, w);
    },
    async journalHere(c) {
      const t = await some(c); if (!t) return skip("no note");
      await c.goto(t); await c.more(t, "new journal here");
      await c.click(c.button(/Discard changes/));
      await c.f.locator("[role=alertdialog]").getByRole("button", { name: /Discard|OK/ }).click({ timeout: 800 }).catch(() => {});
      return {};
    },
  },

  "tiddly-inbox": {
    async done(c) { return inboxRow(c, "Done", (t) => ({ change: { [t]: ["tag", "inbox-snooze-until"] } })); },
    async snooze(c) { return inboxRow(c, "Snooze", (t) => ({ change: { [t]: ["tag", "inbox-snooze-until"] } })); },
    async trash(c) { return inboxRow(c, "Trash", (t) => ({ del: [t], trash: { add: [t] } })); },
    async tags(c) {
      return inboxRow(c, "Tags", async (t) => {
        const pop = c.f.locator(".tiddly-inbox-tag-popover");
        const boxes = pop.getByRole("checkbox");
        await boxes.nth(c.int(await boxes.count())).click();
        await c.click(pop.getByRole("button", { name: c.rand() < 0.8 ? "Save tags" : "Cancel" }));
        return { change: { [t]: ["tag"] } };
      });
    },
    async snoozedTab(c) { await c.goto(VIEWS.inbox); await c.click(c.f.getByRole("tab", { name: "Snoozed" })); await c.click(c.f.getByRole("tab", { name: "Inbox" })); return {}; },
    async doneFromNote(c) { const t = await some(c); if (!t) return skip("no note"); await c.goto(t); await c.more(t, "Mark done"); return change({ [t]: ["tag", "inbox-snooze-until"] }); },
    async snoozeFromNote(c) { const t = await some(c); if (!t) return skip("no note"); await c.goto(t); await c.more(t, "Snooze note"); return change({ [t]: ["tag", "inbox-snooze-until"] }); },
  },

  "tiddly-dashboard": {
    async create(c) {
      await c.click(c.button("New…")); await c.click(c.f.getByRole("menuitem", { name: /Dashboard/ })); await c.wait(600);
      return { create: [/^New dashboard/] };
    },
    async pin(c) {
      await c.goto(VIEWS.home);
      const b = c.button(/^(Pin note to top of Home|Unpin note)$/); const n = await b.count(); if (!n) return skip("no cards");
      const i = c.int(Math.min(n, 6));
      await c.click(b.nth(i));
      return { anyField: ["pinned"] };
    },
    async openCard(c) {
      await c.goto(VIEWS.home);
      const b = c.f.locator(".tc-story-river").getByRole("button", { name: /^(Plain note|List note|Tagged note|Embeds note)$/ });
      if (!(await b.count())) return skip("no card");
      await c.click(b); return {};
    },
    async moveTile(c) { return tiles(c, async () => { const h = c.button(/^Move .* Use the arrow keys/); if (!(await h.count())) return; await h.nth(c.int(await h.count())).focus(); await c.p.keyboard.press(c.pick(["ArrowUp", "ArrowDown", "ArrowRight", "ArrowLeft"])); await c.wait(); }); },
    async renameTile(c) { return tiles(c, async () => { const h = c.button(/^Rename /); if (!(await h.count())) return; await c.click(h.nth(c.int(await h.count()))); await c.p.keyboard.type(c.word()); await c.p.keyboard.press("Enter"); await c.wait(); }); },
    async removeAndUndo(c) { return tiles(c, async () => { const h = c.button(/^Remove /); if (!(await h.count())) return; await c.click(h.nth(c.int(await h.count()))); await c.click(c.button("Undo")); }); },
    async resize(c) { return tiles(c, async () => { const h = c.button(/^Resize .* Use the arrow keys/); if (!(await h.count())) return; await h.first().focus(); await c.p.keyboard.press(c.pick(["ArrowRight", "ArrowDown", "Enter"])); await c.wait(); }); },
    async reset(c) {
      await c.goto(VIEWS.home); await c.click(c.button("Dashboard menu"));
      await c.click(c.f.getByRole("menuitem", { name: /Reset Home/ }));
      await c.f.locator("[role=alertdialog],[role=dialog]").last().getByRole("button", { name: /Reset/ }).click({ timeout: 1500 }).catch(() => {});
      await c.wait();
      return { systemOk: /Home/ };
    },
  },

  "tiddly-all": {
    async filter(c) { await c.goto(VIEWS.all); const i = c.f.getByLabel("Filter notes by title"); await i.fill(c.pick(["note", "zzz", "Plain", "["])); await c.wait(); await i.fill(""); return {}; },
    async openRow(c) {
      const t = await some(c, "!prefix[20]"); if (!t) return skip("no note");
      await c.goto(VIEWS.all);
      await c.click(c.f.locator(".tiddly-all-manager button").filter({ hasText: t }));
      await c.click(c.f.locator(".tiddly-all-manager").getByRole("button", { name: "Open", exact: true }));
      return {};
    },
    async tagChip(c) {
      await c.goto(VIEWS.all);
      const chip = c.f.locator(".tiddly-all-manager button").filter({ hasText: /^(work|Journal|inbox|Zettel|two words)$/ });
      const n = await chip.count(); if (!n) return skip("no chips");
      const one = chip.nth(c.int(n)); await c.click(one); await c.click(one); return {};
    },
    async previewRow(c) {
      await c.goto(VIEWS.all);
      const rows = c.f.locator(".tiddly-all-manager button").filter({ hasText: /note|Sketch|Paper|sync/ });
      const n = await rows.count(); if (!n) return skip("no rows");
      await c.click(rows.nth(c.int(n)));
      await c.goto("GettingStarted", { alone: true }); // the preview is view state: leave before the stale-view check
      await c.goto(VIEWS.all); return {};
    },
    async reopen(c) { await c.click(c.f.locator("button", { hasText: /^All$/ })); await c.goto("GettingStarted"); await c.goto(VIEWS.all); return {}; },
  },

  "tiddly-cmdk": {
    async openClose(c) { await palette(c); await c.p.keyboard.press("Escape"); await c.wait(); return {}; },
    async searchOpen(c) {
      const t = await some(c); if (!t) return skip("no note");
      await palette(c); await c.p.keyboard.type(t); await c.wait(900);
      await c.click(c.f.locator("[cmdk-item]").filter({ hasText: t }));
      return { expect: async () => ((await c.filter("[list[$:/StoryList]]")).includes(t) ? undefined : `palette did not open ${t}`) };
    },
    async runNewZettel(c) { await palette(c); await c.click(c.f.locator("[cmdk-item]").filter({ hasText: /^New zettel$/ })); return { create: [/^Untitled/] }; },
    async ctrlN(c) { await c.click(c.f.locator(".tc-story-river")); await c.p.keyboard.press("Control+n"); await c.wait(700); return { create: [/^$|^Untitled|^New/], mayCreate: true }; },
    async togglePanel(c) {
      for (let i = 0; i < 2; i++) { await palette(c); await c.click(c.f.locator("[cmdk-item]").filter({ hasText: /details panel/ })); }
      return {};
    },
    async noMatch(c) { await palette(c); await c.p.keyboard.type("[[qzx"); await c.wait(600); await c.p.keyboard.press("Enter"); await c.p.keyboard.press("Escape"); await c.wait(); return {}; },
    async arrowsEnter(c) { await palette(c); await c.p.keyboard.type("note"); await c.wait(900); for (let i = c.int(4); i >= 0; i--) await c.p.keyboard.press("ArrowDown"); await c.p.keyboard.press("Enter"); await c.wait(700); await c.p.keyboard.press("Escape"); return { mayCreate: true }; },
  },

  "tiddly-graph": {
    async open(c) { await c.goto(VIEWS.graph); await c.wait(1200); return {}; },
    async zoom(c) { await c.goto(VIEWS.graph); for (const n of ["Zoom in", "Zoom out", "Fit the whole graph"]) await c.click(c.button(n)); return {}; },
    async find(c) {
      const t = await some(c, "!prefix[20]"); if (!t) return skip("no note");
      await c.goto(VIEWS.graph);
      await c.click(c.f.getByRole("combobox", { name: "Find a note" }).or(c.f.getByRole("button", { name: "Find a note" }))); await c.p.keyboard.type(t); await c.wait(400); await c.p.keyboard.press("Enter"); await c.wait(900);
      const clear = c.button("Clear selection"); if (await clear.count()) await c.click(clear);
      return {};
    },
    async clickCanvas(c) {
      await c.goto(VIEWS.graph); await c.wait(1500);
      const box = await c.f.locator(".tc-story-river canvas").first().boundingBox().catch(() => null); if (!box) return skip("no canvas");
      for (let i = 0; i < 6; i++) await c.p.mouse.click(box.x + box.width * (0.2 + 0.6 * c.rand()), box.y + box.height * (0.2 + 0.6 * c.rand()));
      await c.wait(); await c.p.keyboard.press("Escape"); return {};
    },
    async toggles(c) { await c.goto(VIEWS.graph); for (const n of ["Show tags", "Show links"]) { const b = c.button(n); await c.click(b); await c.click(b); } return {}; },
    async sidebarButton(c) { await c.click(c.button("Graph view")); await c.wait(1000); return {}; },
  },

  "tiddly-zettelkasten": {
    async newFromView(c) { await c.goto(VIEWS.zettelkasten); await c.click(c.button(c.pick(["New Fleeting", "New Literature", "New Permanent"]))); await c.wait(500); return { create: [/^Untitled/] }; },
    async convert(c) { const t = await some(c, "!has[zettel-id]"); if (!t) return skip("all zettels"); await c.goto(t); await c.more(t, "Convert to Zettel"); return change({ [t]: ["tags", "zettel-id", "note-stage"] }); },
    async cycle(c) {
      const t = await some(c, "has[zettel-id]"); if (!t) return skip("no zettel");
      await c.goto(t); await c.click(c.f.getByRole("button", { name: "Change note stage" }).or(c.f.getByRole("button", { name: "more", exact: true })));
      const m = c.f.locator(".tiddly-note-menu").getByRole("button", { name: /note stage/i });
      if (await m.count()) await c.click(m);
      return change({ [t]: ["note-stage"] });
    },
    async rediscover(c) { await c.goto(VIEWS.zettelkasten); await c.click(c.button("Rediscover a note")); return {}; },
    async tabs(c) { await c.goto(VIEWS.zettelkasten); for (const n of [/^Fleeting/, /^Untyped/, /^All/]) await c.click(c.f.getByRole("tab", { name: n })); return {}; },
  },

  "tiddly-pdf": {
    async page(c) { if (!(await c.fields("Paper.pdf"))) return skip("gone"); await c.goto("Paper.pdf"); await c.click(c.button("Next page")); await c.click(c.button("Previous page")); return {}; },
    async zoom(c) { if (!(await c.fields("Paper.pdf"))) return skip("gone"); await c.goto("Paper.pdf"); for (const n of ["Zoom in", "Zoom out", "Fit width"]) await c.click(c.button(n)); return {}; },
    async search(c) { if (!(await c.fields("Paper.pdf"))) return skip("gone"); await c.goto("Paper.pdf"); const i = c.f.getByRole("textbox", { name: "Search in PDF" }).or(c.f.getByRole("searchbox", { name: "Search in PDF" })).first(); await i.fill(c.pick(["quick", "lazy", "zzz"])); await i.press("Enter"); await c.wait(); await i.press("Escape"); return {}; },
    async highlight(c) {
      if (!(await c.fields("Paper.pdf"))) return skip("gone"); await c.goto("Paper.pdf"); await c.wait(1200);
      const line = c.frameOf("Paper.pdf").getByText(/quick brown fox/).first();
      await line.scrollIntoViewIfNeeded(); const b = await line.boundingBox();
      await c.p.mouse.move(b.x + 2, b.y + b.height / 2); await c.p.mouse.down(); await c.p.mouse.move(b.x + b.width * (0.3 + 0.6 * c.rand()), b.y + b.height / 2, { steps: 6 }); await c.p.mouse.up(); await c.wait(500);
      await c.click(c.button(/^Highlight /));
      return { create: [/.*/], mayCreate: true, change: { "Paper.pdf": ["text", "pdf-annotations-written"] } };
    },
    async region(c) {
      if (!(await c.fields("Paper.pdf"))) return skip("gone"); await c.goto("Paper.pdf"); await c.wait(1200);
      await c.click(c.f.getByTitle(/^Drag a box/));
      const page = c.frameOf("Paper.pdf").locator('[aria-label="Page 1"]'); await page.scrollIntoViewIfNeeded(); const b = await page.boundingBox();
      await c.p.mouse.move(b.x + 40, b.y + 90); await c.p.mouse.down(); await c.p.mouse.move(b.x + 140, b.y + 150, { steps: 6 }); await c.p.mouse.up(); await c.wait(600);
      const color = c.button(/^Highlight /); if (await color.count()) await c.click(color);
      await c.p.keyboard.press("Escape"); await c.wait(600);
      return { create: [/.*/], mayCreate: true, change: { "Paper.pdf": ["text", "pdf-annotations-written"] } };
    },
    async readBeside(c) {
      if (!(await c.fields("Paper.pdf"))) return skip("gone"); await c.goto("Paper.pdf"); await c.more("Paper.pdf", "Read beside notes"); await c.wait(1200);
      const close = c.f.getByRole("button", { name: /Close (PDF|pane)/i }); if (await close.count()) await c.click(close);
      return { create: [/.*/], mayCreate: true };
    },
  },

  "tiddly-docs": {
    async openCancel(c) { const t = await some(c); if (!t) return skip("no note"); await c.goto(t); await c.more(t, "Export"); await c.p.keyboard.press("Escape"); await c.wait(); return {}; },
    async exportOne(c) {
      const t = await some(c); if (!t) return skip("no note"); await c.goto(t); await c.more(t, "Export");
      const d = c.f.locator("[role=dialog]");
      await d.getByText(c.pick(["Markdown", "TID (.tid)", "JSON", "CSV", "HTML", "Word (DOCX)"]), { exact: true }).click();
      await d.getByRole("button", { name: /^Export \d/ }).click().catch(() => {}); await c.wait(1000);
      await c.p.keyboard.press("Escape"); await c.wait();
      return {};
    },
    async preview(c) {
      const t = await some(c); if (!t) return skip("no note"); await c.goto(t); await c.more(t, "Preview"); await c.wait(900);
      await c.more(t, "Hide preview"); return {};
    },
    async previewWhileTyping(c) {
      const t = await some(c, TEXTY); if (!t) return skip("no note"); await c.goto(t); await c.more(t, "Preview");
      const w = await typeAtEnd(c, t); await c.more(t, "Hide preview"); return typed(t, w);
    },
    async exportDrawingNote(c) { if (!(await c.fields("Embeds note"))) return skip("gone"); await c.goto("Embeds note"); await c.more("Embeds note", "Export"); await c.p.keyboard.press("Escape"); await c.wait(); return {}; },
  },

  "tiddly-history": {
    async open(c) { const t = await some(c); if (!t) return skip("no note"); await c.goto(t); await c.more(t, "Version history"); await c.click(c.f.locator("[role=dialog]").getByRole("button", { name: "Close" })); return {}; },
    async editTwice(c) { const t = await some(c, TEXTY); if (!t) return skip("no note"); const a = await typeAtEnd(c, t); await c.bed.settle(); const b = await typeAtEnd(c, t); return typed(t, a, b); },
    async restoreOlder(c) {
      const t = await some(c, TEXTY); if (!t) return skip("no note");
      const w = await typeAtEnd(c, t); await c.bed.settle();
      await typeAtEnd(c, t); await c.bed.settle();
      await c.more(t, "Version history");
      const d = c.f.locator("[role=dialog]");
      const versions = d.getByRole("list", { name: "Versions" }).getByRole("button");
      const n = await versions.count(); if (n < 2) { await c.p.keyboard.press("Escape"); return skip("one version"); }
      await c.click(versions.nth(1 + c.int(n - 1)));
      await c.click(d.getByRole("button", { name: /Restore/ }));
      await c.f.locator("[role=alertdialog]").getByRole("button", { name: /Restore/ }).click({ timeout: 1000 }).catch(() => {});
      await c.wait(800); await c.p.keyboard.press("Escape"); await c.wait();
      return { change: { [t]: "*" }, note: `typed ${w} before restoring` };
    },
    async switchVersions(c) {
      const t = await some(c, TEXTY); if (!t) return skip("no note"); const w = await typeAtEnd(c, t); await c.bed.settle();
      await c.more(t, "Version history");
      const versions = c.f.locator("[role=dialog]").getByRole("list", { name: "Versions" }).getByRole("button");
      for (let i = 0; i < Math.min(3, await versions.count()); i++) await c.click(versions.nth(i));
      await c.p.keyboard.press("Escape"); await c.wait(); return typed(t, w);
    },
    async openAfterRename(c) {
      const r = await ACTIONS["tiddly-editor"].rename(c); if (r.skip) return r;
      await c.bed.settle(); await c.more(r.rename[1], "Version history"); await c.p.keyboard.press("Escape"); await c.wait(); return r;
    },
  },

  "tiddly-trash": {
    async move(c) { const t = await some(c); if (!t) return skip("no note"); await c.goto(t); await c.more(t, "Move to trash"); return { del: [t], trash: { add: [t] } }; },
    async restore(c) {
      const keys = Object.keys(await c.store(STORE_TRASH)); if (!keys.length) return skip("empty");
      await c.goto(VIEWS.trash);
      const rows = c.f.locator(".tiddly-trash-table tbody tr"); const i = c.int(await rows.count());
      const key = await rows.nth(i).locator("td").nth(1).textContent();
      await c.click(rows.nth(i).getByRole("button", { name: "Restore", exact: true }));
      return { create: [/.*/], mayCreate: true, trash: { restore: [key] } };
    },
    async deleteForever(c) {
      if (!Object.keys(await c.store(STORE_TRASH)).length) return skip("empty");
      await c.goto(VIEWS.trash);
      const rows = c.f.locator(".tiddly-trash-table tbody tr"); const i = c.int(await rows.count());
      const key = await rows.nth(i).locator("td").nth(1).textContent();
      await c.click(rows.nth(i).getByRole("button", { name: "Delete forever" }));
      const sure = c.rand() < 0.75;
      await c.confirm(sure ? "Delete forever" : "Cancel");
      return sure ? { trash: { remove: [key] } } : {};
    },
    async restoreSelected(c) {
      const keys = Object.keys(await c.store(STORE_TRASH)); if (!keys.length) return skip("empty");
      await c.goto(VIEWS.trash);
      const boxes = c.f.locator(".tiddly-trash-table tbody input"); const n = await boxes.count();
      for (let i = 0; i < n; i++) await boxes.nth(i).check();
      await c.click(c.button("Restore selected"));
      return { create: [/.*/], mayCreate: true, trash: { restore: keys } };
    },
    async empty(c) {
      const keys = Object.keys(await c.store(STORE_TRASH)); if (!keys.length) return skip("empty");
      await c.goto(VIEWS.trash); await c.click(c.button("Empty trash")); await c.confirm("Empty trash");
      return { trash: { remove: keys } };
    },
    async trashRecreateRestore(c) {
      const t = await some(c, TEXTY + "!prefix[20]"); if (!t) return skip("no note");
      await c.goto(t); await c.more(t, "Move to trash");
      await c.click(c.button("New…")); await c.click(c.f.getByRole("menuitem", { name: /^Note/ })); await c.wait(500);
      await c.p.keyboard.type(t); await c.p.keyboard.press("Enter"); const w = c.word(); await c.p.keyboard.type(w); await c.wait(1000);
      await c.goto(VIEWS.trash);
      await c.click(c.f.locator(".tiddly-trash-table tbody tr").filter({ has: c.f.getByRole("cell", { name: t, exact: true }) }).getByRole("button", { name: "Restore" }));
      return { create: [/.*/], mayCreate: true, change: { [t]: "*" }, trash: { restore: [t] } };
    },
  },

  "tiddly-excalidraw": {
    async create(c) { await c.click(c.button("New…")); await c.click(c.f.getByRole("menuitem", { name: /Drawing/ })); await c.wait(1200); await closeDrawing(c); return { create: [/.*/], mayCreate: true }; },
    async drawDone(c) {
      if (!(await openDrawing(c))) return skip("no drawing");
      await c.p.keyboard.press(c.pick(["r", "o", "d"]));
      const box = await c.f.locator(".tiddly-excalidraw-overlay canvas").last().boundingBox();
      const x = box.x + box.width * (0.3 + 0.3 * c.rand()), y = box.y + box.height * (0.3 + 0.3 * c.rand());
      await c.p.mouse.move(x, y); await c.p.mouse.down(); await c.p.mouse.move(x + 80, y + 50, { steps: 5 }); await c.p.mouse.up(); await c.wait(500);
      await closeDrawing(c);
      return change({ Sketch: ["text"] });
    },
    async openClose(c) { if (!(await openDrawing(c))) return skip("no drawing"); await closeDrawing(c); return {}; },
    async navigateWhileOpen(c) {
      if (!(await openDrawing(c))) return skip("no drawing");
      await c.p.keyboard.press("r"); const box = await c.f.locator(".tiddly-excalidraw-overlay canvas").last().boundingBox();
      await c.p.mouse.move(box.x + 200, box.y + 200); await c.p.mouse.down(); await c.p.mouse.move(box.x + 260, box.y + 240, { steps: 4 }); await c.p.mouse.up();
      await c.goto("GettingStarted", { alone: true }); await c.wait(800);
      if (await c.f.locator(".tiddly-excalidraw-overlay").count()) await closeDrawing(c);
      return change({ Sketch: ["text"] });
    },
    async embedded(c) { if (!(await c.fields("Embeds note"))) return skip("gone"); await c.goto("Embeds note"); return { expect: async () => ((await c.fields("Sketch")) && !(await c.frameOf("Embeds note").locator("svg").count()) ? "embedded drawing not rendered" : undefined) }; },
  },
};

export const dayKey = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); const p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

async function journalType(c, offset) {
  const day = dayKey(offset);
  await c.goto(VIEWS.journal);
  if (offset < -1) {
    const cell = c.f.getByRole("button", { name: new RegExp(`${new Date(day + "T12:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" })}`) });
    if (!(await cell.count()) || (await cell.first().isDisabled())) return skip("day not pickable");
    await c.click(cell);
  }
  const section = c.f.locator(`section[data-day="${day}"]`);
  if (!(await section.count())) return skip("day not listed");
  const w = c.word();
  await c.caretToEnd(section);
  await c.p.keyboard.type(` ${w}`); await c.wait(900);
  return { ...typed(day, w), create: [day], mayCreate: true };
}

async function inboxRow(c, button, then) {
  await c.goto(VIEWS.inbox);
  const items = c.f.locator('[data-tiddly-part="inbox:item"]');
  const n = await items.count(); if (!n) return skip("inbox empty");
  const item = items.nth(c.int(n));
  const t = await item.getAttribute("data-tiddly-title");
  await c.click(item.getByRole("button", { name: button, exact: true }));
  return then(t);
}

async function tiles(c, run) {
  await c.goto(VIEWS.home);
  await c.click(c.button("Edit tiles"));
  await run();
  await c.click(c.button("Done"));
  return { systemOk: /Home|dashboard/i };
}

async function palette(c) { await c.click(c.f.locator("body"), {}).catch(() => {}); await c.p.keyboard.press("Control+k"); await c.f.locator("[cmdk-input]").waitFor(); await c.wait(); }

async function openDrawing(c) {
  if (!(await c.fields("Sketch"))) return false;
  await c.goto("Sketch");
  await c.click(c.frameOf("Sketch").getByRole("button", { name: "Edit drawing" }));
  await c.f.locator(".tiddly-excalidraw-overlay .excalidraw canvas").first().waitFor({ timeout: 15000 });
  await c.wait(800);
  return true;
}
async function closeDrawing(c) {
  const b = c.f.locator(".tiddly-excalidraw-overlay").getByRole("button", { name: /^(Done|Close)$/ });
  if (await b.count()) await c.click(b);
  await c.wait(800);
}
