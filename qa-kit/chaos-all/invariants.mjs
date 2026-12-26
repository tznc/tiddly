// Checked after each step. check() returns [{ id, text }]; an empty list is a pass.
const STORE_TRASH = "$:/TiddlyTrash", STORE_REM = "$:/plugins/tiddly-reminders/Store";
const VOLATILE = /^\$:\/(temp|state|status)\/|^\$:\/(StoryList|HistoryList|layout|view|theme$|palette$)/;
/** System tiddlers a plugin may create. Anything else new is reported. */
const SYSTEM_OK = [/^\$:\/TiddlyTrash$/, /^\$:\/plugins\/tiddly-reminders\/Store$/, /^\$:\/config\/tiddly-excalidraw\/library$/, /^\$:\/config\/tiddly\//, /^\$:\/config\/(tiddly-pdf|ViewToolbarButtons|NewJournal)/, /^\$:\/DefaultTiddlers$/, /^\$:\/(Import)$/];
const IGNORE_FIELDS = new Set(["title", "modified", "modifier", "revision", "bag"]);

export const snapshot = (c) =>
  c.tw(() => Object.fromEntries($tw.wiki.filterTiddlers("[all[tiddlers]]").map((t) => [t, $tw.wiki.getTiddler(t).getFieldStrings()])));

const words = (s) => String(s ?? "").replace(/\[\[|\]\]/g, " ").match(/[\p{L}\p{N}]{3,}/gu) ?? [];
const items = (snap, title) => { const t = snap[title]; if (!t) return {}; return JSON.parse(t.text).items; };
const list = (v) => [...String(v ?? "").matchAll(/\[\[([^\]]+)\]\]|(\S+)/g)].map((m) => m[1] ?? m[2]);
/** Excalidraw rewrites a drawing's JSON on save: compare what was drawn. */
const drawn = (v) => { try { const d = JSON.parse(v); return d.type === "excalidraw" ? JSON.stringify(d.elements.filter((e) => !e.isDeleted).map((e) => [e.id, e.type, Math.round(e.x), Math.round(e.y), Math.round(e.width), Math.round(e.height), e.text])) : v; } catch { return v; } };
const same = (field, a, b) => (field === "text" && a?.startsWith("{") ? drawn(a) === drawn(b ?? "") : field === "tags" || field === "list" ? String(list(a).sort()) === String(list(b).sort()) : String(a ?? "") === String(b ?? ""));

