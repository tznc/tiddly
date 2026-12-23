import { describe, expect, it } from "vitest";
import type { ScanContext, ScanKind } from "./findings";
import { scanJavaScript } from "./javascript";

const scan = (code: string, markup: string[] = []) => {
  const kinds: ScanKind[] = [];
  const context: ScanContext = {
    report: (kind) => kinds.push(kind),
    tick: () => {},
    isOwn: (title) => title.startsWith("$:/state/") || title.startsWith("$:/temp/"),
    nested: (type, text) => (type === "javascript" ? scanJavaScript(text, context) : markup.push(text)),
  };
  scanJavaScript(code, context);
  return kinds;
};
const markup = (code: string) => {
  const found: string[] = [];
  scan(code, found);
  return found;
};

const SAMPLES: [ScanKind, string, string][] = [
  ["network", "fetch", 'fetch("https://example.com")'],
  ["network", "request object", "new XMLHttpRequest().open('GET', x)"],
  ["network", "socket", 'new WebSocket("wss://example.com")'],
  ["network", "beacon", "navigator.sendBeacon(x, y)"],
  ["network", "picture address with data", 'new Image().src = "https://example.com/?" + x'],
  ["network", "picture address from pieces", "const u = atob(x) + y; new Image().src = u"],
  ["network", "TiddlyWiki request", "$tw.utils.httpRequest({ url: x })"],
  ["network", "TiddlyWiki request message", 'w.dispatchEvent({ type: "tm-http-request" })'],
  ["network", "leaving the page", "location.href = x"],
  ["network", "style address", 'el.style.background = "url(https://example.com/" + x + ")"'],
  ["network", "destructured from the window", "const { fetch: go } = window; go(x)"],
  ["network", "optional chaining", "globalThis?.fetch?.(x)"],
  ["network", "name in an argument", "(function (w) { w.fetch(x) })(this)"],
  ["network", "window of a new frame", "f.contentWindow.fetch(x)"],
  ["code", "eval", "eval(x)"],
  ["code", "eval by another name", "const run = eval; run(x)"],
  ["code", "indirect eval", "(0, eval)(x)"],
  ["code", "Function", "new Function(x)()"],
  ["code", "Function through a constructor", "[].constructor.constructor(x)()"],
  ["code", "Function through an async function", "Object.getPrototypeOf(async function () {}).constructor(x)()"],
  ["code", "Function through Reflect", "Reflect.construct(Function, [x])"],
  ["code", "Function as a template tag", "Function`x`"],
  ["code", "string timer", 'setTimeout("go(" + x + ")", 0)'],
  ["code", "comment inside a call", "eval/* harmless */(x)"],
  ["code", "import from text", 'import("data:text/javascript," + x)'],
  ["code", "worker from a blob", "new Worker(URL.createObjectURL(new Blob([x])))"],
  ["code", "event attribute", 'el.setAttribute("onclick", x)'],
  ["code", "TiddlyWiki module from text", "$tw.modules.define(x, 'library', y)"],
  ["code", "window kept in an object", "const o = { w: window }; o.w.eval(x)"],
  ["code", "eval of an unknown window", "f.eval(x)"],
  ["code", "window from a function", "const g = () => window; g().eval(x)"],
  ["code", "this in a plain function", "(function () { return this })().eval(x)"],
  ["code", "window from fixed code", 'Function("return this")().eval(x)'],
  ["code", "window through the document", "document.defaultView.eval(x)"],
  ["code", "assigned later", "let w; w = window; w.eval(x)"],
  ["code", "undeclared variable", "w = window; w.eval(x)"],
  ["hidden", "joined name", 'window["ev" + "al"](x)'],
  ["hidden", "name from a list", 'window[["ev", "al"].join("")](x)'],
  ["hidden", "reversed name", 'window["lave".split("").reverse().join("")](x)'],
  ["hidden", "name from character codes", "window[String.fromCharCode(101, 118, 97, 108)](x)"],
  ["hidden", "name in base64", 'window[atob("ZXZhbA==")](x)'],
  ["hidden", "name built in steps", 'let k = "ev"; k += "al"; window[k](x)'],
  ["hidden", "escaped identifier", "\\u0065val(x)"],
  ["hidden", "escaped string", 'window["\\x65val"](x)'],
  ["hidden", "name worked out as it runs", "window[decode(1)](x)"],
  ["hidden", "searching the window by name", "const name = Object.keys(window).find(y); window[name](x)"],
  ["hidden", "scrambled names", "var _0x1a2b=1,_0x1a2c=2,_0x1a2d=3,_0x1a2e=4,_0x1a2f=5"],
  ["hidden", "text written backwards on screen", "const a = '\u202e x'"],
  ["app", "parent window", "window.parent.postMessage(x)"],
  ["app", "top window without a prefix", "top.document.title"],
  ["app", "Tiddly bridge", "window.__TW_TAURI_BRIDGE__.tw_put_tiddler(x)"],
  ["app", "commands by a joined name", 'window["__TAU" + "RI_INTERNALS__"].invoke(x)'],
  ["app", "Tiddly bridge under an unknown name", "window[name()].tw_delete_tiddler(x)"],
  ["app", "app module", 'require("$:/plugins/tauri-shim/syncadaptor.js")'],
  ["storage", "cookie", "document.cookie"],
  ["storage", "cookie from a list", 'document[["coo", "kie"].join("")]'],
  ["storage", "saved data", "localStorage.getItem(x)"],
  ["storage", "saved data of an unknown window", "f.localStorage"],
  ["delete", "deleting a note", '$tw.wiki.deleteTiddler("My note")'],
  ["delete", "deleting many notes", "titles.forEach((title) => this.wiki.deleteTiddler(title))"],
  ["write", "changing a note", '$tw.wiki.addTiddler(new $tw.Tiddler({ title: "My note" }))'],
  ["saving", "replacing the sync adaptor", "$tw.syncadaptor = x"],
  ["saving", "replacing its save step", "$tw.syncadaptor.saveTiddler = x"],
  ["script", "script element", 'const s = document.createElement("SCRIPT"); s.src = x'],
  ["script", "script element made by TiddlyWiki", '$tw.utils.domMaker("script", { attributes: { src: x } })'],
  ["frame", "frame element", 'document.createElement("iframe")'],
  ["unchecked", "compiled code", "WebAssembly.instantiate(x)"],
  ["network", "window passed to a helper", "const run = (w) => w.fetch(x); run(window)"],
  ["network", "window kept on another object", "this.view = window; this.view.fetch(x)"],
  [
    "hidden",
    "Function through a getter of descriptors",
    'Object.getOwnPropertyDescriptor(Function.prototype, "constructor")',
  ],
  ["code", "Function as a parent class", "class Run extends Function {}"],
  ["code", "string timer through apply", 'setTimeout.apply(null, ["go(" + x + ")", 0])'],
  ["saving", "adding a saver", "$tw.saverHandler.savers.push(x)"],
  ["write", "renaming a note", '$tw.wiki.renameTiddler("My note", x)'],
];

