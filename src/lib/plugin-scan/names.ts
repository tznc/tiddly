import { parse } from "acorn";

type Operand = "alternate" | "argument" | "callee" | "consequent" | "left" | "right" | "source" | "tag";
type Child = "id" | "init" | "key" | "label" | "object" | "param" | "property" | "superClass";
type Children = "arguments" | "declarations" | "elements" | "expressions" | "params" | "properties" | "quasis";
/** The acorn node fields read here. Each node type has some of them, and acorn writes null for an absent child. */
export interface Node extends Partial<Record<Child | Operand, Node>>, Partial<Record<Children, Node[]>> {
  type: string;
  start: number;
  end: number;
  name?: string;
  raw?: string;
  kind?: string;
  operator?: string;
  computed?: boolean;
  body?: unknown;
  value?: unknown;
  expression?: unknown;
}
/** A value a variable can hold: `keys` of what `node` evaluates to. */
interface Value {
  node: Node;
  scope: Scope;
  keys: string[];
}
export interface Scope {
  names: Map<string, Value[]>;
  parent: Scope | null;
  /** The function this scope is in, and the one that sets its `this`; null at the top of the module. */
  fn: Node | null;
  self: Node | null;
}
type Resolve<K, V> = (key: K, scope: Scope) => V | null;

/** Stands in a path for a name the code works out as it runs. */
const UNKNOWN = "?";
const WINDOW = new Set(["window", "self", "globalThis", "frames"]);
/** Properties that lead to a window or document from any element or frame. */
const JUMPS = new Map([
  ["defaultView", []],
  ["contentWindow", []],
  ["document", ["document"]],
  ["ownerDocument", ["document"]],
  ["contentDocument", ["document"]],
]);
/** A value worked out as the code runs, for a list, object or number that is changed after it is made. */
const CHANGED: Node = { type: "Changed", start: 0, end: 0 };
const CHANGES_LIST = new Set(["push", "unshift", "splice", "sort", "fill", "set"]);
const FUNCTION = /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/;
const BLOCK = /^(?:BlockStatement|For\w*Statement|CatchClause|SwitchStatement)$/;
const LITERAL = /^(?:Literal|TemplateLiteral|ArrayExpression|ObjectExpression)$/;
const MAX_TEXT = 10_000;

const isNode = (value: unknown): value is Node => typeof (value as Node | null)?.type === "string";
const isFunction = (node: Node | undefined): boolean => !!node && FUNCTION.test(node.type);
export const isPlus = (node: Node | null | undefined) => node?.type === "BinaryExpression" && node.operator === "+";
/** The fixed parts of a template literal, in order. */
export const partsOf = (node: Node) =>
  node.quasis!.map((part) => (part.value as { cooked?: string | null }).cooked ?? null);

const children = (node: Node): Node[] => {
  const found: Node[] = [];
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) found.push(...value.filter(isNode));
    else if (isNode(value)) found.push(value);
  }
  return found;
};

/** The path of `path[key]`, written from the window: `window.document.defaultView.eval` is `eval`. */
const join = (path: string[], keys: string[]) =>
  keys.reduce<string[]>((at, key) => {
    if (at.length === 0 && WINDOW.has(key)) return at;
    if (key === "location" && at.join() === "document") return [key];
    return JUMPS.get(key) ?? [...at, key];
  }, path);

/**
 * Parses a JavaScript module, without running it, and follows its variables back to the browser objects they
 * hold, so a new name for `window` or `eval` hides nothing. `tick` is called often and may throw to stop.
 * `fixed` names always mean the browser's own object when the module does not declare them.
 */