/** Text or a field lost or changed by an action that did not mean to. */
export const dataDiff = (before, after, allow = {}) => {
  const out = [];
  const [oldName, newName] = allow.rename ?? [];
  const may = (title, field) => {
    const c = allow.change?.[title];
    return c === "*" || c?.includes(field) || allow.anyField?.includes(field) || (allow.bullets && ["list", "outline-collapsed", "outline-done", "done", "tags", "text", "outline-parent"].includes(field));
  };
  const trashed = allow.trash?.add ?? [];
  for (const [title, was] of Object.entries(before)) {
    if (VOLATILE.test(title) || title === STORE_TRASH || title === STORE_REM) continue;
    let now = after[title];
    if (title === oldName) now = after[newName];
    if (!now) {
      if (!allow.del?.includes(title) && !trashed.includes(title) && !allow.bullets && !was["draft.of"]) out.push({ id: "lost-tiddler", text: `${title} is gone` });
      continue;
    }
    for (const [field, value] of Object.entries(was)) {
      if (IGNORE_FIELDS.has(field) || same(field, value, now[field])) continue;
      if (title === oldName && field === "text") continue;
      // A rename rewrites links in other notes and re-points references.
      if (oldName && String(now[field]).includes(newName)) continue;
      if (allow.bullets && field === "list") continue;
      if (!may(title, field)) out.push({ id: "field-changed", text: `${title} :: ${field}: ${JSON.stringify(value.slice(0, 80))} -> ${JSON.stringify(now[field]?.slice(0, 80) ?? null)}` });
    }
    if (allow.keepText?.includes(title) && words(was.text).some((w) => !String(now.text).includes(w))) out.push({ id: "text-lost", text: `${title}: ${JSON.stringify(was.text.slice(0, 80))} -> ${JSON.stringify(String(now.text).slice(0, 80))}` });
  }
  // Typed words must be there, and the old words too.
  for (const [title, typedWords] of Object.entries(allow.typed ?? {})) {
    const now = after[title]?.text ?? "";
    for (const w of typedWords) if (!now.includes(w)) out.push({ id: "typed-text-missing", text: `"${w}" typed into ${title} is not in its text: ${JSON.stringify(now.slice(-160))}` });
    const lost = words(before[title]?.text).filter((w) => !now.includes(w));
    if (lost.length && !String(before[title]?.type ?? "").startsWith("application/")) out.push({ id: "text-lost", text: `${title} lost ${lost.slice(0, 6).join(",")} after typing` });
  }
  for (const title of allow.del ?? []) if (after[title]) out.push({ id: "not-deleted", text: `${title} still exists` });
  for (const title of Object.keys(after)) {
    if (before[title] || VOLATILE.test(title) || title === newName) continue;
    if (title.startsWith("$:/")) {
      if (!SYSTEM_OK.some((re) => re.test(title)) && !allow.systemOk?.test(title)) out.push({ id: "new-system-tiddler", text: title });
    } else if (after[title]["draft.of"]) out.push({ id: "orphan-draft", text: title });
    else if (!allow.bullets && !allow.create?.some((m) => (m instanceof RegExp ? m.test(title) : m === title))) out.push({ id: "unexpected-tiddler", text: `${title} appeared: ${JSON.stringify(after[title]).slice(0, 160)}` });
  }
  for (const title of allow.create ?? []) if (typeof title === "string" && !after[title] && !allow.mayCreate) out.push({ id: "not-created", text: title });
  return out;
};

/** The two JSON stores: entries only come and go as the action meant. */
export const storeDiff = (before, after, allow = {}) => {
  const out = [];
  let tb, ta, rb, ra;
  try { tb = items(before, STORE_TRASH); ta = items(after, STORE_TRASH); rb = items(before, STORE_REM); ra = items(after, STORE_REM); }
  catch (e) { return [{ id: "store-unreadable", text: String(e) }]; }
  const gone = [...(allow.trash?.remove ?? []), ...(allow.trash?.restore ?? [])];
  for (const key of Object.keys(tb)) {
    if (!ta[key]) { if (!gone.includes(key)) out.push({ id: "trash-entry-lost", text: key }); }
    else if (gone.includes(key)) out.push({ id: "trash-entry-stayed", text: key });
    else if (JSON.stringify(tb[key].fields) !== JSON.stringify(ta[key].fields) && !allow.rename && !allow.bullets) out.push({ id: "trash-entry-changed", text: key });
  }
  for (const key of Object.keys(ta)) if (!tb[key] && !allow.trash?.add?.some((t) => key.startsWith(t)) && !allow.bullets) out.push({ id: "trash-entry-unexpected", text: key });
  for (const t of allow.trash?.add ?? []) {
    const entry = Object.entries(ta).find(([k]) => !tb[k] && k.startsWith(t))?.[1];
    if (!entry) { out.push({ id: "trash-missing", text: `${t} was deleted but is not in the trash` }); continue; }
    for (const [f, v] of Object.entries(before[t] ?? {})) if (!IGNORE_FIELDS.has(f) && !same(f, v, entry.fields[f])) out.push({ id: "trash-field-lost", text: `${t} :: ${f}` });
  }
  for (const key of allow.trash?.restore ?? []) {
    const fields = tb[key]?.fields; if (!fields) continue;
    const name = Object.keys(after).find((t) => !before[t] && (t === (fields.title || key) || t.startsWith(`${fields.title || key} (from trash)`)));
    if (!name) { out.push({ id: "restore-missing", text: key }); continue; }
    for (const [f, v] of Object.entries(fields)) if (!IGNORE_FIELDS.has(f) && v !== undefined && !same(f, v, after[name][f])) out.push({ id: "restore-field-lost", text: `${name} :: ${f}: ${JSON.stringify(v.slice(0, 60))} -> ${JSON.stringify(after[name][f] ?? null)}` });
  }
  const added = Object.keys(ra).filter((k) => !rb[k]), removed = Object.keys(rb).filter((k) => !ra[k]);
  const changed = Object.keys(rb).filter((k) => ra[k] && JSON.stringify(ra[k]) !== JSON.stringify(rb[k]));
  const want = allow.reminders ?? {};
  for (const [name, got] of [["add", added], ["remove", removed], ["change", changed]])
    if (got.length !== (want[name] ?? 0)) out.push({ id: `reminders-${name}`, text: `expected ${want[name] ?? 0}, got ${got.length} ${got.join(",")}` });
  return out;
};

