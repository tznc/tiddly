import { hostOf, MESSAGES, type ScanContext, type ScanKind, STYLE_ADDRESS, UNKNOWN_PART } from "./findings";
import { isPlus, type Node, partsOf, readNames, type Scope } from "./names";

/** Browser and TiddlyWiki objects to report, by their path from the window. */
const PATHS = new Map<string, ScanKind>(
  Object.entries({
    network:
      "fetch XMLHttpRequest WebSocket WebTransport EventSource RTCPeerConnection Audio navigator.sendBeacon $tw.utils.httpRequest $tw.http location.assign location.replace",
    storage: "document.cookie cookieStore localStorage sessionStorage indexedDB caches",
    app: "parent top opener frameElement",
    code: "eval execScript $tw.utils.evalGlobal $tw.utils.evalSandboxed $tw.modules.define",
    script: "navigator.serviceWorker",
    unchecked: "WebAssembly",
  }).flatMap(([kind, paths]) => paths.split(" ").map((path) => [path, kind as ScanKind])),
);
const FIXED = new Set([...PATHS.keys(), "Function", "location", "document", "navigator"]);
/** Names specific enough to report on any object, for when `window` cannot be followed. */
const ANYWHERE = new Set([
  "sendBeacon",
  "localStorage",
  "sessionStorage",
  "indexedDB",
  "XMLHttpRequest",
  "cookieStore",
]);
const NOTE_CALLS = new Map<string, ScanKind>([
  ...["addTiddler", "addTiddlers", "setText", "setTiddlerData", "renameTiddler", "importTiddler", "importTiddlers"].map(
    (name) => [name, "write"] as const,
  ),
  ["deleteTiddler", "delete"],
]);
const TIMERS = new Set(["setTimeout", "setInterval", "setImmediate"]);
/** Names that honest code writes out in full. */
const TELLING = new Set([
  ...[...FIXED].map((path) => path.split(".").at(-1)!),
  ...NOTE_CALLS.keys(),
  ...TIMERS,
  "constructor",
]);
/** Calls on something looked up from the window by a name worked out as the code runs. */
const UNKNOWN_CALL = /^(?:document\.)?\?(?:\.\?)*$/;
const UNKNOWN_USE = /^(?:\?\.)+(?:document|postMessage|invoke|getItem|cookie|fetch)$/;
const LISTS_VALUES = /^(?:entries|values|getOwnPropertyDescriptors)$/;
const REDEFINES = /^(?:defineProperty|defineProperties|assign|set|extend)$/;
const PUTS_HTML = /^(?:write|writeln|insertAdjacentHTML|createContextualFragment|parseFromString)$/;
const LOADING_HTML = /<(?:script|iframe|object|embed|form|img|svg|\$action-\w+)\b/i;
const LOADS = /^(?:src|srcset|action|data|poster)$/i;
const APP_NAMES = /__TAURI|__TW_TAURI|tauri-shim|PluginApprovals|tiddly:plugin-tool|^tw_[a-z]+_/;
const SAVING =
  /^\$tw\.(?:(?:syncadaptor|syncer|saverHandler)\b|modules\.types\.(?:saver|syncadaptor)|[Ww]iki\.(?:prototype\.)?(?:add|delete)Tiddler$)/;
/** Fixed text that is run in many ordinary libraries and does nothing by itself. */
const HARMLESS = /^\s*return(?: this| false)?;?\s*$/;
/** Letters written as \x61 or \u0061: no tool writes plain text like that unless it wants to hide it. */
const ESCAPED = /\\x[2-7][0-9a-f]|\\u00[2-7][0-9a-f]|\\u\{0*[2-7][0-9a-f]\}/gi;
const INVISIBLE =
  /[\u202a-\u202e\u2066-\u2069]|[\ufe00-\ufe0f\u200b-\u200f\u2060-\u2064\u3164\uffa0]{8}|(?:\udb40[\udc00-\uddef]){8}/;
const SCRAMBLED_NAME = /\b_0x[0-9a-f]{4,}\b/g;

const escapes = (node: Node) => node.raw?.match(ESCAPED)?.length ?? 0;
/** True for `\u0065val`: a plain name with a letter written as a code. */
const isEscaped = (name: Node) =>
  name.type === "Identifier" && /^[\x20-\x7e]+$/.test(name.name!) && name.end - name.start !== name.name!.length;

