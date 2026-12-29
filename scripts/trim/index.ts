import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { build, minify, type Plugin, type Rolldown } from 'vite';
import { called, cut, shake, type Cuts } from './code.ts';
import { editorParts } from './editor.ts';
import { emoji } from './emoji.ts';
import { lottie } from './lottie.ts';
import { lop, mammoth } from './mammoth.ts';
import { pdf } from './pdf.ts';
import { posthog, posthogCommon } from './posthog.ts';
import { shiki, shikiEngine, shikiLanguages, shikiThemes } from './shiki.ts';
import { xlsx } from './xlsx.ts';

type Bundle = { entry: string; roots: string[]; removed?: Set<string> };

export type Trim = {
  name: string;
  version: string;
  bundle?: Record<string, Bundle>;
  replace?: Record<string, string>;
  edit?: Record<string, Cuts>;
  alias?: Record<string, string>;
  uses?(code: string): boolean;
  rewrite?(
    path: string,
    query: string,
    emit: (name: string, source: string) => string,
  ): string | null | Promise<string | null>;
};

const trims: Trim[] = [
  emoji,
  mammoth,
  lop,
  shiki,
  shikiLanguages,
  shikiThemes,
  shikiEngine,
  lottie,
  xlsx,
  pdf,
  posthog,
  posthogCommon,
];
const modules = join(import.meta.dirname, '../../node_modules');
const location = /^.*[\\/]node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)[\\/]([^?]+)(\?.*)?$/;

function find(id: string | undefined) {
  const [, name, path, query = ''] = location.exec(id ?? '') ?? [];
  const trim = trims.find((item) => item.name === name?.replaceAll('\\', '/'));
  return trim ? { trim, path: path.replaceAll('\\', '/'), query } : null;
}

function licenses() {
  const names = new Map<string, string[]>();
  for (const { name, version } of [...trims, ...editorParts]) {
    const folder = join(modules, name);
    const file = readdirSync(folder).find((item) => /^licen[cs]e/i.test(item));
    if (!file) throw new Error(`${name} has no license file.`);
    const text = readFileSync(join(folder, file), 'utf8').trim();
    names.set(text, [...(names.get(text) ?? []), `${name} ${version}`]);
  }
  return Array.from(
    names,
    ([text, list]) => `${list.join('\n')}\n\nMade smaller for Nod.\n\n${text}\n`,
  ).join(`\n${'-'.repeat(80)}\n\n`);
}

async function bundle({ entry, roots, removed = new Set() }: Bundle, query: string) {
  const { output } = (await build({
    configFile: false,
    logLevel: 'warn',
    publicDir: false,
    plugins: [trimLibraries()],
    build: {
      minify: false,
      write: false,
      rolldownOptions: {
        input: join(import.meta.dirname, entry),
        preserveEntrySignatures: 'strict',
        output: { format: query ? 'iife' : 'es' },
      },
    },
  })) as Rolldown.RolldownOutput;
  const code = shake(output[0].code, roots);
  const lost = called(code, removed);
  if (lost.length) throw new Error(`it still calls ${lost.join(', ')}`);
  return query ? `export default ${JSON.stringify((await minify(entry, code)).code)};` : code;
}

export function trimLibraries(): Plugin {
  const unused = new Map<Trim, Set<string>>();
  const callers = new Set<Trim>();
  const locate = (id: string | undefined) => {
    const found = find(id);
    if (!found || found.trim.bundle?.[found.path + found.query]) return null;
    const { trim } = found;
    if (!unused.has(trim))
      unused.set(
        trim,
        new Set([...Object.keys(trim.replace ?? {}), ...Object.keys(trim.edit ?? {})]),
      );
    return found;
  };
  return {
    name: 'nod-trim-libraries',
    apply: 'build',
    enforce: 'pre',
    buildStart() {
      unused.clear();
      callers.clear();
      for (const { name, version } of trims) {
        const installed = JSON.parse(readFileSync(join(modules, name, 'package.json'), 'utf8'));
        if (installed.version !== version)
          this.error(
            `scripts/trim cuts ${name} ${version} down for the web build, but ${installed.version} is installed. Update its trim and compare its output before changing the version.`,
          );
      }
    },
    resolveId(source, importer) {
      for (const { alias } of trims) if (alias?.[source]) return alias[source];
      const found = locate(importer);
      const file = found?.trim.replace?.[source];
      if (!found || !file) return null;
      unused.get(found.trim)!.delete(source);
      return join(import.meta.dirname, file);
    },
    async load(id) {
      const found = find(id);
      if (!found) return null;
      const { bundle: bundles, rewrite } = found.trim;
      const part = bundles?.[found.path + found.query];
      if (part && found.trim.uses) unused.set(found.trim, new Set(['its caller']));
      const emit = (name: string, source: string) =>
        `/${this.getFileName(this.emitFile({ type: 'asset', name, source }))}`;
      try {
        const code = part
          ? await bundle(part, found.query)
          : await rewrite?.(found.path, found.query, emit);
        return code ? { code, moduleType: 'js', map: null } : null;
      } catch (error) {
        return this.error(`scripts/trim no longer matches ${id}: ${(error as Error).message}`);
      }
    },
    transform(code, id) {
      const found = locate(id);
      const cuts = found?.trim.edit?.[found.path];
      if (found) unused.get(found.trim)!.delete(found.path);
      try {
        if (!found) for (const trim of trims) if (trim.uses?.(code)) callers.add(trim);
        return cuts ? { code: cut(code, cuts), map: null } : null;
      } catch (error) {
        return this.error(`scripts/trim no longer matches ${id}: ${(error as Error).message}`);
      }
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        name: 'trimmed-library-licenses.txt',
        source: licenses(),
      });
    },
    buildEnd(error) {
      if (error) return;
      for (const [trim, parts] of unused) {
        if (callers.has(trim)) parts.delete('its caller');
        if (parts.size)
          this.error(
            `scripts/trim did not find these parts of ${trim.name}: ${[...parts].join(', ')}.`,
          );
      }
    },
  };
}
