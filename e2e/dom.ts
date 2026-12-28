// User actions in the app shell or the TiddlyWiki iframe. The plugin runs
// scripts in the top document only and its `click` reaches through overlays,
// so this file resolves elements itself and acts like a user: it waits until
// the element is visible, enabled and the topmost element at its center,
// then sends the pointer events a real click sends there. Typing goes through
// `execCommand("insertText")`, which fires the browser's own input events.
import type { TauriPage } from "@srsholmes/tauri-playwright";

/** Finds elements by CSS, by role and accessible name, or by text. */
export interface Query {
  css?: string;
  role?: "button" | "dialog" | "option" | "menuitem" | "heading";
  name?: string | RegExp;
  text?: string | RegExp;
  /** CSS for an element to search in. */
  in?: string;
}

type Scope = "app" | "wiki";

// Runs in the page. `__doc(scope)` is the document to act in.
const LIB = String.raw`
var ROLES = {
  button: 'button,[role=button]',
  dialog: 'dialog,[role=dialog],[role=alertdialog]',
  option: '[role=option]',
  menuitem: '[role=menuitem]',
  heading: 'h1,h2,h3,h4,h5,h6,[role=heading]'
};
function __frame() { return document.querySelector('iframe[aria-label="TiddlyWiki"]'); }
function __doc(scope) {
  if (scope === 'app') return document;
  var f = __frame();
  return f && f.contentDocument && f.contentDocument.readyState !== 'loading' ? f.contentDocument : null;
}
function __norm(s) { return (s || '').replace(/\s+/g, ' ').trim(); }
function __match(value, want) {
  if (want == null) return true;
  if (typeof want === 'object') return new RegExp(want.re, want.flags).test(value);
  return value === want;
}
function __name(el) {
  var label = el.getAttribute('aria-label');
  if (label) return __norm(label);
  var by = el.getAttribute('aria-labelledby');
  if (by) {
    var ref = el.ownerDocument.getElementById(by);
    if (ref) return __norm(ref.textContent);
  }
  return __norm(el.textContent) || __norm(el.getAttribute('title'));
}
function __visible(el) {
  var r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return false;
  var st = el.ownerDocument.defaultView.getComputedStyle(el);
  return st.visibility !== 'hidden' && st.display !== 'none';
}
function __describe(el) {
  if (!el) return 'nothing';
  var s = el.tagName.toLowerCase(), role = el.getAttribute('role');
  if (role) s += '[role=' + role + ']';
  var cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 3).join('.') : '';
  if (cls) s += '.' + cls;
  var name = __name(el).slice(0, 40);
  return name ? s + ' "' + name + '"' : s;
}
function __all(doc, q) {
  var root = q.in ? doc.querySelector(q.in) : doc;
  if (!root) return [];
  var css = q.css || (q.role ? ROLES[q.role] : '*');
  var els = Array.prototype.slice.call(root.querySelectorAll(css));
  if (q.name != null) els = els.filter(function (el) { return __match(__name(el), q.name); });
  if (q.text != null) {
    els = els.filter(function (el) { return __match(__norm(el.textContent), q.text); });
    // The innermost element that holds the text.
    els = els.filter(function (el) { return !els.some(function (o) { return o !== el && el.contains(o); }); });
  }
  return els.filter(__visible);
}
// Returns { el } or { wait: reason }.
function __one(scope, q) {
  var doc = __doc(scope);
  if (!doc) return { wait: 'the wiki iframe has not loaded' };
  var els = __all(doc, q);
  if (els.length === 0) return { wait: 'no visible element matches' };
  if (els.length > 1) return { wait: els.length + ' elements match: ' + els.slice(0, 3).map(__describe).join(', ') };
  return { el: els[0], doc: doc };
}
// The element a real pointer would hit at the center of el, or a reason it can't.
function __hit(scope, el) {
  var doc = el.ownerDocument;
  el.scrollIntoView({ block: 'center', inline: 'center' });
  var r = el.getBoundingClientRect();
  var x = r.left + r.width / 2, y = r.top + r.height / 2;
  if (scope === 'wiki') {
    var f = __frame(), fr = f.getBoundingClientRect();
    var top = document.elementFromPoint(fr.left + x, fr.top + y);
    if (top !== f) return { wait: 'the wiki is covered by ' + __describe(top) };
  }
  var hit = doc.elementFromPoint(x, y);
  if (!hit || !(hit === el || el.contains(hit))) return { wait: __describe(el) + ' is covered by ' + __describe(hit) };
  if (el.disabled || el.getAttribute('aria-disabled') === 'true') return { wait: __describe(el) + ' is disabled' };
  return { target: hit, x: x, y: y };
}
function __click(scope, q) {
  var found = __one(scope, q);
  if (!found.el) return found;
  var h = __hit(scope, found.el);
  if (!h.target) return h;
  var W = found.doc.defaultView, t = h.target;
  var o = { bubbles: true, cancelable: true, composed: true, view: W, clientX: h.x, clientY: h.y, button: 0, detail: 1 };
  var p = Object.assign({ pointerId: 1, pointerType: 'mouse', isPrimary: true }, o);
  t.dispatchEvent(new W.PointerEvent('pointerover', p));
  t.dispatchEvent(new W.MouseEvent('mouseover', o));
  t.dispatchEvent(new W.PointerEvent('pointerdown', Object.assign({ buttons: 1 }, p)));
  if (t.dispatchEvent(new W.MouseEvent('mousedown', Object.assign({ buttons: 1 }, o)))) {
    var focusable = t.closest('button,a[href],input,textarea,select,[tabindex],[contenteditable=""],[contenteditable=true],[contenteditable=plaintext-only]');
    if (focusable) focusable.focus();
  }
  t.dispatchEvent(new W.PointerEvent('pointerup', p));
  t.dispatchEvent(new W.MouseEvent('mouseup', o));
  t.dispatchEvent(new W.MouseEvent('click', o));
  return { ok: true };
}
`;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function encode(q: Query): string {
  const re = (v: string | RegExp | undefined) => (v instanceof RegExp ? { re: v.source, flags: v.flags } : v);
  return JSON.stringify({ ...q, name: re(q.name), text: re(q.text) });
}