/** Fields the owning plugin must be able to read back. */
export const readable = (snap) => {
  const out = [];
  const bad = (t, f) => out.push({ id: "unreadable-field", text: `${t} :: ${f} = ${JSON.stringify(String(snap[t][f]).slice(0, 80))}` });
  for (const [title, f] of Object.entries(snap)) {
    if (title.startsWith("$:/")) {
      if (title === STORE_TRASH || title === STORE_REM) {
        try { const s = JSON.parse(f.text); if (s.version !== 1 || typeof s.items !== "object") bad(title, "text"); } catch { bad(title, "text"); }
      }
      continue;
    }
    if (f["inbox-snooze-until"] && !/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(f["inbox-snooze-until"])) bad(title, "inbox-snooze-until");
    for (const k of ["calendar-start", "calendar-end"]) if (f[k] !== undefined && Number.isNaN(Date.parse(f[k])) && !/^\d{8}/.test(f[k])) bad(title, k);
    if (list(f.tags).includes("CalendarEvent") && !f["calendar-start"]) bad(title, "calendar-start");
    if (f["note-stage"] && !["fleeting", "literature", "permanent"].includes(f["note-stage"].toLowerCase())) bad(title, "note-stage");
    if (f.type === "application/vnd.excalidraw+json" && f.text) { try { if (!Array.isArray(JSON.parse(f.text).elements)) bad(title, "text"); } catch { bad(title, "text"); } }
    if (/undefined|\[object Object\]/.test(f.tags ?? "") || /^(undefined|null|NaN)$/.test(title)) bad(title, "tags");
  }
  const ids = Object.entries(snap).filter(([t, f]) => !t.startsWith("$:/") && f["zettel-id"]).map(([, f]) => f["zettel-id"]);
  if (new Set(ids).size !== ids.length) out.push({ id: "duplicate-zettel-id", text: ids.join(",") });
  return out;
};

const onScreen = async (c) => {
  const out = [];
  const found = await c.tw(() => {
    const seen = (e) => e.getBoundingClientRect().width > 0;
    const hits = [...document.querySelectorAll(".tc-error,.tc-alert,.tc-reload-required,[role=alert]")].filter(seen).map((e) => e.textContent.trim());
    const river = document.querySelector(".tc-story-river")?.innerText ?? "";
    const m = river.match(/.{0,40}(Missing widget|Undefined widget|Recursive transclusion|is unavailable|Uncaught|TypeError|\[object Object\]|Invalid Date|NaN\b|Failed to|Could not|Internal JavaScript Error).{0,60}/);
    return [...hits, ...(m ? [m[0]] : []), ...[...document.querySelectorAll(".tc-modal-backdrop, .tc-modal")].filter(seen).map((e) => "modal: " + e.textContent.slice(0, 120))].filter(Boolean);
  });
  const toasts = await c.p.locator('[data-sonner-toast][data-type="error"]').allTextContents();
  for (const text of new Set([...found, ...toasts])) out.push({ id: "error-on-screen", text: text.slice(0, 200) });
  return out;
};

