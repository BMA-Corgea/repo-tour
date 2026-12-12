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
 * over at module level, `x.y = function`, an object returned or kept in a local, `() => ({…})`.
 * They are transparent: a function inside one is named as if it were not there, which is how
 * state-map names it too. Mocha's and node:test's extra test words are not named either.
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

/** state-map's `_split_repeats`: one qualname twice in a file gets `@<outer line>`, then `:<column>` if still twice. */
function splitRepeats(group: Named[], keep: (n: Named) => boolean, columns: boolean): void {
  const count = new Map<string, number>();
  for (const d of group) count.set(d.qual, (count.get(d.qual) ?? 0) + 1);
  const moved: Named[] = [];
  for (const d of group) {
    if ((count.get(d.qual) ?? 0) > 1 && !keep(d)) {
      d.qual = `${d.qual}@${d.outer.startPosition.row + 1}`;
      moved.push(d);
    }
  }
  if (!columns) return;
  const again = new Map<string, number>();
  for (const d of moved) again.set(d.qual, (again.get(d.qual) ?? 0) + 1);
  for (const d of moved) {
    if ((again.get(d.qual) ?? 0) > 1) d.qual = `${d.qual}:${d.node.startPosition.column + 1}`;
  }
}

function finish(all: Named[]): FileNames {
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
        all.push({ node, outer, qual, name, kind: 'class', stub: false });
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
      all.push({ node, outer, qual, name, kind, stub });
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
  splitRepeats(fns, (d) => isTest && d.name.startsWith('test'), false);
  splitRepeats(all.filter((d) => d.kind === 'class'), () => false, false);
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
const DOTTED = /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)+$/;
const RUNS_NOW = new Set(['forEach', 'map', 'filter', 'reduce', 'reduceRight', 'some', 'every', 'find', 'findIndex',
  'findLast', 'findLastIndex', 'flatMap', 'sort', 'toSorted']);
const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', '0': '\0' };

