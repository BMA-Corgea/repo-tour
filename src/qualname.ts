/**
 * T-106 — the shared name of a definition: `<path>::<qualname>` (throughline D-1).
 *
 * state-map names every function its tests can reach, and Throughline joins repo-tour's stops to
 * state-map's boxes by that name, so repo-tour names them the same way. state-map wins any
 * disagreement (D-1); the rules below mirror `state_map/mapper.py` (Python: `_walk`, `_define`,
 * `split_repeats`) and `state_map/ts_mapper.py` (`_walk`, `_declarator`, `_object`, `_class`,
 * `_test_call`, `_split_repeats`) at state-map `66d6f49`.
 *
 * Python follows `co_qualname`: a function adds `.<locals>.` to the names below it, a class adds
 * `.`. JavaScript and TypeScript use the same grammar. One name used twice in one file gets
 * `@<line>` on each (the first decorator's line in Python; the statement, `export` or member that
 * holds it in TypeScript), then `:<column>` in TypeScript for two on one line.
 *
 * Not named here (state-map names them in production files only, as T-58 boxes): a callback handed
 * over at module level, `x.y = function` and `x.y = {…}`, an object returned or kept in a local,
 * `() => ({…})`. They are transparent: a function inside one is named as if it were not there,
 * which is how state-map names it too. They still count when a name is used twice, as they do in
 * state-map's `_split_repeats`: the walk records each as a ghost, with the name state-map gives it,
 * and drops the ghosts once the repeats are split. Mocha's and node:test's extra test words are not
 * named either.
 *
 * T-31/T-38: no walk here recurses, and none reads a node's cached child list. One cursor walks the
 * tree; each node's handler says, per child, how that child is read.
 */

import type { Node as SyntaxNode } from 'web-tree-sitter';

export type DefinitionKind = 'function' | 'method' | 'class' | 'test' | 'hook';

/** One named definition of a file. */
export interface Named {
  /** the definition's own node: the `def`/`class`, the function, the method, the test's callback */
  node: SyntaxNode;
  /** what `@<line>` counts from: the decorated definition, the `export`, the declaration, the member */
  outer: SyntaxNode;
  qual: string;
  name: string;
  kind: DefinitionKind;
  /** a Python `@overload` stub: state-map gives it no function id; kept only so the digest can name it */
  stub: boolean;
  /** a T-58 box this namer does not name: counted in the repeat split, then dropped (never in `FileNames`) */
  ghost: boolean;
}

export interface FileNames {
  /** every definition, in source order, with its final qualname */
  all: Named[];
  /** the definition whose own node is this one (see `nodeKey`) */
  byNode: Map<string, Named>;
}

/** Two different nodes never share a start and a type. */
export function nodeKey(n: SyntaxNode): string {
  return `${n.startIndex}:${n.type}`;
}

/** state-map's `is_test_file`: Python by pytest's patterns, JavaScript and TypeScript by Vitest's. */
export function isTestFile(rel: string): boolean {
  const parts = rel.split('/');
  const name = parts[parts.length - 1] ?? '';
  const dirs = parts.slice(0, -1);
  if (!name.endsWith('.py')) {
    return name.includes('.test.') || name.includes('.spec.') ||
      dirs.some((p) => p === 'tests' || p === 'test' || p === '__tests__');
  }
  return name.startsWith('test_') || name.endsWith('_test.py') || name === 'conftest.py' ||
    dirs.some((p) => p === 'tests' || p === 'test');
}

// ------------------------------------------------------------------ the walk

/**
 * Pre-order over the tree from one cursor. `enter` reads a node by its `how` and says how its children
 * are read (null: not at all); `pick` reads one child by that rule. Both are records, not closures: a
 * closure that builds the next closure is, to T-31's guard, a walk that calls itself.
 */
function drive<H, R>(root: SyntaxNode, first: H, enter: (node: SyntaxNode, how: H) => R | null,
  pick: (rule: R, child: SyntaxNode, field: string | null) => H | null): void {
  const top = enter(root, first);
  if (top === null) return;
  const cursor = root.walk();
  try {
    if (!cursor.gotoFirstChild()) return;
    const rules: R[] = [top];
    for (;;) {
      const node = cursor.currentNode;
      const how = pick(rules[rules.length - 1]!, node, cursor.currentFieldName);
      const rule = how === null ? null : enter(node, how);
      if (rule !== null && cursor.gotoFirstChild()) {
        rules.push(rule);
        continue;
      }
      while (!cursor.gotoNextSibling()) {
        if (!cursor.gotoParent()) return;
        rules.pop();
        if (rules.length === 0) return;
      }
    }
  } finally {
    cursor.delete();
  }
}