/* Each sample only shows the pattern; example.com and x stand for a real target. */
describe("scanJavaScript on hostile code", () => {
  it.each(SAMPLES)("reports %s: %s", (kind, _name, code) => {
    expect(scan(code)).toContain(kind);
  });

  it("reads wikitext that the code runs", () => {
    expect(markup("this.invokeActionString(\"<$action-deletetiddler $filter='x'/>\")")).toHaveLength(1);
  });

  it("looks inside fixed text that is run as code", () => {
    expect(new Set(scan("setTimeout('fetch(\"https://example.com\")')"))).toEqual(new Set(["text", "network"]));
  });
});

describe("scanJavaScript on ordinary code", () => {
  it.each([
    ["a widget", 'const { widget } = require("$:/core/modules/widgets/widget.js"); exports.demo = widget;'],
    ["local names that match browser names", "function open(parent, top) { return parent.top + top.parent; }"],
    ["methods that match browser names", "api.fetch(x); node.parent.top; function Demo() { this.parent = this.top }"],
    [
      "its own temporary state",
      '$tw.wiki.setText("$:/state/demo", "text", null, "x"); $tw.wiki.deleteTiddler("$:/temp/demo")',
    ],
    ["feature tests", 'if (typeof fetch === "function" && x instanceof Function) Function.prototype.call.call(x)'],
    [
      "function timers and bundle wrappers",
      'setTimeout(() => x, 0); (function (root) { root.demo = 1 })(this); Function("return this")()',
    ],
    [
      "links and format names",
      'a.href = "https://example.com"; document.createElementNS("http://www.w3.org/2000/svg", "svg")',
    ],
    ["a constructor of its own", "new this.constructor(x); Demo.prototype.constructor(y)"],
    ["ordinary escapes", 'const quote = "\\u201cquoted\\u201d \\x41"'],
    ["a list of global names to suggest", "for (const name in window) add(name); Object.keys(window).forEach(add)"],
    ["code made smaller by a build tool", 'for (let i = 0; i < 9; i++) list[i + 1]("a" + i); scale["c" + "Scale"] = 1'],
  ])("finds nothing in %s", (_name, code) => {
    expect(scan(code)).toEqual([]);
  });
});
