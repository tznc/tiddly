import { hostOf, MESSAGES, STYLE_ADDRESS, type ScanContext, type ScanKind, UNKNOWN_PART } from "./findings";

export type MarkupType = "html" | "wikitext" | "css";

const TAG = /<([a-z$][\w$.:-]*)/gi;
const ATTRIBUTE = /\s*\/?\s*([^\s=/>"'<]+)(?:\s*=\s*("""[^]*?"""|"[^"]*"|'[^']*'|<<[^>]{0,500}>>|[^\s>]+))?/y;
const MAX_ATTRIBUTES = 200;
/** A picture in wikitext, `[img[…]]`, or in Markdown, `![…](…)`. */
const PICTURE = /\[img[^[\]]{0,200}\[(?:[^[\]|]{0,200}\|)?([^[\]]{1,500})\]|!\[[^\]]{0,300}\]\(([^)]{1,500})\)/gi;
/** `[ext[…|javascript:…]]` in wikitext and `[…](javascript:…)` in Markdown. */
const SCRIPT_LINK = /(?:\[ext\[|\||\]\()\s*javascript:/gi;
/** Any quoted address in a stylesheet, such as in `image-set("…")`. */
const QUOTED_ADDRESS = /["']((?:https?:)?\/\/[^"'\s]{1,300})/gi;

/** Which addresses each tag loads by itself, and what that means. */
const LOADS: [RegExp, RegExp, ScanKind][] = [
  [/^script$/, /^(?:src|href|xlink:href)$/, "script"],
  [/^(?:iframe|frame|embed|object|portal)$/, /^(?:src|data)$/, "frame"],
  [/^(?:form|button|input)$/, /^(?:action|formaction)$/, "form"],
  [/^(?:link|base)$/, /^href$/, "network"],
  [/^/, /^(?:background|ping)$/, "network"],
  [
    /^(?:img|image|use|video|audio|source|track|input|\$image)$/,
    /^(?:src|srcset|poster|source|href|xlink:href)$/,
    "network",
  ],
];
const CHANGES_NOTES = /^\$action-(?:setfield|createtiddler|setmultiplefields|listops)$/;
const NAMED = new Map([
  ["colon", ":"],
  ["tab", ""],
  ["newline", ""],
  ["amp", "&"],
  ["sol", "/"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
]);

/** `value` with its character codes, such as `&#106;` and `&lt;`, as characters. */
const decode = (value: string) =>
  value
    .replace(/&#(?:x([0-9a-f]{1,6})|(\d{1,7}));?/gi, (_all, hex?: string, decimal?: string) => {
      const code = hex ? Number.parseInt(hex, 16) : Number(decimal);
      return code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&(\w{1,8});/g, (all, name: string) => NAMED.get(name.toLowerCase()) ?? all);
/** The address a browser reads: it skips control characters and spaces. */
const address = (value: string) => [...decode(value.slice(0, 5_000))].filter((character) => character > " ").join("");

/** Reports what wikitext, HTML, SVG and CSS can load, run or change. */
export const scanMarkup = (type: MarkupType, text: string, { report, tick, isOwn, nested }: ScanContext) => {
  const css = (style: string, offset: number | null) => {
    // CSS can spell a letter as a backslash and its code.
    const plain = style.replace(/\\([0-9a-f]{1,6})\s?/gi, (_all, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    });
    const quoted = type === "css" ? plain.matchAll(QUOTED_ADDRESS) : [];
    for (const match of [...plain.matchAll(STYLE_ADDRESS), ...quoted]) {
      tick();
      const host = hostOf(match[1]);
      if (host) report("network", offset ?? match.index, host);
    }
  };
  css(text, null);
  if (type === "css") return;

  for (const match of text.matchAll(PICTURE)) {
    tick();
    const host = hostOf(match[1] ?? match[2]);
    if (host) report("network", match.index, host);
  }

  for (const { index } of text.matchAll(SCRIPT_LINK)) report("code", index);
  for (const match of text.matchAll(TAG)) {
    const { index } = match;
    let tag = match[1].toLowerCase();
    const attributes = new Map<string, string>();
    ATTRIBUTE.lastIndex = index + match[0].length;
    let count = 0;
    for (let found = ATTRIBUTE.exec(text); found; found = ATTRIBUTE.exec(text)) {
      tick();
      if (++count > MAX_ATTRIBUTES) {
        report("unchecked", index, "a tag with too many attributes");
        break;
      }
      const value = (found[2] ?? "").replace(/^("""|["'])([^]*)\1$/, "$2");
      const name = found[1].toLowerCase();
      if (!attributes.has(name)) attributes.set(name, value);
    }

    if (tag === "$genesis") tag = attributes.get("$type") ?? tag;
    for (const [name, value] of attributes) {
      const url = address(value);
      const isDynamic = /^<<|\{\{|[$`\ufffd]/.test(value);
      if (/^(?:javascript|vbscript):/i.test(url)) {
        report("code", index);
        nested("javascript", url.replace(/^\w+:/, ""), index);
      }
      for (const [tags, names, kind] of LOADS) {
        if (!tags.test(tag) || !names.test(name)) continue;
        const host = hostOf(url);
        if (host) report(kind, index, host);
        if (kind !== "frame" && kind !== "script") continue;
        if (!host && isDynamic) report(kind, index);
        if (/^(?:data|blob):/i.test(url)) report("code", index);
      }
      const message = MESSAGES.get(value);
      if (message) report(message, index);
      if (name === "srcdoc") nested("html", decode(value), index);
      // TiddlyWiki drops these attributes from wikitext.
      if (type === "html" && /^on[a-z]+$/.test(name)) {
        if (value.includes(UNKNOWN_PART)) report("code", index);
        nested("javascript", decode(value), index);
      }
    }
    if (tag === "meta" && /refresh/i.test(attributes.get("http-equiv") ?? "")) {
      const host = hostOf(address(attributes.get("content")?.replace(/^[^=]*=/, "") ?? ""));
      if (host) report("network", index, host);
    }
    // TiddlyWiki shows a script tag in wikitext as text and does not run it.
    if (tag === "script" && type === "html" && !/json/.test(attributes.get("type") ?? "")) {
      const start = text.indexOf(">", index) + 1;
      const end = text.slice(start).search(/<\/script/i);
      if (start > 0) nested("javascript", text.slice(start, end === -1 ? undefined : start + end), index);
    }
    if (tag === "$action-deletetiddler") report("delete", index);
    if (CHANGES_NOTES.test(tag)) {
      const title = attributes.get("$tiddler") ?? attributes.get("$basetitle");
      if (title === undefined || !(isOwn(title) || /\$:\/(?:state|temp)|qualif/.test(title))) report("write", index);
    }
  }
};
