// What can be typed at the caret in HTML: the tags and attributes that make sense in a note. TiddlyWiki does not
// run `<script>`, so it is left out.
import { matching, type Names, openTag, option, type Typed } from "./completion-core";

const words = (list: string) => list.split(" ");

const HTML_TAGS = words(
  "a abbr address article aside audio b bdi bdo blockquote br button caption cite code col colgroup data datalist dd del details dfn dialog div dl dt em fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr i iframe img input ins kbd label legend li main map mark menu meter nav object ol optgroup option output p picture pre progress q rp rt ruby s samp section select small source span strong style sub summary sup svg table tbody td template textarea tfoot th thead time tr track u ul var video wbr",
);

const VOID_TAGS = new Set(words("area base br col embed hr img input link meta source track wbr"));
const isVoidTag = (tag: string): boolean => VOID_TAGS.has(tag);

/** What goes after the name of a tag that is of no use empty. `|` is the caret. */
const SNIPPETS: Record<string, string> = {
  a: ' href="|"></a>',
  details: ">\n<summary>|</summary>\n\n</details>",
  img: ' src="|">',
};

// A name that ends in `=` takes a value.
const GLOBAL = words("class= dir= draggable= hidden id= lang= role= style= tabindex= title=");
const MEDIA = "autoplay controls height= loop muted poster= preload= src= width=";
const CELL = "colspan= headers= rowspan= scope=";
const ATTRIBUTES: Record<string, string> = {
  a: "download= href= rel= target=",
  audio: MEDIA,
  button: "disabled name= type= value=",
  col: "span=",
  colgroup: "span=",
  data: "value=",
  del: "cite= datetime=",
  details: "name= open",
  dialog: "open",
  fieldset: "disabled name=",
  form: "action= method= name=",
  iframe: "allow= allowfullscreen height= loading= name= sandbox= src= srcdoc= width=",
  img: "alt= height= loading= sizes= src= srcset= width=",
  input:
    "accept= checked disabled list= max= maxlength= min= minlength= multiple name= pattern= placeholder= readonly required step= type= value=",
  ins: "cite= datetime=",
  label: "for=",
  li: "value=",
  meter: "high= low= max= min= optimum= value=",
  object: "data= height= name= type= width=",
  ol: "reversed start= type=",
  optgroup: "disabled label=",
  option: "disabled label= selected value=",
  output: "for= name=",
  progress: "max= value=",
  select: "disabled multiple name= required size=",
  source: "media= sizes= src= srcset= type=",
  svg: "fill= height= stroke= viewBox= width= xmlns=",
  td: CELL,
  textarea: "cols= disabled maxlength= name= placeholder= readonly required rows= wrap=",
  th: CELL,
  time: "datetime=",
  track: "default kind= label= src= srclang=",
  video: MEDIA,
};

const htmlAttributes = (tag: string): string[] => [...(tag in ATTRIBUTES ? words(ATTRIBUTES[tag]) : []), ...GLOBAL];

const TAG_RE = /<(\/?)(\$?[A-Za-z][\w$.-]*)((?:"[^"]*"|'[^']*'|<<[^<>]*>>|[^"'<>])*)>/g;

const completeTagName = (typed: string, after: string, names: Names) => {
  // The rest of the tag is there already.
  const inTag = /^[^<\n]*>/.test(after);
  if (typed.startsWith("$")) {
    const end = (name: string) => (name.startsWith("action-") ? " |/>" : ` |></$${name}>`);
    const found = matching(names.widgets(), typed.slice(1), String);
    return {
      typed: typed.slice(1),
      options: found.map((name) => option(`$${name}`, name, inTag ? "" : end(name))),
    };
  }
  const end = (tag: string) => SNIPPETS[tag] ?? (isVoidTag(tag) ? ">" : `>|</${tag}>`);
  const found = matching(HTML_TAGS, typed, String);
  return { typed, options: found.map((tag) => option(tag, tag, inTag ? "" : end(tag))) };
};

/** The tags in `before` that are still open, the innermost first. */
const openTags = (before: string): string[] => {
  const open: string[] = [];
  for (const [, slash, tag, attributes] of before.matchAll(TAG_RE)) {
    if (slash) {
      const at = open.indexOf(tag);
      if (at >= 0) open.splice(0, at + 1);
    } else if (!attributes.endsWith("/") && !isVoidTag(tag)) open.unshift(tag);
  }
  return [...new Set(open)];
};

const completeAttribute = (tag: string, attributes: string, after: string, names: Names) => {
  const typed = /(?:^|\s)([\w$-]*)$/.exec(attributes)?.[1];
  if (typed === undefined) return null;
  const used = new Set([...attributes.matchAll(/(?:^|\s)([\w$-]+)(?=[\s=])/g)].map((match) => match[1]));
  const known = tag.startsWith("$") ? names.attributes(tag.slice(1)).map((name) => `${name}=`) : htmlAttributes(tag);
  const free = known.filter((name) => !used.has(name.replace(/=$/, "")));
  const options = matching(free, typed, String).map((known) => {
    const name = known.replace(/=$/, "");
    return option(name, name, known === name || after.startsWith("=") ? "" : '="|"');
  });
  return { typed, options };
};

export const completeHtml = (before: string, after: string, names: Names): Typed | null => {
  const tag = openTag(before);
  if (tag?.value) return null;
  const closing = /<\/([\w$.-]*)$/.exec(before);
  if (closing) {
    const open = openTags(before).filter((name) => name.startsWith(closing[1]));
    const tail = after.startsWith(">") ? "" : ">";
    return { typed: closing[1], options: open.map((name) => option(name, name, tail)) };
  }
  const name = /(?:^|[^<])<(\$?[\w.-]*)$/.exec(before);
  if (name) return completeTagName(name[1], after, names);
  return tag && completeAttribute(tag.name, tag.attributes, after, names);
};
