import { statSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import ts from 'typescript';

async function files(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  return (
    await Promise.all(
      entries.map((entry) =>
        entry.name === 'node_modules'
          ? []
          : entry.isDirectory()
            ? files(resolve(directory, entry.name))
            : [resolve(directory, entry.name)],
      ),
    )
  ).flat();
}

const root = resolve(import.meta.dirname, '..');
const failures = [];
const vendor =
  /^(?:@earendil-works\/|@composio\/|@chat-adapter\/|@whiskeysockets\/|@1password\/|@modelcontextprotocol\/|@huggingface\/|@pedrobef\/|@spelling-creator\/|@audio\/|chat$|agent-browser$|posthog-node$|pi-web-access(?:\/|$))/;
const scanned = [
  'src',
  'desktop/main',
  'desktop/preload',
  'desktop/runtime',
  'desktop/ui',
  'evals',
  'extension',
];
const layers = {
  'src/web': ['src/web', 'src/shared'],
  'src/shared': ['src/shared'],
  'src/ports': ['src/ports', 'src/shared'],
  'src/runtime': ['src/runtime', 'src/ports', 'src/shared'],
  'src/providers': ['src/providers', 'src/ports', 'src/shared'],
  'src/server': ['src/server', 'src/ports', 'src/shared'],
  'desktop/preload': ['desktop/preload'],
  'desktop/runtime': ['desktop/runtime', 'src/shared'],
  'desktop/ui': ['desktop/ui', 'src/web', 'src/shared'],
  'desktop/main': ['desktop/main', 'desktop/runtime', 'src/shared'],
  evals: ['evals', 'src/shared', 'src/ports', 'src/providers', 'src/runtime', 'src/server'],
  extension: ['extension'],
};
const composition = ['src/server', 'src/runtime', 'src/providers', 'src/ports', 'src/shared'];
const webFolders = {
  lib: ['lib', 'fonts'],
  ui: ['ui', 'lib'],
  hooks: ['hooks', 'lib'],
  components: ['components', 'hooks', 'ui', 'lib'],
  features: ['features', 'components', 'hooks', 'ui', 'lib'],
};
const bridges = [
  'src/server/feedback-delivery.ts -> src/providers/n8n/feedback.ts',
  'desktop/main/feedback.mjs -> src/server/feedback-delivery.ts',
  'desktop/main/feedback.mjs -> src/server/startup-feedback.ts',
  'desktop/main/engine.mjs -> src/server/index.ts',
  'evals/src/environment.ts -> scripts/local-database.ts',
  'evals/src/stack.ts -> scripts/local-database.ts',
  'evals/tests/harness.test.ts -> tests/runtime-fixtures.ts',
];
const knownEvalsVendorImports = [
  'evals/src/decisions.ts -> @earendil-works/pi-ai',
  'evals/src/decisions.ts -> @earendil-works/pi-coding-agent',
  'evals/src/judge.ts -> @earendil-works/pi-ai',
  'evals/src/judge.ts -> @earendil-works/pi-coding-agent',
  'evals/src/longmemeval-attempt.ts -> @earendil-works/pi-coding-agent',
  'evals/src/spend.ts -> @earendil-works/pi-ai',
];
const knownUpwardWebImports = [
  'src/web/components/account-settings.tsx -> src/web/pages/memory.tsx',
  'src/web/components/account-settings.tsx -> src/web/pages/usage.tsx',
  'src/web/components/account-settings.tsx -> src/web/pages/vault.tsx',
  'src/web/components/account-settings.tsx -> src/web/pages/usage.css',
  'src/web/components/plan-controls.tsx -> src/web/pages/plan-controls.css',
  'src/web/components/private-entry.tsx -> src/web/pages/payment.tsx',
  'src/web/components/settings-nav.tsx -> src/web/pages/usage.css',
  'src/web/features/bots/work-dialog.tsx -> src/web/pages/schedule.tsx',
  'src/web/features/bots/work-dialog.tsx -> src/web/pages/tasks.tsx',
  'src/web/features/bots/work-dialog.tsx -> src/web/pages/tasks.css',
  'src/web/hooks/use-presentations.ts -> src/web/components/message-presentation.tsx',
];
const knownOneUserComponents = [
  'src/web/components/account-settings.tsx',
  'src/web/components/added-skill-review.tsx',
  'src/web/components/app-boundary.tsx',
  'src/web/components/browser-screen.tsx',
  'src/web/components/chrome-activity-banner.tsx',
  'src/web/components/composer/bot-mentions.tsx',
  'src/web/components/composer/index.tsx',
  'src/web/components/composer/voice-recorder.tsx',
  'src/web/components/computer-notice.tsx',
  'src/web/components/computer-use-settings.tsx',
  'src/web/components/delete-plan.tsx',
  'src/web/components/desktop-update-toast.tsx',
  'src/web/components/feedback-discovery.tsx',
  'src/web/components/inline-name.tsx',
  'src/web/components/keep-out-list.tsx',
  'src/web/components/local-files-settings.tsx',
  'src/web/components/manual-mcp-dialog.tsx',
  'src/web/components/meet-nods.tsx',
  'src/web/components/recording-seek.tsx',
  'src/web/components/server-access.tsx',
  'src/web/components/settings-nav.tsx',
  'src/web/components/settings-preferences.tsx',
  'src/web/components/setup-notice.tsx',
  'src/web/components/sidebar.tsx',
  'src/web/components/survey-card.tsx',
  'src/web/components/task-reply.tsx',
  'src/web/components/task-stack.tsx',
  'src/web/components/telegram-setup.tsx',
  'src/web/components/tool-output-retention.tsx',
  'src/web/components/trace-drawer.tsx',
  'src/web/components/turn-status.tsx',
  'src/web/components/vault-card.tsx',
  'src/web/components/vault-details.tsx',
  'src/web/components/vault-import-dialog.tsx',
  'src/web/components/vault-site.tsx',
  'src/web/components/voice-connections.tsx',
  'src/web/components/voice-picker.tsx',
  'src/web/components/voice-settings.tsx',
  'src/web/components/whatsapp-setup.tsx',
];
const exceptions = new Set([
  ...bridges,
  ...knownEvalsVendorImports,
  ...knownUpwardWebImports,
  ...knownOneUserComponents,
]);
const usedExceptions = new Set();
const webImporters = new Map();

function known(entry) {
  if (!exceptions.has(entry)) return false;
  usedExceptions.add(entry);
  return true;
}

function excepted(from, to) {
  return known(`${from} -> ${to}`);
}

function webName(folder, feature) {
  return folder === 'features' ? `web/features/${feature}` : `web/${folder}`;
}

function upwardFix(folder, targetFolder) {
  if (targetFolder === 'features')
    return 'Move this file into the feature when only that feature uses it, or move the piece both need down into web/components.';
  if (folder === 'features')
    return 'Move the shared piece down into web/components, or have the page or root file that uses the feature pass it in.';
  return 'Move the shared piece down into one of them, or have the page pass it in.';
}

function usersOf(file, seen = new Set()) {
  const users = new Set();
  if (seen.has(file)) return users;
  seen.add(file);
  for (const importer of webImporters.get(file) ?? []) {
    const [, , folder, entry] = importer.split('/');
    if (!importer.startsWith('src/web/')) users.add(layerOf(importer));
    else if (entry === undefined) users.add(folder);
    else if (folder === 'features' || folder === 'pages') users.add(`${folder}/${entry}`);
    else if (folder !== 'style-guide') for (const user of usersOf(importer, seen)) users.add(user);
  }
  return users;
}

function layerOf(path) {
  const [top, next] = path.split('/');
  return top === 'src' || top === 'desktop' ? `${top}/${next}` : top;
}

function resolveLocal(fromFile, specifier) {
  if (!specifier.startsWith('.')) return null;
  const base = resolve(dirname(fromFile), specifier);
  const candidates = [
    base,
    base.replace(/\.js$/, '.ts'),
    base.replace(/\.js$/, '.tsx'),
    base.replace(/\.mjs$/, '.mts'),
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.mjs`,
    `${base}.cjs`,
    resolve(base, 'index.ts'),
    resolve(base, 'index.tsx'),
    resolve(base, 'index.mjs'),
    resolve(base, 'index.js'),
  ];
  for (const candidate of candidates) {
    if (statSync(candidate, { throwIfNoEntry: false })?.isFile())
      return relative(root, candidate).replaceAll('\\', '/');
  }
  return null;
}

function isProcessNode(node, source, aliases) {
  if (ts.isIdentifier(node) && (node.text === 'process' || aliases.has(node.text))) return true;
  if (
    ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'globalThis' &&
    node.name.text === 'process'
  )
    return true;
  return node.getText(source) === 'globalThis.process';
}

function readsProcessEnv(node, source, aliases) {
  if (
    ts.isPropertyAccessExpression(node) &&
    node.name.text === 'env' &&
    isProcessNode(node.expression, source, aliases)
  )
    return true;
  if (
    ts.isElementAccessExpression(node) &&
    node.argumentExpression &&
    ts.isStringLiteralLike(node.argumentExpression) &&
    node.argumentExpression.text === 'env' &&
    isProcessNode(node.expression, source, aliases)
  )
    return true;
  if (
    ts.isVariableDeclaration(node) &&
    ts.isObjectBindingPattern(node.name) &&
    node.initializer &&
    isProcessNode(node.initializer, source, aliases) &&
    node.name.elements.some((el) => (el.propertyName ?? el.name).getText(source) === 'env')
  )
    return true;
  if (
    ts.isImportDeclaration(node) &&
    ts.isStringLiteralLike(node.moduleSpecifier) &&
    (node.moduleSpecifier.text === 'node:process' || node.moduleSpecifier.text === 'process') &&
    node.importClause?.namedBindings &&
    ts.isNamedImports(node.importClause?.namedBindings) &&
    node.importClause.namedBindings.elements.some(
      (el) => (el.propertyName ?? el.name).text === 'env',
    )
  )
    return true;
  return false;
}

function processImportAliases(source) {
  const aliases = new Set();
  for (const statement of source.statements) {
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteralLike(statement.moduleSpecifier) &&
      (statement.moduleSpecifier.text === 'node:process' ||
        statement.moduleSpecifier.text === 'process')
    ) {
      const clause = statement.importClause;
      if (clause?.name) aliases.add(clause.name.text);
      if (clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings))
        aliases.add(clause.namedBindings.name.text);
    }
  }
  return aliases;
}

function requireCalls(source) {
  const creators = new Set(['createRequire']);
  const names = new Set(['require']);
  const creates = (node) => {
    if (!ts.isCallExpression(node)) return false;
    const callee = node.expression;
    return ts.isIdentifier(callee)
      ? creators.has(callee.text)
      : ts.isPropertyAccessExpression(callee) && callee.name.text === 'createRequire';
  };
  const visit = (node) => {
    if (ts.isImportSpecifier(node) && node.propertyName?.text === 'createRequire')
      creators.add(node.name.text);
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      creates(node.initializer)
    )
      names.add(node.name.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return (callee) =>
    (ts.isIdentifier(callee) && names.has(callee.text)) ||
    (ts.isPropertyAccessExpression(callee) && callee.name.text === 'require') ||
    creates(callee);
}

function importedModule(node, isRequire) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return node.moduleSpecifier;
  if (ts.isImportTypeNode(node))
    return ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined;
  if (ts.isImportEqualsDeclaration(node))
    return ts.isExternalModuleReference(node.moduleReference)
      ? node.moduleReference.expression
      : undefined;
  if (!ts.isCallExpression(node)) return undefined;
  const callee = node.expression;
  return callee.kind === ts.SyntaxKind.ImportKeyword || isRequire(callee)
    ? node.arguments[0]
    : undefined;
}

function importIsTypeOnly(node) {
  if (ts.isImportTypeNode(node)) return true;
  if (ts.isImportEqualsDeclaration(node)) return node.isTypeOnly;
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause;
    if (!clause) return false;
    if (clause.isTypeOnly) return true;
    if (clause.name) return false;
    const bindings = clause.namedBindings;
    return Boolean(
      bindings &&
      ts.isNamedImports(bindings) &&
      bindings.elements.length &&
      bindings.elements.every((el) => el.isTypeOnly),
    );
  }
  if (ts.isExportDeclaration(node)) {
    if (node.isTypeOnly) return true;
    const clause = node.exportClause;
    return Boolean(
      clause &&
      ts.isNamedExports(clause) &&
      clause.elements.length &&
      clause.elements.every((el) => el.isTypeOnly),
    );
  }
  return false;
}

const scannedFiles = (await Promise.all(scanned.map((dir) => files(resolve(root, dir)))))
  .flat()
  .filter(
    (file) => /\.[cm]?[jt]sx?$/.test(file) && !file.endsWith('.d.ts') && !file.endsWith('.d.mts'),
  );

const runtimeGraph = new Map();

for (const file of scannedFiles) {
  const name = relative(root, file).replaceAll('\\', '/');
  const layer = layerOf(name);
  const source = ts.createSourceFile(
    file,
    await readFile(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const problem = (message) => failures.push(`${name}: ${message}`);
  const runtimeEdges = new Set();
  const processAliases = processImportAliases(source);
  const isRequire = requireCalls(source);

  function inspect(node) {
    const literal = importedModule(node, isRequire);
    if (literal && ts.isStringLiteralLike(literal)) {
      const dependency = literal.text;
      if (vendor.test(dependency) && layer !== 'src/providers' && !excepted(name, dependency))
        problem(
          `Vendor dependency ${dependency} belongs in providers. Import it in src/providers and reach it through a port in src/ports.`,
        );
      if (
        /^posthog-js(?:\/|$)/.test(dependency) &&
        name !== 'src/web/lib/analytics-client.ts' &&
        name !== 'src/web/lib/analytics.ts'
      )
        problem(
          `Analytics SDK ${dependency} belongs in web/lib/analytics-client.ts. Call captureAnalytics from web/lib/analytics.ts instead.`,
        );
      if (dependency.startsWith('.')) {
        const resolved = resolveLocal(file, dependency);
        if (resolved && !importIsTypeOnly(node)) runtimeEdges.add(resolved);
        if (resolved?.startsWith('src/web/') && resolved !== name)
          webImporters.set(resolved, (webImporters.get(resolved) ?? new Set()).add(name));
        const target =
          resolved ?? relative(root, resolve(dirname(file), dependency)).replaceAll('\\', '/');
        const allowed = (name === 'src/server/composition.ts' ? composition : layers[layer]) ?? [];
        const targetLayer = layerOf(target);
        if (!allowed.includes(targetLayer)) {
          if (!excepted(name, target))
            problem(
              `Import of ${dependency} crosses the ${layer} boundary. ${layer} can import only from ${allowed.join(', ') || 'nothing'}. Move the shared code into one of them, or have a caller that may import it pass it in.`,
            );
        } else if (layer === 'src/web' && targetLayer === 'src/web') {
          const [, , folder, feature] = name.split('/');
          const [, , targetFolder, targetFeature] = target.split('/');
          const below = webFolders[folder];
          if (below && !below.includes(targetFolder)) {
            if (!excepted(name, target))
              problem(
                `Import of ${dependency} reaches up from ${webName(folder, feature)}, which can import only from ${below.map((item) => webName(item, feature)).join(', ')} and shared. ${upwardFix(folder, targetFolder)}`,
              );
          } else if (
            folder === 'features' &&
            targetFolder === 'features' &&
            feature !== targetFeature
          )
            problem(
              `Import of ${dependency} reaches from web/features/${feature} into web/features/${targetFeature}. A feature never imports another feature. Move what both need down into web/components, or have the page or root file that uses both pass it in.`,
            );
        }
      }
    }
    if (
      readsProcessEnv(node, source, processAliases) &&
      ['src/runtime', 'src/ports', 'src/shared', 'src/web', 'desktop/ui'].includes(layer)
    )
      problem(
        'Environment configuration belongs in server composition. Read it in src/server/composition.ts and pass the value in.',
      );
    ts.forEachChild(node, inspect);
  }
  inspect(source);
  runtimeGraph.set(name, [...runtimeEdges]);
}

for (const file of [...runtimeGraph.keys()].sort()) {
  if (!file.startsWith('src/web/components/')) continue;
  const users = [...usersOf(file)].sort();
  if (users.length > 1 || known(file)) continue;
  failures.push(
    users.length
      ? `${file}: Only ${users[0]} uses this file, and web/components holds what two or more features or pages use. Move it into the feature that uses it (src/web/features/<name>), or beside the page that uses it.`
      : `${file}: No feature or page uses this file, and web/components holds what two or more features or pages use. Delete it, or move it into the feature it belongs to (src/web/features/<name>).`,
  );
}

for (const pair of exceptions) {
  if (!usedExceptions.has(pair))
    failures.push(
      `Exception "${pair}" ${pair.includes(' -> ') ? 'is no longer used' : 'no longer has fewer than two users'}. Remove it from scripts/check-architecture.mjs.`,
    );
}

const cycleFix =
  'Move what both need into a module that imports neither, or import only types with `import type`.';
let tarjanIndex = 0;
const indices = new Map();
const lowlink = new Map();
const onStack = new Set();
const stack = [];

function strongConnect(node) {
  indices.set(node, tarjanIndex);
  lowlink.set(node, tarjanIndex);
  tarjanIndex++;
  stack.push(node);
  onStack.add(node);
  for (const next of runtimeGraph.get(node) ?? []) {
    if (!runtimeGraph.has(next)) continue;
    if (!indices.has(next)) {
      strongConnect(next);
      lowlink.set(node, Math.min(lowlink.get(node), lowlink.get(next)));
    } else if (onStack.has(next)) {
      lowlink.set(node, Math.min(lowlink.get(node), indices.get(next)));
    }
  }
  if (lowlink.get(node) === indices.get(node)) {
    const scc = [];
    let member;
    do {
      member = stack.pop();
      onStack.delete(member);
      scc.push(member);
    } while (member !== node);
    if (scc.length > 1)
      failures.push(`Runtime circular dependency: ${scc.reverse().join(' <-> ')}. ${cycleFix}`);
    else if ((runtimeGraph.get(node) ?? []).includes(node))
      failures.push(`Runtime circular dependency: ${node} <-> ${node}. ${cycleFix}`);
  }
}

for (const node of runtimeGraph.keys()) {
  if (!indices.has(node)) strongConnect(node);
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else console.log('Architecture boundaries passed.');