/** state-map's `_string`: a string or template literal's value, as the program sees it. */
function jsString(n: SyntaxNode | null): string | null {
  if (!n || (n.type !== 'string' && n.type !== 'template_string')) return null;
  return n.text.slice(1, -1).replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[^]|\n)/g, (_m, e: string) => {
    if (e.length > 1 && e[0] === 'u') return String.fromCodePoint(parseInt(e[1] === '{' ? e.slice(2, -1) : e.slice(1), 16));
    if (e.length > 1 && e[0] === 'x') return String.fromCodePoint(parseInt(e.slice(1), 16));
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

interface Owner {
  qual: string;
  /** a T-58 box (here: a member of a module-level `const X = {…} as const`): hidden from the names below it */
  hide: boolean;
  up: Owner | null;
}

/** state-map's `_qual`: a function inside a hidden box keeps the name it would have without it. */
function qualOf(owner: Owner | null, name: string): string {
  while (owner && owner.hide) owner = owner.up;
  return owner ? `${owner.qual}.<locals>.${name}` : name;
}

/** How a JavaScript or TypeScript node is read (each is one of state-map's readers, named in its comment below). */
type JsHow =
  | { k: 'walk'; owner: Owner | null; suite: string[] }
  | { k: 'func'; qual: string; name: string; outer: SyntaxNode; up: Owner | null; kind: DefinitionKind; hide: boolean;
    key: JsHow | null }
  | { k: 'callback'; owner: Owner | null; suite: string[] }
  | { k: 'hidden'; owner: Owner | null }
  | { k: 'towards'; target: SyntaxNode; then: JsHow }
  | { k: 'object'; name: string; owner: Owner | null; isNew: boolean }
  | { k: 'pair'; name: string; owner: Owner | null; isNew: boolean }
  | { k: 'klass'; owner: Owner | null; given: string | null; outer: SyntaxNode | null }
  | { k: 'declarator'; owner: Owner | null }
  | { k: 'open'; rule: JsRule };

/** How a JavaScript or TypeScript node's children are read. */
type JsRule =
  | { k: 'named'; how: JsHow } // every named child
  | { k: 'only'; node: SyntaxNode; how: JsHow } // one child
  | { k: 'fields'; fields: string[]; how: JsHow; key: JsHow | null } // the children in these fields (and a computed key)
  | { k: 'namedExcept'; pat: SyntaxNode | null; how: JsHow }
  | { k: 'towards'; target: SyntaxNode; then: JsHow }
  | { k: 'object'; name: string; owner: Owner | null; isNew: boolean }
  | { k: 'pair'; keyNode: SyntaxNode; value: SyntaxNode | null; inner: SyntaxNode | null; name: string; key: string;
    pairNode: SyntaxNode; owner: Owner | null; isNew: boolean }
  | { k: 'members'; qual: string; owner: Owner | null }
  | { k: 'testCall'; each: boolean; fn: SyntaxNode; argsNode: SyntaxNode | null; cb: SyntaxNode; step: JsHow;
    owner: Owner | null; suite: string[] };

const jsWalk = (owner: Owner | null, suite: string[] = []): JsHow => ({ k: 'walk', owner, suite });

function jsFunc(qual: string, name: string, outer: SyntaxNode, up: Owner | null, kind: DefinitionKind,
  hide = false, key: JsHow | null = null): JsHow {
  return { k: 'func', qual, name, outer, up, kind, hide, key };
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

/** Every function, class, method, and Vitest test and hook in a JavaScript or TypeScript file. */
export function jsNames(root: SyntaxNode, rel: string): FileNames {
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
          all.push({ node: n, outer: how.outer, qual: how.qual, name: how.name, kind: how.kind, stub: false });
          const self: Owner = { qual: how.qual, hide: how.hide, up: how.up };
          return { k: 'fields', fields: ['parameters', 'body'], how: jsWalk(self), key: how.key };
        }

        // An unnamed callback: transparent, its body is its owner's (its parameters are not walked).
        case 'callback':
          return { k: 'fields', fields: ['body'], how: jsWalk(how.owner, how.suite), key: null };

        // A T-58 box this ticket does not name (a module-level callback): its parameters and body are walked as its owner's.
        case 'hidden':
          return { k: 'fields', fields: ['parameters', 'body'], how: jsWalk(how.owner), key: null };

        // Down through wrappers (`(…)`, `as const`, `satisfies`, `!`) to `target`, then `then` there.
        case 'towards':
          if (same(n, how.target)) {
            how = how.then;
            continue;
          }
          return { k: 'towards', target: how.target, then: how.then };

        // state-map's `_object` for a module-level `const NAME = {…}`: its functions are NAME.key, an object in it NAME.key.inner.
        case 'object':
          return { k: 'object', name: how.name, owner: how.owner, isNew: how.isNew };

        case 'pair': {
          const k = n.childForFieldName('key');
          const v = n.childForFieldName('value');
          if (!k) return null;
          const key = k.type === 'string' ? (jsString(k) ?? k.text) : k.text;
          return { k: 'pair', keyNode: k, value: v, inner: unwrap(v), name: how.name, key, pairNode: n, owner: how.owner,
            isNew: how.isNew };
        }

        // state-map's `_class`: methods and function-valued fields are `<class>.<name>`.
        case 'klass': {
          const nameNode = n.childForFieldName('name');
          const name = nameNode ? nameNode.text : how.given ?? '<anonymous>';
          const qual = qualOf(how.owner, name);
          all.push({ node: n, outer: how.outer ?? n, qual, name, kind: 'class', stub: false });
          return { k: 'fields', fields: ['body'], how: { k: 'open', rule: { k: 'members', qual, owner: how.owner } }, key: null };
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
          } else if (obj && obj.type === 'object' && owner === null) {
            // a module-level `const X = {…}`; through `as const` it is a T-58 box, hidden from the names inside it
            step = { k: 'towards', target: obj, then: { k: 'object', name: qualOf(owner, name), owner, isNew: !same(obj, value) } };
          } else {
            // (an object kept in a local, in production code: a T-58 box this ticket does not name)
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
            how = owner === null && prod && call && !runsNow(call)
              ? { k: 'hidden', owner: null } // (T-58: a module-level callback)
              : { k: 'callback', owner, suite };
            continue;
          }
          if (t === 'call_expression' && isTest) {
            const handled = testCall(n, owner, suite);
            if (handled !== undefined) return handled;
          }
          if (t === 'assignment_expression' && prod) {
            // (T-58) res.send = function () {…}, module.exports = {…}: boxes this ticket does not name; what is in them is
            // named as its owner's, as state-map names it
            const left = n.childForFieldName('left');
            const right = n.childForFieldName('right');
            const value = unwrap(right);
            if (left?.type === 'member_expression' && DOTTED.test(left.text) && value && FUNCS.has(value.type) && right) {
              return { k: 'only', node: right, how: { k: 'towards', target: value, then: { k: 'hidden', owner } } };
            }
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
        const { name, owner, isNew } = rule;
        const up = isNew ? owner : null;
        if (!c.isNamed) return null;
        if (c.type === 'pair') return { k: 'pair', name, owner, isNew };
        if (c.type === 'method_definition') {
          const k = c.childForFieldName('name');
          if (!k) return null;
          const key = k.type === 'string' ? (jsString(k) ?? k.text) : k.text;
          return jsFunc(`${name}.${key}`, key, c, up, 'function', isNew, jsWalk(owner));
        }
        if (c.type === 'shorthand_property_identifier') return null;
        return jsWalk(owner);
      }
      case 'pair': {
        const { keyNode: k, value: v, inner, name, key, owner, isNew } = rule;
        const up = isNew ? owner : null;
        if (same(c, k)) return k.type === 'computed_property_name' ? jsWalk(owner) : null;
        if (!v || !same(c, v)) return null;
        if (FUNCS.has(v.type)) return jsFunc(`${name}.${key}`, key, rule.pairNode, up, 'function', isNew);
        if (inner && inner.type === 'object') {
          return { k: 'towards', target: inner, then: { k: 'object', name: `${name}.${key}`, owner, isNew } };
        }
        return jsWalk(owner);
      }
      case 'members': {
        const { qual, owner } = rule;
        if (c.type === 'method_definition') {
          const mName = c.childForFieldName('name')?.text;
          return mName === undefined ? null : jsFunc(`${qual}.${mName}`, mName, c, null, 'method');
        }
        if (c.type === 'public_field_definition' || c.type === 'field_definition') {
          const fName = (c.childForFieldName('name') ?? c.childForFieldName('property'))?.text;
          const v = c.childForFieldName('value');
          if (fName === undefined || !v) return null;
          const step = FUNCS.has(v.type) ? jsFunc(`${qual}.${fName}`, fName, c, null, 'method') : jsWalk(owner);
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
    splitRepeats(all.filter((d) => d.kind !== 'class'), () => false, true);
    splitRepeats(all.filter((d) => d.kind === 'class'), () => false, true);
  }
  return finish(all);
}