function same(a: SyntaxNode | null, b: SyntaxNode | null): boolean {
  return a !== null && b !== null && a.id === b.id;
}

function* namedChildren(n: SyntaxNode): Generator<SyntaxNode> {
  const cursor = n.walk();
  try {
    if (!cursor.gotoFirstChild()) return;
    do {
      if (cursor.nodeIsNamed) yield cursor.currentNode;
    } while (cursor.gotoNextSibling());
  } finally {
    cursor.delete();
  }
}

/**
 * The column state-map gives a node, counted from 1: py-tree-sitter counts UTF-8 bytes, web-tree-sitter
 * UTF-16 units, so the line's text before the node is measured in bytes. `source` is the whole file the parser
 * read: the root node's own text starts after any leading blank lines or BOM, so its offsets are not the node's.
 */
function byteColumn(node: SyntaxNode, source: string): number {
  const col = node.startPosition.column;
  return Buffer.byteLength(source.slice(node.startIndex - col, node.startIndex), 'utf8') + 1;
}

/** state-map's `_split_repeats`: one qualname twice in a file gets `@<outer line>`, then `:<column>` if still twice. */
function splitRepeats(group: Named[], keep: (n: Named) => boolean, source: string | null): void {
  const count = new Map<string, number>();
  for (const d of group) count.set(d.qual, (count.get(d.qual) ?? 0) + 1);
  const moved: Named[] = [];
  for (const d of group) {
    if ((count.get(d.qual) ?? 0) > 1 && !keep(d)) {
      d.qual = `${d.qual}@${d.outer.startPosition.row + 1}`;
      moved.push(d);
    }
  }
  if (source === null) return;
  const again = new Map<string, number>();
  for (const d of moved) again.set(d.qual, (again.get(d.qual) ?? 0) + 1);
  for (const d of moved) {
    if ((again.get(d.qual) ?? 0) > 1) d.qual = `${d.qual}:${byteColumn(d.node, source)}`;
  }
}

/** The named definitions, ghosts dropped, and each by its own node. */
function finish(found: Named[]): FileNames {
  const all = found.filter((d) => !d.ghost);
  const byNode = new Map<string, Named>();
  for (const d of all) byNode.set(nodeKey(d.node), d);
  return { all, byNode };
}

// ------------------------------------------------------------------ python

const PY_SKIP = new Set(['lambda', 'list_comprehension', 'dictionary_comprehension', 'set_comprehension',
  'generator_expression']);

/** How a Python node is read. `define`: the definition a `decorated_definition` holds, named from `outer`. */
type PyHow =
  | { k: 'walk'; prefix: string; inClass: boolean }
  | { k: 'define'; prefix: string; inClass: boolean; outer: SyntaxNode }
  | { k: 'open'; rule: PyRule };

/** How a Python node's children are read. `body`: only its body, whose children are read by `how`. */
type PyRule =
  | { k: 'all'; how: PyHow }
  | { k: 'body'; how: PyHow }
  | { k: 'decorated'; prefix: string; inClass: boolean; outer: SyntaxNode };