const leftovers = async (c) => {
  const left = await c.tw(() => {
    const seen = (e) => e.getBoundingClientRect().width > 0;
    const out = [...document.querySelectorAll("[role=dialog],[role=alertdialog],.tiddly-inbox-tag-popover,.tiddly-excalidraw-overlay,[data-radix-popper-content-wrapper],[data-slot=dialog-overlay]")].filter(seen).map((e) => `overlay ${e.getAttribute("role") ?? e.className.toString().slice(0, 40)}: ${e.textContent.slice(0, 60)}`);
    // an invisible sheet over the page eats every click
    for (const e of document.body.children) {
      const s = getComputedStyle(e), r = e.getBoundingClientRect();
      if (s.position === "fixed" && s.pointerEvents !== "none" && s.visibility !== "hidden" && +s.zIndex > 0 && r.width >= innerWidth * 0.9 && r.height >= innerHeight * 0.9 && !e.matches("[role=dialog],[data-slot=dialog-overlay],.tiddly-excalidraw-overlay")) out.push(`a full-page layer covers the wiki: ${e.tagName} ${String(e.className).slice(0, 40)}`);
    }
    if (document.body.style.pointerEvents === "none") out.push("body has pointer-events: none");
    if (getComputedStyle(document.body).overflow === "hidden" && document.body.hasAttribute("data-scroll-locked")) out.push("body scroll stays locked");
    if (document.querySelector("[data-aria-hidden=true] .tc-story-river, .tc-story-river[aria-hidden=true]")) out.push("story stays aria-hidden");
    return out;
  });
  return left.map((text) => ({ id: "left-over", text }));
};

/** The disk (what a reload reads) holds what the page shows. */
export const diskDiff = async (c, live) => {
  const out = [];
  const skinny = await c.bed.host.invoke("tw_get_skinny_tiddlers", {});
  const onDisk = new Set(skinny.map((t) => t.title));
  const mine = (t) => !t.startsWith("$:/") || t === STORE_TRASH || t === STORE_REM;
  for (const title of new Set([...Object.keys(live), ...onDisk])) {
    if (!mine(title) || live[title]?.["draft.of"]) continue;
    if (!onDisk.has(title)) { out.push({ id: "not-on-disk", text: title }); continue; }
    if (!live[title]) { out.push({ id: "disk-only", text: `${title} is on disk, not in the wiki (comes back on reload)` }); continue; }
    const disk = await c.bed.host.invoke("tw_get_tiddler", { title });
    const flat = disk.fields ? { ...disk, ...disk.fields } : disk;
    for (const [f, v] of Object.entries(live[title])) {
      if (["title", "modified", "created", "revision", "bag", "type"].includes(f)) continue;
      const d = Array.isArray(flat[f]) ? flat[f].map((x) => (x.includes(" ") ? `[[${x}]]` : x)).join(" ") : flat[f];
      if (!same(f, String(v).replace(/\r/g, "").trimEnd(), String(d ?? "").trimEnd())) out.push({ id: "disk-differs", text: `${title} :: ${f}: page ${JSON.stringify(v.slice(0, 60))} disk ${JSON.stringify(String(d ?? null).slice(0, 60))}` });
    }
  }
  return out;
};

const viewText = (c) => c.tw(() => [
  document.querySelector(".tc-story-river")?.innerText ?? "",
  // the sidebar: badges and the tag tree
  [...document.querySelectorAll("aside, [data-slot=sidebar]")].map((e) => e.innerText).join("\n"),
].join("\n")
  // clocks, ages and zoom levels change without the data changing
  .replace(/\d\d:\d\d(:\d\d)?|just now|\bnow\b|\d+ (seconds?|minutes?) ago|\b\d+%/g, "")
  .replace(/^\s*· /gm, "").split("\n").map((s) => s.trim()).filter(Boolean));

