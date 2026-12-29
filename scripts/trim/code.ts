import { parseSync } from 'vite';

export type Cuts = {
  drop?: (string | [string, number])[];
  swap?: [string, string, number?][];
};

function body(code: string) {
  const { program, errors } = parseSync('module.js', code, { sourceType: 'unambiguous' });
  if (errors.length) throw new Error(errors[0].message);
  return program.body;
}

function without(code: string, ranges: [number, number][]) {
  let kept = '';
  let from = 0;
  for (const [start, end] of ranges.sort((a, b) => a[0] - b[0])) {
    if (start < from) continue;
    kept += code.slice(from, start);
    from = end;
  }
  return kept + code.slice(from);
}

export function cut(code: string, { drop = [], swap = [] }: Cuts) {
  for (const [from, to, times = 1] of swap) {
    const found = code.split(from).length - 1;
    if (found !== times) throw new Error(`found ${found} of ${times}: ${from.slice(0, 80)}`);
    code = code.replaceAll(from, () => to);
  }
  const wanted = new Map(drop.map((item) => (typeof item === 'string' ? [item, 1] : item)));
  const ranges = new Map([...wanted.keys()].map((start) => [start, [] as [number, number][]]));
  const visit = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (/(?:Statement|Declaration|Definition|SwitchCase)$/.test(node.type)) {
      const start = [...wanted.keys()].find((text) => code.startsWith(text, node.start));
      if (start) return void ranges.get(start)!.push([node.start, node.end]);
    }
    for (const key in node) if (key !== 'type') visit(node[key]);
  };
  if (drop.length) visit(body(code));
  for (const [start, times] of wanted) {
    const found = ranges.get(start)!.length;
    if (found !== times) throw new Error(`found ${found} of ${times}: ${start.slice(0, 80)}`);
  }
  return without(code, [...ranges.values()].flat());
}

function pure(node: any): boolean {
  switch (node?.type) {
    case undefined:
    case 'Literal':
    case 'Identifier':
    case 'ThisExpression':
    case 'FunctionExpression':
    case 'ArrowFunctionExpression':
      return true;
    case 'ClassExpression':
      return node.body.body.every(
        (part: any) =>
          part.type === 'MethodDefinition' ||
          (part.type === 'PropertyDefinition' && (!part.static || pure(part.value))),
      );
    case 'ArrayExpression':
      return node.elements.every(pure);
    case 'ObjectExpression':
      return node.properties.every(
        (part: any) =>
          part.type === 'Property' && (!part.computed || pure(part.key)) && pure(part.value),
      );
    case 'NewExpression':
      return (
        /^(?:Set|Map|WeakMap|WeakSet|\w+Array)$/.test(node.callee.name) &&
        node.arguments.every(pure)
      );
    case 'TemplateLiteral':
      return node.expressions.every(pure);
    case 'MemberExpression':
      return pure(node.object) && (!node.computed || pure(node.property));
    case 'UnaryExpression':
      return pure(node.argument);
    case 'BinaryExpression':
    case 'LogicalExpression':
      return pure(node.left) && pure(node.right);
    case 'ConditionalExpression':
      return pure(node.test) && pure(node.consequent) && pure(node.alternate);
    default:
      return false;
  }
}

function named(node: any): string | null {
  switch (node.type) {
    case 'FunctionDeclaration':
    case 'ClassDeclaration':
      return node.id.name;
    case 'MethodDefinition':
    case 'PropertyDefinition':
      if (node.computed || (node.type === 'PropertyDefinition' && !pure(node.value))) return null;
      return (node.key.type === 'PrivateIdentifier' ? '#' : '') + (node.key.name ?? node.key.value);
    case 'VariableDeclaration': {
      const [{ id, init }] = node.declarations;
      return node.declarations.length === 1 && id.type === 'Identifier' && init && pure(init)
        ? id.name
        : null;
    }
    case 'Property':
      return node.method && pure(node.value) ? node.key.name : null;
    case 'ExpressionStatement': {
      const { type, operator, left, right, callee, arguments: args } = node.expression;
      if (type === 'CallExpression')
        return callee.object?.name === 'Object' &&
          callee.property.name === 'defineProperty' &&
          args[0].property?.name === 'prototype' &&
          pure(args[2])
          ? args[1].value
          : null;
      if (type !== 'AssignmentExpression' || operator !== '=' || left.computed) return null;
      const name = left.property?.name;
      return name &&
        (right.name === name ||
          (left.object.type === 'ThisExpression' && /Function/.test(right.type)) ||
          (left.object.property?.name === 'prototype' && pure(right)))
        ? name
        : null;
    }
    default:
      return null;
  }
}