/** Every `def` and `class` in a Python file, named as `co_qualname` names them (state-map's `_walk`/`_define`). */
export function pythonNames(root: SyntaxNode, rel: string): FileNames {
  const all: Named[] = [];
  const isTest = isTestFile(rel);

  const enter = (node: SyntaxNode, start: PyHow): PyRule | null => {
    let how = start;
    for (;;) {
      if (how.k === 'open') return how.rule;
      const { prefix, inClass } = how;
      if (how.k === 'walk') {
        const t = node.type;
        if (t === 'decorated_definition') return { k: 'decorated', prefix, inClass, outer: node };
        if (t === 'function_definition' || t === 'class_definition') {
          how = { k: 'define', prefix, inClass, outer: node };
          continue;
        }
        if (PY_SKIP.has(t)) return null;
        return { k: 'all', how };
      }
      // define
      if (node.type !== 'function_definition' && node.type !== 'class_definition') {
        how = { k: 'walk', prefix, inClass };
        continue;
      }
      const outer = how.outer;
      const nameNode = node.childForFieldName('name');
      if (!nameNode) return null;
      const name = nameNode.text;
      const qual = prefix + name;
      if (node.type === 'class_definition') {
        all.push({ node, outer, qual, name, kind: 'class', stub: false, ghost: false });
        return { k: 'body', how: { k: 'walk', prefix: `${qual}.`, inClass: true } };
      }
      let stub = false;
      if (outer.type === 'decorated_definition') {
        for (const d of namedChildren(outer)) {
          if (d.type !== 'decorator') continue;
          const text = d.text.replace(/^@+/, '').trim();
          if ((text.split('(')[0] ?? '').split('.').pop() === 'overload') stub = true;
        }
      }
      const kind: DefinitionKind = isTest && name.startsWith('test') ? 'test' : inClass ? 'method' : 'function';
      all.push({ node, outer, qual, name, kind, stub, ghost: false });
      if (stub) return null; // (T-58) an @overload stub never runs: no box, and nothing under it is walked
      return { k: 'body', how: { k: 'walk', prefix: `${qual}.<locals>.`, inClass: false } };
    }
  };

  const pick = (rule: PyRule, child: SyntaxNode, field: string | null): PyHow | null => {
    if (rule.k === 'all') return rule.how;
    if (rule.k === 'body') return field === 'body' ? { k: 'open', rule: { k: 'all', how: rule.how } } : null;
    if (child.type === 'decorator') return { k: 'walk', prefix: rule.prefix, inClass: rule.inClass };
    if (field === 'definition') return { k: 'define', prefix: rule.prefix, inClass: rule.inClass, outer: rule.outer };
    return null;
  };

  drive(root, { k: 'walk', prefix: '', inClass: false } as PyHow, enter, pick);
  const fns = all.filter((d) => d.kind !== 'class' && !d.stub);
  // (a test pytest collects, defined twice in its file: the second hides the first, and keeps its node id)
  splitRepeats(fns, (d) => isTest && d.name.startsWith('test'), null);
  splitRepeats(all.filter((d) => d.kind === 'class'), () => false, null);
  for (const d of all) if (d.stub) d.qual = `${d.qual}@${d.outer.startPosition.row + 1}`;
  return finish(all);
}

// ------------------------------------------------------------------ javascript and typescript

const FUNCS = new Set(['arrow_function', 'function_expression', 'function', 'generator_function']);
const DECLS = new Set(['function_declaration', 'generator_function_declaration']);
const CLASSES = new Set(['class_declaration', 'abstract_class_declaration', 'class']);
const TESTS = new Set(['it', 'test', 'bench']);
const SUITES = new Set(['describe', 'suite']);
const HOOKS = new Set(['beforeEach', 'afterEach', 'beforeAll', 'afterAll']);
const WRAPS = new Set(['parenthesized_expression', 'as_expression', 'satisfies_expression', 'non_null_expression']);
/** state-map's DOTTED: Python's `\w` takes any letter or digit, not only ASCII ones */
const DOTTED = /^[A-Za-z_$][\p{L}\p{N}_$]*(\.[A-Za-z_$][\p{L}\p{N}_$]*)+$/u;
const RUNS_NOW = new Set(['forEach', 'map', 'filter', 'reduce', 'reduceRight', 'some', 'every', 'find', 'findIndex',
  'findLast', 'findLastIndex', 'flatMap', 'sort', 'toSorted']);
const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', '0': '\0' };

/** One escaped code point, or the escape as written when there is no such code point (`\u{110000}`). */
function codePoint(written: string, hex: string): string {
  const code = parseInt(hex, 16);
  return code <= 0x10ffff ? String.fromCodePoint(code) : written;
}

/**
 * state-map's `_string`: a string or template literal's value, as the program sees it. (An escape past
 * U+10FFFF stops state-map's map with a ValueError; here it stays as written, so the file is still named.)
 */
function jsString(n: SyntaxNode | null): string | null {
  if (!n || (n.type !== 'string' && n.type !== 'template_string')) return null;
  return n.text.slice(1, -1).replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[^]|\n)/g, (m: string, e: string) => {
    if (e.length > 1 && e[0] === 'u') return codePoint(m, e[1] === '{' ? e.slice(2, -1) : e.slice(1));
    if (e.length > 1 && e[0] === 'x') return codePoint(m, e.slice(1));
    if (e === '\n') return '';
    return ESCAPES[e] ?? e;
  });
}