/** Every open view shows the current data: close and reopen the story, the text must not change. */
export const staleViews = async (c) => {
  const story = await c.tw(() => $tw.wiki.getTiddlerList("$:/StoryList"));
  // a focused editor shows its toolbar, which is not data
  await c.tw(() => document.activeElement?.blur());
  await c.wait(400);
  const shown = await viewText(c);
  for (const next of [[], story]) { await c.tw((list) => $tw.wiki.addTiddler({ title: "$:/StoryList", list }), next); await c.wait(next.length ? 1200 : 500); }
  const fresh = await viewText(c);
  const only = (a, b) => a.filter((x) => !b.includes(x)).slice(0, 6);
  const old = only(shown, fresh), missing = only(fresh, shown);
  return old.length || missing.length ? [{ id: "stale-view", text: `story ${story.join(" + ")}: shown only before reopen ${JSON.stringify(old)}; only after ${JSON.stringify(missing)}` }] : [];
};

export const check = async (c, before, allow) => {
  const out = [];
  if (!(await c.bed.settle())) out.push({ id: "sync-stuck", text: "the syncer did not finish" });
  out.push(...(await leftovers(c)), ...(await onScreen(c)));
  const after = await snapshot(c);
  out.push(...dataDiff(before, after, allow), ...storeDiff(before, after, allow), ...readable(after), ...(await diskDiff(c, after)));
  const orphan = Object.keys(after).filter((t) => t.startsWith("$:/temp/tiddly-editor/unwritten/") && after[t.slice("$:/temp/tiddly-editor/unwritten/".length)]);
  if (orphan.length) out.push({ id: "orphan-unwritten", text: orphan.join(", ") });
  const said = await allow.expect?.();
  if (said) out.push({ id: "expectation", text: said });
  out.push(...(await staleViews(c)));
  out.push(...c.bed.problems.splice(0).map((p) => ({ id: p.kind, text: p.text })));
  return out;
};

/** A full page reload keeps the wiki as it is. */
export const reloadDiff = async (c) => {
  const before = await snapshot(c);
  await c.bed.reload();
  const after = await snapshot(c);
  const out = [];
  const mine = (t) => !VOLATILE.test(t) && (!t.startsWith("$:/") || t === STORE_TRASH || t === STORE_REM);
  for (const title of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!mine(title)) continue;
    if (!before[title] || !after[title]) { out.push({ id: "reload", text: `${title} ${before[title] ? "gone" : "appeared"} after reload` }); continue; }
    for (const f of new Set([...Object.keys(before[title]), ...Object.keys(after[title])])) {
      if (["revision", "bag", "modified", "created", "type"].includes(f)) continue;
      if (!same(f, before[title][f]?.trimEnd(), after[title][f]?.trimEnd())) out.push({ id: "reload", text: `${title} :: ${f} differs after reload` });
    }
  }
  return [...out, ...c.bed.problems.splice(0).map((p) => ({ id: p.kind, text: p.text }))];
};

/** Window and document listeners, to compare at rest. Install before the page loads. */
export const countListeners = () => {
  const live = new Map();
  const { addEventListener: add, removeEventListener: remove } = EventTarget.prototype;
  const key = (target, type, capture) => `${target === window ? "window" : "document"}:${type}:${!!(capture?.capture ?? capture)}`;
  EventTarget.prototype.addEventListener = function (type, fn, opts) {
    if ((this === window || this === document) && fn && !opts?.once) {
      const k = key(this, type, opts); const set = live.get(k) ?? live.set(k, new Set()).get(k); set.add(fn);
      opts?.signal?.addEventListener("abort", () => set.delete(fn));
    }
    return add.call(this, type, fn, opts);
  };
  EventTarget.prototype.removeEventListener = function (type, fn, opts) {
    if (this === window || this === document) live.get(key(this, type, opts))?.delete(fn);
    return remove.call(this, type, fn, opts);
  };
  window.__listeners = () => Object.fromEntries([...live].map(([k, s]) => [k, s.size]));
};
export const listenersAtRest = async (c) => {
  await c.tw(() => $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["GettingStarted"] }));
  await c.wait(700);
  return c.tw(() => window.__listeners());
};
export const listenerDiff = (before, after) =>
  Object.entries(after).filter(([k, n]) => n - (before[k] ?? 0) > 2).map(([k, n]) => ({ id: "listeners-left", text: `${k}: ${before[k] ?? 0} -> ${n}` }));