function label(q: Query): string {
  const parts = Object.entries(q).map(([k, v]) => `${k}=${v instanceof RegExp ? v : JSON.stringify(v)}`);
  return `{${parts.join(" ")}}`;
}

export class Surface {
  readonly page: TauriPage;
  readonly scope: Scope;
  constructor(page: TauriPage, scope: Scope) {
    this.page = page;
    this.scope = scope;
  }

  /** Runs `body` (statements ending in `return`) with `doc` and `win` bound. */
  eval<T>(body: string): Promise<T> {
    return this.page.evaluate<T>(
      `(function(){ ${LIB}; var doc = __doc(${JSON.stringify(this.scope)}); if (!doc) throw new Error('the wiki iframe has not loaded'); var win = doc.defaultView; ${body} })()`,
    );
  }

  // Runs `body` until it returns { ok }, for up to 10 s.
  private async retry<T>(what: string, body: string): Promise<T> {
    const deadline = Date.now() + 10_000;
    for (;;) {
      const result = await this.page.evaluate<{ ok?: T; wait?: string }>(`(function(){ ${LIB}; ${body} })()`);
      if (result?.ok !== undefined) return result.ok;
      if (Date.now() > deadline) throw new Error(`${what}: ${result?.wait ?? "no result"} (after 10 s)`);
      await pause(100);
    }
  }

  /** Clicks the element like a user: it must be visible, enabled and on top. */
  async click(q: Query): Promise<void> {
    await this.retry(`click ${label(q)}`, `return __click(${JSON.stringify(this.scope)}, ${encode(q)});`);
  }

  /** Types into the focused element at the caret. */
  async type(text: string): Promise<void> {
    await this.eval(
      `var el = doc.activeElement; if (!el || el === doc.body) throw new Error('nothing has focus');
       if (!doc.execCommand('insertText', false, ${JSON.stringify(text)})) throw new Error('insertText failed on ' + __describe(el));
       return null;`,
    );
  }

  /** Clicks the field, selects its contents and types `text` over them. */
  async fill(q: Query, text: string): Promise<void> {
    await this.click(q);
    await this.eval(
      `var el = doc.activeElement;
       if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) el.select();
       else doc.execCommand('selectAll');
       return null;`,
    );
    await this.type(text);
  }

  /** Puts the caret at the end of the field's text, as a click past it does. */
  async caretAtEnd(q: Query): Promise<void> {
    await this.click(q);
    await this.eval(
      `var el = doc.activeElement, sel = win.getSelection();
       if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') { el.setSelectionRange(el.value.length, el.value.length); return null; }
       sel.selectAllChildren(el); sel.collapseToEnd(); return null;`,
    );
  }

  /** Sends keydown and keyup for a chord such as "Enter" or "Control+k" to the focused element. */
  async press(chord: string): Promise<void> {
    const parts = chord.split("+");
    const key = parts.pop() ?? "";
    const mods = new Set(parts);
    const code = key.length === 1 ? (/[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : "") : key;
    const init = JSON.stringify({
      key,
      code,
      bubbles: true,
      cancelable: true,
      composed: true,
      ctrlKey: mods.has("Control"),
      shiftKey: mods.has("Shift"),
      altKey: mods.has("Alt"),
      metaKey: mods.has("Meta"),
    });
    await this.eval(
      `var el = doc.activeElement || doc.body, init = ${init};
       el.dispatchEvent(new win.KeyboardEvent('keydown', init));
       el.dispatchEvent(new win.KeyboardEvent('keyup', init));
       return null;`,
    );
  }

  /** Visible elements that match `q` (0 while the iframe loads). */
  count(q: Query): Promise<number> {
    return this.page.evaluate<number>(
      `(function(){ ${LIB}; var doc = __doc(${JSON.stringify(this.scope)}); return doc ? __all(doc, ${encode(q)}).length : 0; })()`,
    );
  }

  /** The text of the one element that matches `q`. */
  text(q: Query): Promise<string> {
    return this.retry(
      `text of ${label(q)}`,
      `var f = __one(${JSON.stringify(this.scope)}, ${encode(q)}); return f.el ? { ok: __norm(f.el.innerText) } : f;`,
    );
  }
}

export const shell = (page: TauriPage) => new Surface(page, "app");
export const wiki = (page: TauriPage) => new Surface(page, "wiki");
export const button = (name: string | RegExp, extra: Omit<Query, "role" | "name"> = {}): Query => ({
  role: "button",
  name,
  ...extra,
});