export function shake(code: string, roots: string[], removed?: Set<string>) {
  const used = new Set(['constructor', 'toString', 'toJSON', 'valueOf', 'then', ...roots]);
  const idle = new Map<string, any[]>();
  const queue: any[] = [];
  const imports: any[] = [];
  const use = (name: string) => {
    if (used.has(name)) return;
    used.add(name);
    queue.push(...(idle.get(name) ?? []));
    idle.delete(name);
  };
  const visit = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'ImportDeclaration') return void imports.push(node);
    const name = node.type ? named(node) : null;
    if (name === null || used.has(name)) enter(node);
    else idle.set(name, [...(idle.get(name) ?? []), node]);
  };
  const enter = (node: any) => {
    if (node.type === 'AssignmentExpression' && node.left.property?.name === 'prototype')
      for (const part of node.right.properties ?? []) part.method = true;
    if (node.type === 'Identifier') use(node.name);
    else if (node.type === 'PrivateIdentifier') use(`#${node.name}`);
    else if (node.type === 'Literal' && typeof node.value === 'string') use(node.value);
    else for (const key in node) if (key !== 'type') visit(node[key]);
  };
  visit(body(code));
  while (queue.length) enter(queue.pop());
  for (const name of idle.keys()) removed?.add(name);
  const unread = imports.flatMap((node) => {
    const names = node.specifiers.filter(({ local }: any) => !used.has(local.name));
    if (names.length && names.length === node.specifiers.length) return [node];
    return names.filter(({ type }: any) => type === 'ImportSpecifier');
  });
  return without(
    code,
    [...idle.values(), unread]
      .flat()
      .map(({ type, start, end }) => [
        start,
        /^(?:Property|ImportSpecifier)$/.test(type)
          ? end + /^\s*,?/.exec(code.slice(end, end + 99))![0].length
          : end,
      ]),
  );
}

export function called(code: string, names: Iterable<string>) {
  return [...names].filter(
    (name) =>
      new RegExp(`[^?]\\.${name}\\(`).test(code) &&
      !new RegExp(`\\b${name}(?: = |: |\\([^)]*\\) \\{)`).test(code),
  );
}

function bound(node: any, names: Set<string>) {
  if (!node || typeof node !== 'object') return names;
  if (/^(?:Function|Class)Declaration$/.test(node.type)) return names.add(node.id.name);
  if (/Function/.test(node.type)) return names;
  if (node.type === 'VariableDeclarator') free(node.id, (name) => names.add(name));
  if (node.type === 'CatchClause') free(node.param, (name) => names.add(name));
  for (const key in node) bound(node[key], names);
  return names;
}

function free(
  node: any,
  found: (name: string, node: any, parent: any) => void,
  hidden = new Set(['arguments']),
  parent?: any,
) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'Identifier') {
    if (!hidden.has(node.name)) found(node.name, node, parent);
    return;
  }
  if (/Function/.test(node.type)) {
    hidden = bound(node.body, new Set(hidden));
    free(node.params, (name) => hidden.add(name));
  }
  for (const key in node)
    if (!/^(?:key|property|label)$/.test(key) || node.computed)
      free(node[key], found, hidden, node.type ? node : parent);
}

export function missing(code: string, original: string) {
  const [now, before] = [code, original].map((text) => {
    const program = body(text);
    const names = new Set<string>();
    free(program, (name) => names.add(name), bound(program, new Set()));
    return names;
  });
  return [...now].filter((name) => !before.has(name));
}

function units(code: string) {
  return body(code).map((node: any) => {
    const uses = new Set<string>();
    free(node, (name) => uses.add(name));
    return { node, uses, names: bound([node], new Set()), text: code.slice(node.start, node.end) };
  });
}

function owners(list: ReturnType<typeof units>) {
  return new Map(list.flatMap((unit) => [...unit.names].map((name) => [name, unit] as const)));
}

export function split(code: string, small: string, from: string) {
  const smallUnits = units(small);
  const smallOwners = owners(smallUnits);
  const live = new Set(
    smallUnits.filter(({ node, names }) => !names.size || node.type.startsWith('Export')),
  );
  for (const { uses } of live)
    for (const name of uses) if (smallOwners.has(name)) live.add(smallOwners.get(name)!);
  const kept = new Set([...live].map(({ text }) => text));
  const all = units(code);
  const allOwners = owners(all);
  const shared = new Set(all.filter(({ text }) => kept.has(text)));
  const lacks = (name: string) => allOwners.has(name) && !shared.has(allOwners.get(name)!);
  for (let size = -1; size !== shared.size;) {
    size = shared.size;
    for (const unit of shared) if ([...unit.uses].some(lacks)) shared.delete(unit);
  }
  const imports = new Set<string>();
  const setters = new Set<string>();
  const edits: [number, number, string][] = [...shared].map(({ node }) => [
    node.start,
    node.end,
    '',
  ]);
  for (const unit of all)
    if (!shared.has(unit))
      free(unit.node, (name, node, parent) => {
        if (!allOwners.has(name) || lacks(name)) return;
        if (parent?.left !== node || parent.type !== 'AssignmentExpression')
          return void imports.add(name);
        if (parent.operator !== '=') throw new Error(`cannot share ${name}`);
        setters.add(name);
        edits.push([parent.start, parent.right.start, `set_${name}(`]);
        edits.push([parent.end, parent.end, ')']);
      });
  let rest = '';
  let at = 0;
  for (const [start, end, text] of edits.sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    rest += code.slice(at, start) + text;
    at = end;
  }
  const names = [...imports, ...[...setters].map((name) => `set_${name}`)].join(', ');
  return {
    common: `${small}
export { ${[...imports].join(', ')} };
${[...setters].map((name) => `export function set_${name}(value) { return (${name} = value); }`).join('\n')}`,
    rest: `import { ${names} } from ${JSON.stringify(from)};
${rest}${code.slice(at)}`,
  };
}