/** state-map's `_unwrap`: through parentheses, `as`, `satisfies`, `!` and `<T>x`. */
function unwrap(n: SyntaxNode | null): SyntaxNode | null {
  for (;;) {
    if (!n || !(WRAPS.has(n.type) || n.type === 'type_assertion')) return n;
    let pick: SyntaxNode | null = null;
    for (const c of namedChildren(n)) {
      pick = c;
      if (n.type !== 'type_assertion') break;
    }
    if (!pick) return n;
    n = pick;
  }
}

function runsNow(call: SyntaxNode | null): boolean {
  if (!call) return false;
  if (call.type === 'new_expression') return (call.childForFieldName('constructor') ?? call).text === 'Promise';
  const fn = unwrap(call.childForFieldName('function'));
  return fn !== null && fn.type === 'member_expression' && RUNS_NOW.has(fn.childForFieldName('property')?.text ?? '');
}

/** `const x = require("y")`, `const {a} = require("y")`: state-map's `_require`, which walks nothing under it. */
function isRequire(n: SyntaxNode): boolean {
  const value = n.childForFieldName('value');
  const name = n.childForFieldName('name');
  if (!value || value.type !== 'call_expression' || !name) return false;
  const fn = value.childForFieldName('function');
  const args = value.childForFieldName('arguments');
  if (!fn || fn.text !== 'require' || !args) return false;
  let first: SyntaxNode | null = null;
  for (const a of namedChildren(args)) { first = a; break; } // (a loop, so the walk's cursor is deleted: T-38)
  if (!first || first.type !== 'string') return false;
  return name.type === 'identifier' || name.type === 'object_pattern';
}

/** The box a walk is inside: state-map's `Func`, as far as names need it. */
interface Owner {
  qual: string;
  /** a T-58 box: hidden from the names below it (state-map's `Func.hide`) */
  hide: boolean;
  /** the box it was made in (state-map's `Func.up`) */
  up: Owner | null;
  /** the class a method or a function-valued field belongs to (state-map's `Func.cls`): what `this` is in it */
  cls: string | null;
  /** its own node: a `return` is its own when this is the nearest function above it */
  node: SyntaxNode;
}

/** state-map's `_qual`: a function inside a hidden box keeps the name it would have without it. */
function qualOf(owner: Owner | null, name: string): string {
  while (owner && owner.hide) owner = owner.up;
  return owner ? `${owner.qual}.<locals>.${name}` : name;
}

/** state-map's `_last_name`: the last name in an expression (`app` in app.get, `route` in router.route('/x').get). */
function lastName(start: SyntaxNode | null): string {
  let n = start;
  for (;;) {
    n = unwrap(n);
    if (!n) return '<value>';
    if (n.type === 'identifier' || n.type === 'this' || n.type === 'property_identifier') return n.text;
    if (n.type === 'member_expression') return n.childForFieldName('property')?.text ?? '';
    if (n.type !== 'call_expression' && n.type !== 'new_expression') return '<value>';
    n = n.childForFieldName('function') ?? n.childForFieldName('constructor');
  }
}

/**
 * state-map's `_passed_name`: a callback handed over at module level is named by where it goes. The name the
 * call's result is kept in plus the method (Q.superRefine), else the callee's last two names (app.get), or the
 * function called (setTimeout(...)).
 */
function passedName(call: SyntaxNode): string {
  const fn = unwrap(call.childForFieldName('function') ?? call.childForFieldName('constructor'));
  if (!fn) return '<callback>';
  let up = call;
  for (;;) {
    const p = up.parent;
    if (!p) break;
    if ((p.type === 'member_expression' && same(p.childForFieldName('object'), up)) ||
      (p.type === 'call_expression' && same(p.childForFieldName('function'), up)) ||
      WRAPS.has(p.type) || p.type === 'await_expression') {
      up = p;
      continue;
    }
    break;
  }
  const p = up.parent;
  const keptName = p && p.type === 'variable_declarator' && same(p.childForFieldName('value'), up)
    ? p.childForFieldName('name') : null;
  const kept = keptName && keptName.type === 'identifier' ? keptName.text : '';
  if (fn.type !== 'member_expression') return kept || `${lastName(fn)}(...)`;
  const method = fn.childForFieldName('property')?.text ?? '';
  return kept ? `${kept}.${method}` : `${lastName(fn.childForFieldName('object'))}.${method}`;
}

