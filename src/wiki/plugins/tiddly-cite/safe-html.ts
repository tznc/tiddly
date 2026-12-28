/**
 * Formatted citation HTML as DOM nodes. It holds text from a library file or a `cite-entry` field,
 * so only formatting elements, `csl-*` classes and http(s) links survive. A link opens in a new
 * window: the wiki frame has no way back from another page.
 */
const ALLOWED = new Set(["a", "b", "br", "del", "div", "em", "i", "p", "span", "strong", "sub", "sup", "u"]);
const CLASS = /^(csl-[\w-]+|smallcaps|nocase)$/;

const clean = (node: Node, page: Document): Node[] => {
  if (node instanceof Text) return [page.createTextNode(node.data)];
  if (!(node instanceof Element)) return [];
  const children = [...node.childNodes].flatMap((child) => clean(child, page));
  const tag = node.localName;
  const href = tag === "a" ? (node.getAttribute("href") ?? "") : "";
  if (!ALLOWED.has(tag) || (tag === "a" && !/^https?:\/\//i.test(href))) return children;
  const element = page.createElement(tag);
  const classes = [...node.classList].filter((name) => CLASS.test(name));
  if (classes.length > 0) element.className = classes.join(" ");
  if (href) {
    element.setAttribute("href", href);
    element.setAttribute("target", "_blank");
    element.setAttribute("rel", "noopener noreferrer");
  }
  // TiddlyWiki's fake DOM has `appendChild` only.
  for (const child of children) element.appendChild(child);
  return [element];
};

// DOMParser's document is inert: nothing in it loads or runs.
export const safeCiteHtml = (html: string, page: Document = document): Node[] =>
  [...new DOMParser().parseFromString(html, "text/html").body.childNodes].flatMap((node) => clean(node, page));