/** Reports what a JavaScript module can do. The code is parsed and never run. */
export const scanJavaScript = (code: string, { report, tick, isOwn, nested }: ScanContext) => {
  const { walk, path: pathOf, textOf, keyOf, entryOf, literalOf, storedIn, valueOf } = readNames(code, tick, FIXED);
  const hosts = new Map<string, number>();
  const network: number[] = [];

  const found = (kind: ScanKind, node: Node) => {
    if (kind === "network") network.push(node.start);
    else report(kind, node.start);
  };
  const methodOf = (node: Node, scope: Scope) => (node.type === "MemberExpression" ? keyOf(node, scope) : null);
  /** True when a name is put together from pieces or written in codes, so a reader cannot see it. */
  const isDisguised = (node: Node, scope: Scope, depth = 0): boolean => {
    if (node.type === "Literal") return escapes(node) > 0;
    if (node.type !== "Identifier") return node.type !== "TemplateLiteral" || node.expressions!.length > 0;
    const value = depth < 10 ? storedIn(node, scope) : null;
    return value !== null && isDisguised(value.node, value.scope, depth + 1);
  };
  /** The text an expression makes, with UNKNOWN_PART for each part that is worked out as the code runs. */
  const roughText = (node: Node, scope: Scope): string => {
    const whole = textOf(node, scope);
    if (whole !== null) return whole;
    if (isPlus(node)) return roughText(node.left!, scope) + roughText(node.right!, scope);
    if (node.type !== "TemplateLiteral") return UNKNOWN_PART;
    return partsOf(node)
      .map((part, at) => (at === 0 ? "" : roughText(node.expressions![at - 1], scope)) + (part ?? ""))
      .join("");
  };
  /** True for text joined from parts, such as `base + page`. */
  const isBuilt = (node: Node, scope: Scope) => {
    const value = storedIn(node, scope)?.node ?? node;
    return isPlus(value) || value.type === "TemplateLiteral";
  };

  const checkPath = (node: Node, scope: Scope) => {
    const path = pathOf(node, scope);
    const key = methodOf(node, scope);
    const kind = PATHS.get(path ?? "") ?? (key && ANYWHERE.has(key) ? PATHS.get(key) : undefined);
    if (kind) found(kind, node);
    const isHidden = node.computed && key !== null && TELLING.has(key) && isDisguised(node.property!, scope);
    if (isHidden || UNKNOWN_USE.test(path ?? "")) found("hidden", node);
  };
  const checkText = (node: Node, scope: Scope) => {
    const whole = textOf(node, scope);
    const text = whole ?? roughText(node, scope);
    const styles = [...text.matchAll(STYLE_ADDRESS)].map((match) => hostOf(match[1]));
    if (styles.some((host) => host)) found("network", node);
    for (const host of [hostOf(text), ...styles]) if (host && !hosts.has(host)) hosts.set(host, node.start);
    if (APP_NAMES.test(text)) {
      found("app", node);
      if (isDisguised(node, scope)) found("hidden", node);
    }
    const message = MESSAGES.get(text);
    if (message) found(message, node);
    const script = /^\s*javascript:\s*(?!void|;|$)([^]*)/i.exec(text);
    if (script) {
      found("code", node);
      nested("javascript", script[1], node.start);
    }
  };
  const runsText = (node: Node, text: Node | undefined, scope: Scope) => {
    const written = text ? textOf(text, scope) : null;
    if (written === null || isDisguised(text!, scope)) found("code", node);
    else if (!HARMLESS.test(written)) found("text", node);
    if (written !== null) nested("javascript", written, node.start);
  };
  const html = (node: Node, scope: Scope) => nested("html", roughText(node, scope), node.start);

  const listed = (node: Node, scope: Scope) => literalOf(node, scope)?.node.elements;
  const checkCall = (node: Node, scope: Scope) => {
    let given = node.arguments!;
    let callee = node.callee!;
    if (["Reflect.apply", "Reflect.construct"].includes(pathOf(callee, scope) ?? "") && given[0]) {
      callee = given[0];
      given = (given[1] && listed(given[1], scope)) || [];
    } else if (/^(?:call|apply)$/.test(methodOf(callee, scope) ?? "")) {
      given = (keyOf(callee, scope) === "apply" && given[1] && listed(given[1], scope)) || given.slice(1);
      callee = callee.object!;
    }
    const [first, last] = [given[0], given.at(-1)];
    const path = pathOf(callee, scope) ?? "";
    const method = methodOf(callee, scope);
    const name = method ?? path;
    const text = first ? textOf(first, scope) : null;
    const isAddress = text === null || hostOf(text) !== null;

    if (UNKNOWN_CALL.test(path)) found("hidden", node);
    if (SAVING.test(path) && /\.(?:push|unshift|splice)$/.test(path)) found("saving", node);
    if (path === "Function" || method === "Function" || (method === "eval" && path !== "eval"))
      runsText(node, last, scope);
    else if (path === "eval" && text !== null) nested("javascript", text, node.start);
    else if (
      method === "constructor" &&
      node.type === "CallExpression" &&
      last &&
      (textOf(last, scope) ?? "").includes(" ")
    )
      runsText(node, last, scope);
    else if (TIMERS.has(name) && first && (text !== null || isBuilt(first, scope))) runsText(node, first, scope);
    else if (name === "getOwnPropertyDescriptor" && last && TELLING.has(textOf(last, scope) ?? ""))
      found("hidden", node);
    else if (LISTS_VALUES.test(name.split(".").at(-1)!) && first && pathOf(first, scope) === "") found("hidden", node);
    else if (/^(?:Shared)?Worker$|^importScripts$/.test(path) && isAddress) found(text ? "script" : "code", node);
    else if (path === "open" && isAddress) found("network", node);
    else if (/^(?:createElement(?:NS)?|domMaker)$/.test(name) && last) {
      const tag = textOf(name === "domMaker" ? first : last, scope)?.toLowerCase() ?? "";
      if (tag === "script") found("script", node);
      if (tag === "link") found("network", node);
      if (/^(?:iframe|object|embed)$/.test(tag)) found("frame", node);
    } else if (name === "setAttribute" && text && last) {
      if (/^(?:on|srcdoc$)/i.test(text)) runsText(node, last, scope);
      if (LOADS.test(text) && hostOf(roughText(last, scope))) found("network", node);
    } else if (REDEFINES.test(name.split(".").at(-1)!) && first && SAVING.test(pathOf(first, scope) ?? ""))
      found("saving", node);

    for (const item of given) {
      if (PUTS_HTML.test(name) || LOADING_HTML.test(roughText(item, scope))) html(item, scope);
      const passed = item.type === "MemberExpression" && NOTE_CALLS.get(keyOf(item, scope) ?? "");
      if (passed) found(passed, item);
    }
    const kind = NOTE_CALLS.get(method ?? path.split(".").slice(1).at(-1) ?? "");
    if (!kind) return;
    const fields = first?.type === "NewExpression" ? first.arguments![0] : first;
    const entry = fields && entryOf(valueOf(fields, scope), "title");
    const title = text ?? (entry && textOf(entry.node, entry.scope));
    if (!title || !isOwn(title)) found(kind, node);
  };

  const checkAssignment = ({ left, right }: Node, scope: Scope) => {
    const path = pathOf(left!, scope) ?? "";
    const key = methodOf(left!, scope) ?? "";
    if (SAVING.test(path)) found("saving", left!);
    if (path === "location" || path === "location.href") found("network", left!);
    if (key === "innerHTML" || key === "outerHTML") html(right!, scope);
    if (key === "srcdoc" || (/^on[a-z]+$/.test(key) && textOf(right!, scope) !== null)) runsText(left!, right, scope);
    if (key !== "src" && key !== "action") return;
    const start = roughText(right!, scope);
    if (start.startsWith(UNKNOWN_PART) ? isBuilt(right!, scope) : hostOf(start)) found("network", left!);
  };
  /** True for the address given to a link, which goes nowhere until the person selects it. */
  const isLinkAddress = (node: Node, parent: Node | null, scope: Scope) =>
    parent?.type === "AssignmentExpression" &&
    parent.right === node &&
    methodOf(parent.left!, scope) === "href" &&
    pathOf(parent.left!, scope) === undefined;

  walk((node, parent, scope) => {
    const isTested = parent?.type === "UnaryExpression" && parent.operator === "typeof";
    if (/^(?:Identifier|MemberExpression|CallExpression)$/.test(node.type) && !isTested) checkPath(node, scope);
    if (isEscaped(node) || (node.type === "MemberExpression" && isEscaped(node.property!))) found("hidden", node);
    if (/^(?:Call|New)Expression$/.test(node.type)) checkCall(node, scope);
    if (node.type === "AssignmentExpression") checkAssignment(node, scope);
    if (node.type === "ImportExpression") found(hostOf(textOf(node.source!, scope) ?? "") ? "script" : "code", node);
    if (node.type === "TaggedTemplateExpression" && pathOf(node.tag!, scope) === "Function") found("code", node);
    if (node.superClass && pathOf(node.superClass, scope) === "Function") found("code", node);
    if (node.type === "WithStatement") found("hidden", node);
    if (node.type === "MemberExpression") {
      if (APP_NAMES.test(keyOf(node, scope) ?? "")) found("app", node);
      // `[][…]` is how code made only of punctuation starts.
      if (node.object!.elements?.length === 0 && isPlus(node.property)) found("hidden", node);
    }
    const isText = typeof node.value === "string" && node.type === "Literal";
    if (isText && escapes(node) >= 8 && escapes(node) * 2 > (node.value as string).length) found("hidden", node);
    if (isPlus(parent) || isLinkAddress(node, parent, scope)) return;
    if (isText || isPlus(node) || node.type === "TemplateLiteral" || node.type === "CallExpression")
      checkText(node, scope);
  });

  const invisible = INVISIBLE.exec(code);
  if (invisible) report("hidden", invisible.index);
  const scrambled = new Set(code.match(SCRAMBLED_NAME));
  if (scrambled.size >= 5) report("hidden", code.indexOf([...scrambled][0]));
  if (network.length === 0) return;
  for (const [host, offset] of hosts) report("network", offset, host);
  for (const offset of network) report("network", offset);
};