/** state-map's `_own_return`: the return is the box's own, not a callback's inside it. */
function ownReturn(n: SyntaxNode, owner: Owner): boolean {
  let p = n.parent;
  while (p && !FUNCS.has(p.type) && !DECLS.has(p.type) && p.type !== 'method_definition') p = p.parent;
  return p !== null && same(p, owner.node);
}

/** How a function box is made (state-map's `_func` arguments). */
interface FuncSpec {
  qual: string;
  name: string;
  outer: SyntaxNode;
  up: Owner | null;
  kind: DefinitionKind;
  hide: boolean;
  /** recorded only to count in the repeat split: a T-58 box this namer does not name */
  ghost: boolean;
  cls: string | null;
  /** how a computed key (`[k()]() {}`) is read: as the owner's */
  key: JsHow | null;
}

/** How a JavaScript or TypeScript node is read (each is one of state-map's readers, named in its comment below). */
type JsHow =
  | { k: 'walk'; owner: Owner | null; suite: string[] }
  | ({ k: 'func' } & FuncSpec)
  | { k: 'callback'; owner: Owner | null; suite: string[] }
  | { k: 'towards'; target: SyntaxNode; then: JsHow }
  | { k: 'object'; name: string; owner: Owner | null; isNew: boolean; ghost: boolean }
  | { k: 'pair'; name: string; owner: Owner | null; isNew: boolean; ghost: boolean }
  | { k: 'klass'; owner: Owner | null; given: string | null; outer: SyntaxNode | null }
  | { k: 'declarator'; owner: Owner | null }
  | { k: 'open'; rule: JsRule };

/** How a JavaScript or TypeScript node's children are read. */
type JsRule =
  | { k: 'named'; how: JsHow } // every named child
  | { k: 'only'; node: SyntaxNode; how: JsHow } // one child
  // the children in these fields (the body by `body` when given, and a computed key by `key`)
  | { k: 'fields'; fields: string[]; how: JsHow; key: JsHow | null; body: JsHow | null }
  | { k: 'namedExcept'; pat: SyntaxNode | null; how: JsHow }
  | { k: 'towards'; target: SyntaxNode; then: JsHow }
  | { k: 'object'; name: string; owner: Owner | null; isNew: boolean; ghost: boolean }
  | { k: 'pair'; keyNode: SyntaxNode; value: SyntaxNode | null; inner: SyntaxNode | null; name: string; key: string;
    pairNode: SyntaxNode; owner: Owner | null; isNew: boolean; ghost: boolean }
  | { k: 'members'; qual: string; owner: Owner | null }
  | { k: 'testCall'; each: boolean; fn: SyntaxNode; argsNode: SyntaxNode | null; cb: SyntaxNode; step: JsHow;
    owner: Owner | null; suite: string[] };

const jsWalk = (owner: Owner | null, suite: string[] = []): JsHow => ({ k: 'walk', owner, suite });

function jsFunc(qual: string, name: string, outer: SyntaxNode, up: Owner | null, kind: DefinitionKind,
  more: Partial<Pick<FuncSpec, 'hide' | 'ghost' | 'cls' | 'key'>> = {}): JsHow {
  return { k: 'func', qual, name, outer, up, kind, hide: more.hide ?? false, ghost: more.ghost ?? false,
    cls: more.cls ?? null, key: more.key ?? null };
}

/** Down to the object `obj` (through `(…)`, `as const`, …), read there as state-map's `_object`. */
function jsObject(obj: SyntaxNode, name: string, owner: Owner | null, isNew: boolean, ghost: boolean): JsHow {
  return { k: 'towards', target: obj, then: { k: 'object', name, owner, isNew, ghost } };
}

