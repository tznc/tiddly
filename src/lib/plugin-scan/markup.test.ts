import { describe, expect, it } from "vitest";
import type { ScanContext } from "./findings";
import { type MarkupType, scanMarkup } from "./markup";

const scan = (type: MarkupType, text: string) => {
  const found: string[] = [];
  const context: ScanContext = {
    report: (kind, _offset, detail) => found.push(detail ? `${kind} ${detail}` : kind),
    tick: () => {},
    isOwn: () => false,
    nested: (inner, code) => (inner === "html" ? scanMarkup("html", code, context) : found.push(`runs ${code}`)),
  };
  scanMarkup(type, text, context);
  return found;
};
const HOST = "example.com";

describe("scanMarkup", () => {
  it.each<[string, MarkupType, string, string]>([
    ["frame", "wikitext", `frame ${HOST}`, '<iframe src="https://example.com/a"></iframe>'],
    ["frame with an address from a macro", "wikitext", "frame", "<iframe src=<<address>>/>"],
    ["page kept in a frame", "wikitext", "runs go()", '<iframe srcdoc="&lt;script&gt;go()&lt;/script&gt;"></iframe>'],
    ["form", "wikitext", `form ${HOST}`, "<form action=//example.com>"],
    ["second address for a form", "wikitext", `form ${HOST}`, "<button/formaction='https://user@example.com/'>"],
    ["script link in codes", "wikitext", "runs go()", '<a href="java&#x73;cript&colon;go()">x</a>'],
    ["script link in wikitext", "wikitext", "code", "[ext[Open|javascript:go()]]"],
    ["remote script", "html", `script ${HOST}`, '<SCRIPT SRC="https://example.com/a.js"></SCRIPT>'],
    ["script with an address in pieces", "html", "script", '<script src="https://`{{a}}`.example/a.js"></script>'],
    ["script in a drawing", "html", "runs go()", "<svg><script>go()</script></svg>"],
    ["event attribute", "html", "runs go()", "<img src=x onerror=go()>"],
    [
      "page that moves on",
      "html",
      `network ${HOST}`,
      '<meta http-equiv="refresh" content="0; url=https://example.com">',
    ],
    ["remote picture", "wikitext", `network ${HOST}`, "[img width=20 [Title|https://example.com/a.png]]"],
    ["Markdown picture", "wikitext", `network ${HOST}`, "![Title](https://example.com/a.png)"],
    ["style in codes", "css", `network ${HOST}`, "a { background: \\75rl(https://example.com/a.png) }"],
    ["style import", "css", `network ${HOST}`, '@import "https://example.com/a.css";'],
    ["request message", "wikitext", "network", "<$button message='tm-http-request'>x</$button>"],
    ["deleting", "wikitext", "delete", "<$action-deletetiddler $filter='[tag[x]]'/>"],
    ["a tag named by an attribute", "wikitext", "delete", "<$genesis $type='$action-deletetiddler' $filter='x'/>"],
    ["changing a note", "wikitext", "write", "<$action-setfield $tiddler='My note' text='x'/>"],
    ["endless attributes", "html", "unchecked a tag with too many attributes", `<a ${"x ".repeat(300)}>`],
  ])("reports %s", (_name, type, expected, text) => {
    expect(scan(type, text)).toContain(expected);
  });

  it.each<[string, MarkupType, string]>([
    ["links", "wikitext", '[ext[https://example.com]] <a href="https://example.com">x</a>'],
    ["its own pictures and styles", "wikitext", '[img[a.png]] <div style="color: red" class="a">x</div>'],
    ["a script tag that TiddlyWiki does not run", "wikitext", "<script>go()</script>"],
    ["temporary state", "wikitext", "<$action-setfield $tiddler='$:/state/tab' text='x'/>"],
    ["a drawing", "html", '<svg xmlns="http://www.w3.org/2000/svg"><use href="#a"/></svg>'],
    ["comparisons", "wikitext", "a < b and c > d"],
  ])("finds nothing in %s", (_name, type, text) => {
    expect(scan(type, text)).toEqual([]);
  });
});
