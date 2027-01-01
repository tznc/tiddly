import Image from "@tiptap/extension-image";

type Wiki = {
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  getTiddlerText(title: string): string | null | undefined;
};

declare const $tw: {
  wiki: Wiki & {
    addEventListener(type: "change", listener: (changes: object) => void): void;
    removeEventListener(type: "change", listener: (changes: object) => void): void;
  };
};

/** The title an image address names: the address itself, or `#caf%C3%A9.png` as the Markdown plugin reads it. */
const imageTitle = (wiki: Wiki, src: string): string => {
  // `[img[A photo| Title ]]` keeps the spaces in its address.
  const address = src.trim();
  if (wiki.getTiddler(address)) return address;
  try {
    return decodeURIComponent(address.replace(/^#/, ""));
  } catch {
    return src;
  }
};

/** What an `<img>` loads for this address: an image note's picture, or else the address. */
export const imageSource = (wiki: Wiki, src: string): string => {
  const title = imageTitle(wiki, src);
  const fields = wiki.getTiddler(title)?.fields;
  const type = String(fields?.type);
  if (!type.startsWith("image/")) return src;
  if (fields?._canonical_uri) return String(fields._canonical_uri);
  // This also loads the text of a tiddler that came without it.
  const text = wiki.getTiddlerText(title);
  if (!text) return src;
  if (type !== "image/svg+xml") return `data:${type};base64,${text}`;
  return `data:${type},${encodeURIComponent(text).replace(/\(/g, "%28").replace(/\)/g, "%29")}`;
};

/** Tiptap's image, which also shows the image notes of the wiki. The saved note keeps the title. */
export const NoteImage = Image.extend({
  addNodeView() {
    return ({ node }) => {
      let { attrs } = node;
      const dom = document.createElement("img");
      const draw = () => {
        for (const name of ["alt", "title"]) {
          if (attrs[name]) dom.setAttribute(name, attrs[name]);
          else dom.removeAttribute(name);
        }
        const src = imageSource($tw.wiki, String(attrs.src));
        if (dom.getAttribute("src") !== src) dom.setAttribute("src", src);
      };
      const onChange = (changes: object) => {
        if (imageTitle($tw.wiki, String(attrs.src)) in changes) draw();
      };
      draw();
      $tw.wiki.addEventListener("change", onChange);
      return {
        dom,
        update: (next) => {
          if (next.type !== node.type) return false;
          attrs = next.attrs;
          draw();
          return true;
        },
        destroy: () => $tw.wiki.removeEventListener("change", onChange),
      };
    };
  },
});