/** state-map's `_test_call`, for Vitest's words: undefined when the call is not a test, a suite or a hook. */
function testCall(n: SyntaxNode, owner: Owner | null, suite: string[]): JsRule | undefined {
  const fn = n.childForFieldName('function');
  if (!fn) return undefined;
  const each = fn.type === 'call_expression'; // it.each(table)("name %s", fn)
  let head = each ? fn.childForFieldName('function') : fn;
  while (head && head.type === 'member_expression') head = head.childForFieldName('object'); // it.only, describe.skip.each
  if (!head || (head.type !== 'identifier' && head.type !== 'property_identifier')) return undefined;
  const word = head.text;
  const argsNode = n.childForFieldName('arguments');
  const args = argsNode ? [...namedChildren(argsNode)].filter((a) => a.type !== 'comment') : [];
  const cb = args.find((a) => FUNCS.has(a.type));
  if (!cb) return undefined;
  let name: string;
  if (HOOKS.has(word)) name = word;
  else if ((TESTS.has(word) || SUITES.has(word)) && args[0]) name = jsString(args[0]) || args[0].text;
  else return undefined;
  let step: JsHow;
  if (SUITES.has(word)) {
    step = { k: 'callback', owner, suite: [...suite, name] };
  } else {
    const outer = n.parent?.type === 'expression_statement' ? n.parent : n;
    step = jsFunc([...suite, name].join(' > '), name, outer, owner, TESTS.has(word) ? 'test' : 'hook');
  }
  return { k: 'testCall', each, fn, argsNode, cb, step, owner, suite };
}