export const readNames = (code: string, tick: () => void, fixed: ReadonlySet<string>) => {
  const tree = parse(code, {
    ecmaVersion: "latest",
    sourceType: "script",
    allowReturnOutsideFunction: true,
    allowHashBang: true,
  }) as unknown as Node;

  const scopes = new Map<Node, Scope>();
  /** What a function that is called on the spot gets as `this` (null is the window) and as arguments. */
  const onTheSpot = new Map<Node, { self: Value | null; given: Value[] }>();
  const returns = new Map<Node, Value[]>();
  const assignments: { node: Node; scope: Scope }[] = [];
  const calls: { node: Node; scope: Scope }[] = [];
  const undeclared = new Map<string, Value[]>();
  /** Properties that hold the window on an object that is not followed, as in `this.view = window`. */
  const holdsWindow = new Set<string>();

  const valueOf = (node: Node, scope: Scope): Value => ({ node, scope, keys: [] });
  const newScope = (parent: Scope | null, fn: Node | null, self: Node | null): Scope => {
    return { names: new Map(), parent, fn, self };
  };
  const functionScope = (scope: Scope): Scope => {
    let at = scope;
    while (at.parent && at.parent.fn === at.fn) at = at.parent;
    return at;
  };
  const lookup = (name: string, scope: Scope): Value[] | null => {
    for (let at: Scope | null = scope; at; at = at.parent) {
      const values = at.names.get(name);
      if (values) return values;
    }
    return null;
  };

  type Pattern = Node | null | undefined;
  /** Gives the variables in `pattern` their part of `value`; `find` says where a variable lives. */
  const bind = (pattern: Pattern, value: Value | null, scope: Scope, find: (name: string) => Value[]) => {
    if (!pattern) return;
    const inner = (key: string) => value && { ...value, keys: [...value.keys, key] };
    if (pattern.type === "Identifier") {
      const values = find(pattern.name!);
      if (value) values.push(value);
    } else if (pattern.type === "AssignmentPattern") {
      bind(pattern.left, value, scope, find);
      bind(pattern.left, valueOf(pattern.right!, scope), scope, find);
    } else if (pattern.type === "RestElement") bind(pattern.argument, value, scope, find);
    for (const [index, item] of (pattern.type === "ArrayPattern" ? pattern.elements! : []).entries())
      bind(item, inner(String(index)), scope, find);
    for (const property of pattern.type === "ObjectPattern" ? pattern.properties! : []) {
      if (property.type === "RestElement") bind(property.argument, value, scope, find);
      else bind(property.value as Node, inner(keyOf(property, scope) ?? UNKNOWN), scope, find);
    }
  };
  const declare = (pattern: Pattern, value: Value | null, scope: Scope, home = scope) =>
    bind(pattern, value, scope, (name) => {
      const values = home.names.get(name) ?? [];
      home.names.set(name, values);
      return values;
    });
  const assign = (pattern: Pattern, value: Value, scope: Scope) =>
    bind(pattern, value, scope, (name) => {
      const values = lookup(name, scope) ?? undeclared.get(name) ?? [];
      if (!lookup(name, scope)) undeclared.set(name, values);
      return values;
    });

  /** Notes every scope, declaration, assignment and call. */
  const collect = (node: Node, scope: Scope) => {
    tick();
    let inner = scope;
    if (isFunction(node)) {
      const arrow = node.type === "ArrowFunctionExpression";
      if (node.type === "FunctionDeclaration") declare(node.id, valueOf(node, scope), scope, functionScope(scope));
      inner = newScope(scope, node, arrow ? scope.self : node);
      if (node.type === "FunctionExpression") declare(node.id, valueOf(node, scope), inner);
      const given = onTheSpot.get(node)?.given;
      for (const [index, param] of node.params!.entries()) declare(param, given?.[index] ?? null, inner);
      if (node.expression === true) returns.set(node, [valueOf(node.body as Node, inner)]);
    } else if (node.type === "ClassBody") inner = newScope(scope, scope.fn, node);
    else if (BLOCK.test(node.type)) {
      inner = newScope(scope, scope.fn, scope.self);
      if (node.type === "CatchClause") declare(node.param, null, inner);
    } else if (node.type === "VariableDeclaration") {
      const home = node.kind === "var" ? functionScope(scope) : scope;
      for (const { id, init } of node.declarations!) declare(id, init ? valueOf(init, scope) : null, scope, home);
    } else if (node.type === "ClassDeclaration") declare(node.id, null, scope);
    else if (/^(?:Assignment|Update)Expression$|^Property(?:Definition)?$/.test(node.type))
      assignments.push({ node, scope });
    else if (node.type === "ReturnStatement" && node.argument && scope.fn)
      returns.set(scope.fn, [...(returns.get(scope.fn) ?? []).slice(0, 9), valueOf(node.argument, scope)]);
    else if (node.type === "CallExpression") {
      calls.push({ node, scope });
      const given = node.arguments!.map((argument) => valueOf(argument, scope));
      const { object, property } = node.callee!;
      if (isFunction(node.callee)) onTheSpot.set(node.callee!, { self: null, given });
      else if (isFunction(object) && property!.name === "call")
        onTheSpot.set(object!, { self: given[0] ?? null, given: given.slice(1) });
    }
    if (inner !== scope) scopes.set(node, inner);
    for (const child of children(node)) collect(child, inner);
  };

  let cycles = 0;
  const memory: Map<unknown, unknown>[] = [];
  /** Remembers each answer. An answer cut short by a variable that depends on itself is worked out again later. */
  const remember = <K, V>(work: Resolve<K, V>): Resolve<K, V> => {
    const seen = new Map<K, V | null>();
    memory.push(seen);
    const busy = new Set<K>();
    return (key, scope) => {
      if (busy.has(key)) cycles++;
      if (busy.has(key) || seen.has(key)) return seen.get(key) ?? null;
      tick();
      const before = cycles;
      busy.add(key);
      const value = work(key, scope);
      busy.delete(key);
      if (value !== null || cycles === before || busy.size === 0) seen.set(key, value);
      return value;
    };
  };

  /** The one value of a variable that is set once, or of a property in an object written out in the code. */
  const storedIn = (node: Node, scope: Scope): Value | null => {
    if (node.type === "MemberExpression") return entryOf(valueOf(node.object!, scope), keyOf(node, scope));
    if (node.type !== "Identifier") return null;
    const values = lookup(node.name!, scope) ?? undeclared.get(node.name!) ?? [];
    return values.length === 1 && values[0].keys.length === 0 ? values[0] : null;
  };
  const functionOf = (node: Node, scope: Scope): Node | null => {
    if (isFunction(node)) return node;
    const values = (node.type === "Identifier" && lookup(node.name!, scope)) || [storedIn(node, scope)];
    return values.find((value) => isFunction(value?.node))?.node ?? null;
  };

  /** The one object or array written out in the code that `node` holds, or null. */
  const literalOf: Resolve<Node, Value> = remember((node, scope) => {
    if (node.type === "ObjectExpression" || node.type === "ArrayExpression") return valueOf(node, scope);
    const value = storedIn(node, scope);
    return value && literalOf(value.node, value.scope);
  });
  /** What is stored under `key` in an object or array written out in the code. */
  const entryOf = ({ node, scope }: Value, key: string | null): Value | null => {
    const literal = key === null ? null : literalOf(node, scope);
    if (!literal) return null;
    const { elements, properties } = literal.node;
    const found = elements
      ? elements[Number(key)]
      : (properties!.find((item) => item.key && keyOf(item, literal.scope) === key)?.value as Node | undefined);
    return found ? valueOf(found, literal.scope) : null;
  };

  const listOf = (node: Node, scope: Scope): string[] | null => {
    if (node.type === "CallExpression" && node.callee!.type === "MemberExpression") {
      const { object } = node.callee!;
      const method = keyOf(node.callee!, scope);
      if (method === "reverse") return listOf(object!, scope)?.slice().reverse() ?? null;
      const text = method === "split" ? textOf(object!, scope) : null;
      const by = text === null || !node.arguments![0] ? null : textOf(node.arguments![0], scope);
      return by === null ? null : text!.split(by);
    }
    const literal = literalOf(node, scope);
    if (!literal?.node.elements || literal.node.elements.length > 1000) return null;
    const texts = literal.node.elements.map((item) => item && textOf(item, literal.scope));
    return texts.every((text) => text !== null) ? (texts as string[]) : null;
  };
  /** The text an expression makes when all its parts are written out in the code, else null. */
  const textOf: Resolve<Node, string> = remember((node, scope) => {
    const add = (parts: (string | null)[]) => {
      const text = parts.includes(null) ? null : parts.join("");
      return text !== null && text.length <= MAX_TEXT ? text : null;
    };
    if (node.type === "Literal")
      return typeof node.value === "string" || typeof node.value === "number" ? String(node.value) : null;
    if (node.type === "TemplateLiteral")
      return add(
        partsOf(node).flatMap((part, at) => (at === 0 ? [part] : [textOf(node.expressions![at - 1], scope), part])),
      );
    if (isPlus(node)) {
      const sum = add([textOf(node.left!, scope), textOf(node.right!, scope)]);
      return sum && /[^\d.]/.test(sum) ? sum : null;
    }
    if (node.type !== "CallExpression") {
      const value = storedIn(node, scope);
      return value && textOf(value.node, value.scope);
    }
    const callee = node.callee!;
    const given = node.arguments!.map((argument) => textOf(argument, scope));
    const method = callee.type === "MemberExpression" ? keyOf(callee, scope) : callee.name;
    if (method === "join" && callee.object) return add([listOf(callee.object, scope)?.join(given[0] ?? ",") ?? null]);
    if (given.length === 0 || given.includes(null)) return null;
    try {
      if (method === "concat" && callee.object) return add([textOf(callee.object, scope), ...given]);
      if (method === "fromCharCode") return String.fromCharCode(...given.map(Number));
      if (method === "atob") return atob(given[0]!);
      if (method === "decodeURIComponent" || method === "unescape") return decodeURIComponent(given[0]!);
    } catch {
      return null;
    }
    return null;
  });
  /** The name used in `object.name`, `object["name"]` or `{ name: … }`; null when it is worked out as the code runs. */
  const keyOf = (node: Node, scope: Scope): string | null => {
    const key = (node.property ?? node.key)!;
    return node.computed || key.type === "Literal" ? textOf(key, scope) : (key.name ?? null);
  };

  const pathOfAny: Resolve<Value[], string[]> = remember((values) => {
    for (const { node, scope, keys } of values) {
      let at = valueOf(node, scope);
      let left = keys;
      while (left.length > 0) {
        if (left[0] === "constructor" && givesFunction(at.node, at.scope)) return join(["Function"], left.slice(1));
        const entry = entryOf(at, left[0]);
        if (!entry) break;
        at = entry;
        left = left.slice(1);
      }
      const path = pathOf(at.node, at.scope);
      if (path) return join(path, left);
    }
    return null;
  });
  /** True for an expression that gives a function, whose `constructor` turns text into code. */
  const givesFunction = (node: Node, scope: Scope): boolean => {
    if (functionOf(node, scope) || node.type === "ClassExpression") return true;
    if (node.type === "CallExpression") return node.arguments!.some((argument) => givesFunction(argument, scope));
    if (node.type !== "MemberExpression") return false;
    const key = keyOf(node, scope);
    if (key === "constructor") return true;
    if (key === "__proto__") return givesFunction(node.object!, scope);
    if (key === "prototype") return pathOf(node.object!, scope)?.join(".") === "Function";
    return LITERAL.test(node.object!.type) || !!pathOf(node, scope);
  };
  /** Where `node` is found from the window, such as `["document", "cookie"]`; `[]` is the window. */
  const pathOf: Resolve<Node, string[]> = remember((node, scope) => {
    const first = (...nodes: (Node | undefined)[]) =>
      nodes.reduce<string[] | null>((path, item) => path ?? (item ? pathOf(item, scope) : null), null);
    switch (node.type) {
      case "Identifier": {
        const values = lookup(node.name!, scope);
        if (values) return pathOfAny(values, scope);
        const path = join([], [node.name!]);
        if (path.length === 0 || fixed.has(node.name!)) return path;
        return pathOfAny(undeclared.get(node.name!) ?? [], scope) ?? path;
      }
      case "ThisExpression": {
        const call = scope.self && onTheSpot.get(scope.self);
        if (!scope.self || call?.self === null) return [];
        return call ? pathOf(call.self!.node, call.self!.scope) : null;
      }
      case "MemberExpression": {
        const key = keyOf(node, scope);
        const entry = storedIn(node, scope);
        if (entry) return pathOf(entry.node, entry.scope);
        if (key === "constructor" && givesFunction(node.object!, scope)) return ["Function"];
        const path = pathOf(node.object!, scope);
        if (holdsWindow.has(key ?? "") && !fixed.has(path?.[0] ?? key ?? "")) return [];
        return path || JUMPS.has(key ?? "") ? join(path ?? [], [key ?? UNKNOWN]) : null;
      }
      case "ChainExpression":
        return first(node.expression as Node);
      case "SequenceExpression":
        return first(node.expressions!.at(-1));
      case "ConditionalExpression":
        return first(node.consequent, node.alternate);
      case "LogicalExpression":
        return first(node.left, node.right);
      case "AssignmentExpression":
        return first(node.right);
      case "CallExpression": {
        const callee = node.callee!;
        const method = callee.type === "MemberExpression" ? keyOf(callee, scope) : null;
        const given = node.arguments!;
        if (method === "bind" || method === "valueOf") return first(callee.object);
        const fn = functionOf(callee, scope) ?? (method === "call" ? functionOf(callee.object!, scope) : null);
        for (const { node: value, scope: inner } of (fn && returns.get(fn)) ?? []) {
          const path = value.type === "ThisExpression" && !method ? [] : pathOf(value, inner);
          if (path) return path;
        }
        const path = pathOf(callee, scope)?.join(".");
        const text = given.length > 0 ? textOf(given.at(-1)!, scope) : null;
        if (path === "Reflect.get" && given.length > 1) {
          const base = first(given[0]);
          return base && join(base, [text ?? UNKNOWN]);
        }
        if (path === "Object" || path === "Object.assign" || path === "Object.create") return first(...given);
        return path === "Function" && text && /return this/.test(text) ? [] : null;
      }
      default:
        return null;
    }
  });

  const root = newScope(null, null, null);
  collect(tree, root);
  const change = ({ object }: Node, scope: Scope) => {
    if (object?.type === "Identifier") lookup(object.name!, scope)?.push(valueOf(CHANGED, scope));
  };
  for (const { node, scope } of assignments) {
    const left = node.left ?? node.argument;
    if (left?.type === "MemberExpression") change(left, scope);
    else {
      if (/^(?:\|\||&&|\?\?)?=$/.test(node.operator ?? "")) assign(left, valueOf(node.right!, scope), scope);
      if (node.operator !== "=") assign(left, valueOf(CHANGED, scope), scope);
    }
  }
  for (const { node, scope } of calls)
    if (CHANGES_LIST.has(node.callee!.property?.name ?? "")) change(node.callee!, scope);
  // Functions that are handed the window or another object in `fixed`, such as `run(window)`.
  const passed: [Node, Value, Scope][] = [];
  for (const { node, scope } of calls) {
    const { callee } = node;
    const given = node.arguments!;
    const pass = (to: Node | null, values: (Node | null)[]) => {
      for (const [index, param] of to?.params!.entries() ?? []) {
        const path = values[index] && pathOf(values[index]!, scope)?.join(".");
        if (path === "" || (path && fixed.has(path)))
          passed.push([param, valueOf(values[index]!, scope), scopes.get(to!)!]);
      }
    };
    if (!isFunction(callee)) pass(functionOf(callee!, scope), given);
    // `[window].forEach((w) => …)` and `Promise.resolve(window).then((w) => …)`
    const source = callee!.object?.elements ?? callee!.object?.arguments ?? [];
    for (const callback of source.length > 0 ? given : []) if (isFunction(callback)) pass(callback, source.slice(0, 1));
  }
  for (const [param, value, scope] of passed) declare(param, value, scope);
  if (passed.length > 0) for (const answers of memory) answers.clear();
  for (const { node, scope } of assignments) {
    const value = node.right ?? (isNode(node.value) ? node.value : null);
    const target = node.left ?? node;
    const key = value && (target.type === "MemberExpression" || target.key) ? keyOf(target, scope) : null;
    if (key && pathOf(value!, scope)?.length === 0) holdsWindow.add(key);
  }

  type Visit = (node: Node, parent: Node | null, scope: Scope) => void;
  /** Visits every expression and statement, but not plain property names and labels. */
  const walk = (visit: Visit, node: Node = tree, parent: Node | null = null, outer: Scope = root) => {
    tick();
    const scope = scopes.get(node) ?? outer;
    visit(node, parent, scope);
    for (const child of children(node)) {
      const isName = child === node.property || child === node.key || child === node.label;
      if (!isName || node.computed) walk(visit, child, node, scope);
    }
  };
  /** The path as text, such as `document.cookie`; empty for the window, and undefined when it is not known. */
  const path = (node: Node, scope: Scope) => pathOf(node, scope)?.join(".");
  return { walk, path, textOf, keyOf, entryOf, literalOf, storedIn, valueOf };
};