/** Every function, class, method, and Vitest test and hook in a JavaScript or TypeScript file (`text`: all of it). */
export function jsNames(root: SyntaxNode, rel: string, text: string): FileNames {
  const all: Named[] = [];
  const isTest = isTestFile(rel);
  const prod = !isTest;

  const enter = (n: SyntaxNode, start: JsHow): JsRule | null => {
    let how = start;
    for (;;) {
      switch (how.k) {
        case 'open':
          return how.rule;

        // state-map's `_func`: a box of its own; its parameters and body are its own.
        case 'func': {
          all.push({ node: n, outer: how.outer, qual: how.qual, name: how.name, kind: how.kind, stub: false,
            ghost: how.ghost });
          const self: Owner = { qual: how.qual, hide: how.hide, up: how.up, cls: how.cls, node: n };
          // (T-58) () => ({ push() {…} }): the object's functions are boxes of their own, self.push
          const body = prod && how.kind !== 'test' && how.kind !== 'hook' ? unwrap(n.childForFieldName('body')) : null;
          return { k: 'fields', fields: ['parameters', 'body'], how: jsWalk(self), key: how.key,
            body: body && body.type === 'object' ? jsObject(body, how.qual, self, true, true) : null };
        }

        // An unnamed callback: transparent, its body is its owner's (its parameters are not walked).
        case 'callback':
          return { k: 'fields', fields: ['body'], how: jsWalk(how.owner, how.suite), key: null, body: null };

        // Down through wrappers (`(…)`, `as const`, `satisfies`, `!`) to `target`, then `then` there.
        case 'towards':
          if (same(n, how.target)) {
            how = how.then;
            continue;
          }
          return { k: 'towards', target: how.target, then: how.then };

        // state-map's `_object`: its functions are NAME.key, an object in it NAME.key.inner.
        case 'object':
          return { k: 'object', name: how.name, owner: how.owner, isNew: how.isNew, ghost: how.ghost };

        case 'pair': {
          const k = n.childForFieldName('key');
          const v = n.childForFieldName('value');
          if (!k) return null;
          const key = k.type === 'string' ? (jsString(k) ?? k.text) : k.text;
          return { k: 'pair', keyNode: k, value: v, inner: unwrap(v), name: how.name, key, pairNode: n, owner: how.owner,
            isNew: how.isNew, ghost: how.ghost };
        }

        // state-map's `_class`: methods and function-valued fields are `<class>.<name>`.
        case 'klass': {
          const nameNode = n.childForFieldName('name');
          const name = nameNode ? nameNode.text : how.given ?? '<anonymous>';
          const qual = qualOf(how.owner, name);
          all.push({ node: n, outer: how.outer ?? n, qual, name, kind: 'class', stub: false, ghost: false });
          return { k: 'fields', fields: ['body'], how: { k: 'open', rule: { k: 'members', qual, owner: how.owner } },
            key: null, body: null };
        }

        // state-map's `_declarator`.
        case 'declarator': {
          const owner = how.owner;
          if (isRequire(n)) return null;
          const nameNode = n.childForFieldName('name');
          const value = n.childForFieldName('value');
          if (!value) return null;
          if (!nameNode || nameNode.type !== 'identifier') return { k: 'only', node: value, how: jsWalk(owner) };
          const name = nameNode.text;
          const decl = n.parent;
          const outer = decl?.parent?.type === 'export_statement' ? decl.parent : decl ?? n;
          let step: JsHow;
          const obj = unwrap(value);
          if (FUNCS.has(value.type)) {
            step = jsFunc(qualOf(owner, name), name, outer, owner, 'function');
          } else if (CLASSES.has(value.type)) {
            step = { k: 'klass', owner, given: name, outer };
          } else if (obj && obj.type === 'object' && (owner === null || prod)) {
            // A module-level `const X = {…}` is named, its members X.key; through `as const` they are T-58 boxes, hidden
            // from the names inside them. (T-58) One kept in a local in production code is a box this namer does not name.
            step = jsObject(obj, qualOf(owner, name), owner, owner !== null || !same(obj, value), owner !== null);
          } else {
            step = jsWalk(owner);
          }
          return { k: 'only', node: value, how: step };
        }

        // state-map's `_walk`.
        case 'walk': {
          const { owner, suite } = how;
          const t = n.type;
          if (DECLS.has(t)) {
            const name = n.childForFieldName('name')?.text;
            if (name === undefined) return null;
            const outer = n.parent?.type === 'export_statement' ? n.parent : n;
            how = jsFunc(qualOf(owner, name), name, outer, owner, 'function');
            continue;
          }
          if (CLASSES.has(t)) {
            how = { k: 'klass', owner, given: null, outer: n.parent?.type === 'export_statement' ? n.parent : n };
            continue;
          }
          if (t === 'variable_declarator') {
            how = { k: 'declarator', owner };
            continue;
          }
          if (t === 'import_statement') return null;
          if (t === 'export_statement') {
            const value = n.childForFieldName('value');
            if (value && FUNCS.has(value.type)) { // export default function () {}: a box called default
              return { k: 'only', node: value, how: jsFunc(qualOf(owner, 'default'), 'default', n, owner, 'function') };
            }
          }
          if (t === 'for_in_statement' || t === 'catch_clause') {
            const pat = n.childForFieldName(t === 'for_in_statement' ? 'left' : 'parameter');
            return { k: 'namedExcept', pat, how: jsWalk(owner, suite) };
          }
          if (FUNCS.has(t)) {
            const call = n.parent?.type === 'arguments' ? n.parent.parent : null;
            if (owner === null && prod && call && !runsNow(call)) {
              // (T-58) a callback handed over at module level: a box named by its own name, else by where it goes
              const own = n.childForFieldName('name');
              const qual = own ? own.text : passedName(call);
              how = jsFunc(qual, qual.slice(qual.lastIndexOf('.') + 1), n, null, 'function', { hide: true, ghost: true });
              continue;
            }
            how = { k: 'callback', owner, suite };
            continue;
          }
          if (t === 'assignment_expression' && prod) {
            // (T-58) res.send = function () {…}, Foo.prototype.bar = …, module.exports = { a() {…} }: boxes named as
            // written (this.m in a method: <its class>.m), which this namer does not name
            const left = n.childForFieldName('left');
            const right = n.childForFieldName('right');
            const value = unwrap(right);
            if (left?.type === 'member_expression' && DOTTED.test(left.text) && right && value &&
              (FUNCS.has(value.type) || value.type === 'object')) {
              const outer = n.parent?.type === 'expression_statement' ? n.parent : n;
              const lt = left.text;
              let seen = owner;
              while (seen && seen.hide) seen = seen.up;
              const here = owner === null ? null
                : owner.cls !== null ? owner.cls
                  : owner.qual.includes('.prototype.') ? owner.qual.split('.prototype.')[0]!
                    : seen ? seen.qual : null;
              const qual = lt.startsWith('this.') && here ? `${here}.${lt.slice(5)}` : qualOf(owner, lt);
              const then = FUNCS.has(value.type)
                ? jsFunc(qual, left.childForFieldName('property')?.text ?? '', outer, owner, 'function',
                  { hide: true, ghost: true })
                : jsObject(value, qual, owner, true, true);
              return { k: 'only', node: right, how: { k: 'towards', target: value, then } };
            }
          }
          if (t === 'return_statement' && owner !== null && prod && ownReturn(n, owner)) {
            // (T-58) return { push() {…} }: createCart.push, a box this namer does not name
            let first: SyntaxNode | null = null;
            for (const c of namedChildren(n)) { first = c; break; }
            const value = unwrap(first);
            if (first && value && value.type === 'object') {
              return { k: 'only', node: first, how: jsObject(value, owner.qual, owner, true, true) };
            }
          }
          if (t === 'call_expression' && isTest) {
            const handled = testCall(n, owner, suite);
            if (handled !== undefined) return handled;
          }
          return { k: 'named', how: jsWalk(owner, suite) };
        }
      }
    }
  };

  const pick = (rule: JsRule, c: SyntaxNode, field: string | null): JsHow | null => {
    switch (rule.k) {
      case 'named':
        return c.isNamed ? rule.how : null;
      case 'only':
        return same(c, rule.node) ? rule.how : null;
      case 'fields':
        if (field === 'body' && rule.body) return rule.body;
        if (field !== null && rule.fields.includes(field)) return rule.how;
        if (rule.key && field === 'name' && c.type === 'computed_property_name') return rule.key;
        return null;
      case 'namedExcept':
        return c.isNamed && !same(c, rule.pat) ? rule.how : null;
      case 'towards':
        if (same(c, rule.target)) return rule.then;
        return c.startIndex <= rule.target.startIndex && c.endIndex >= rule.target.endIndex && c.isNamed
          ? { k: 'towards', target: rule.target, then: rule.then } : null;
      case 'object': {
        const { name, owner, isNew, ghost } = rule;
        const up = isNew ? owner : null;
        if (!c.isNamed) return null;
        if (c.type === 'pair') return { k: 'pair', name, owner, isNew, ghost };
        if (c.type === 'method_definition') {
          const k = c.childForFieldName('name');
          if (!k) return null;
          const key = k.type === 'string' ? (jsString(k) ?? k.text) : k.text;
          return jsFunc(`${name}.${key}`, key, c, up, 'function', { hide: isNew, ghost, key: jsWalk(owner) });
        }
        if (c.type === 'shorthand_property_identifier') return null;
        return jsWalk(owner);
      }
      case 'pair': {
        const { keyNode: k, value: v, inner, name, key, owner, isNew, ghost } = rule;
        const up = isNew ? owner : null;
        if (same(c, k)) return k.type === 'computed_property_name' ? jsWalk(owner) : null;
        if (!v || !same(c, v)) return null;
        if (FUNCS.has(v.type)) return jsFunc(`${name}.${key}`, key, rule.pairNode, up, 'function', { hide: isNew, ghost });
        if (inner && inner.type === 'object') return jsObject(inner, `${name}.${key}`, owner, isNew, ghost);
        return jsWalk(owner);
      }
      case 'members': {
        const { qual, owner } = rule;
        if (c.type === 'method_definition') {
          const mName = c.childForFieldName('name')?.text;
          return mName === undefined ? null : jsFunc(`${qual}.${mName}`, mName, c, null, 'method', { cls: qual });
        }
        if (c.type === 'public_field_definition' || c.type === 'field_definition') {
          const fName = (c.childForFieldName('name') ?? c.childForFieldName('property'))?.text;
          const v = c.childForFieldName('value');
          if (fName === undefined || !v) return null;
          const step = FUNCS.has(v.type) ? jsFunc(`${qual}.${fName}`, fName, c, null, 'method', { cls: qual }) : jsWalk(owner);
          return { k: 'open', rule: { k: 'only', node: v, how: step } };
        }
        return null; // (static blocks, signatures, index signatures: state-map reads none of them)
      }
      case 'testCall': {
        if (rule.each && same(c, rule.fn)) return jsWalk(rule.owner, rule.suite); // the table's calls
        if (same(c, rule.argsNode)) return { k: 'open', rule: { k: 'only', node: rule.cb, how: rule.step } };
        return null;
      }
    }
  };

  drive(root, jsWalk(null), enter, pick);
  if (!isTest) { // (two tests of one name: Vitest's own "name #2" keeps them apart)
    splitRepeats(all.filter((d) => d.kind !== 'class'), () => false, text);
    splitRepeats(all.filter((d) => d.kind === 'class'), () => false, text);
  }
  return finish(all);
}
