import { createElement } from 'react';
import { prerender } from 'react-dom/static';
import { tsImport } from 'tsx/esm/api';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress } from 'node:zlib';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import './scripts/css-imports.mjs';
import { trimEditor } from './scripts/trim/editor.ts';
import { trimLibraries } from './scripts/trim/index.ts';

const chatEditor = /[\\/]web[\\/]components[\\/]composer[\\/]editor\.ts$/;
const brotli = promisify(brotliCompress);
const chunkImports = new Map<string, string[]>();

function loadedWith(file: string, files = new Set<string>()) {
  if (files.has(file)) return files;
  files.add(file);
  for (const dependency of chunkImports.get(file) ?? []) loadedWith(dependency, files);
  return files;
}

function chunkGraph(): Plugin {
  return {
    name: 'nod-chunk-graph',
    apply: 'build',
    generateBundle(_, bundle) {
      for (const file of Object.values(bundle))
        if (file.type === 'chunk') chunkImports.set(file.fileName, file.imports);
    },
  };
}

function startupAssets(): Plugin {
  return {
    name: 'nod-startup-assets',
    apply: 'build',
    enforce: 'post',
    async generateBundle(_, bundle) {
      const page = bundle['index.html'];
      if (page?.type !== 'asset' || typeof page.source !== 'string')
        this.error('The web build has no index.html.');
      const theme = this.emitFile({
        type: 'asset',
        name: 'theme-init.js',
        source: await readFile(join(import.meta.dirname, 'public/theme-init.js')),
      });
      const access = bundle['src/web/access.html'];
      if (access?.type !== 'asset' || typeof access.source !== 'string')
        this.error('Missing access page.');
      const placeholder = '<template id="access"></template>';
      if (!access.source.includes(placeholder))
        this.error('The sign-in page has no form template.');
      const { AccessTemplate } = await tsImport('./src/web/components/server-access.tsx', {
        parentURL: import.meta.url,
        tsconfig: join(import.meta.dirname, 'tsconfig.json'),
      });
      const { prelude } = await prerender(createElement(AccessTemplate));
      const content = await new Response(prelude).text();
      access.source = access.source
        .replace('/theme-init.js', '/' + this.getFileName(theme))
        .replace(placeholder, () => content);
      const editor = Object.values(bundle).find(
        (file) =>
          file.type === 'chunk' && Object.keys(file.modules).some((id) => chatEditor.test(id)),
      );
      if (!editor) this.error('Missing chat editor.');
      page.source = page.source.replace(
        '</head>',
        `<link id="chat-editor" crossorigin href="/${editor.fileName}"></head>`,
      );
      const chat = bundle['src/web/chat.html'];
      if (chat?.type !== 'asset' || typeof chat.source !== 'string')
        this.error('Missing chat entry.');
      chat.source = chat.source
        .replace('/theme-init.js', '/' + this.getFileName(theme))
        .replace(
          '<title>',
          `<link rel="modulepreload" crossorigin fetchpriority="high" href="/${editor.fileName}"><title>`,
        );
      page.source = page.source.replace('/theme-init.js', '/' + this.getFileName(theme));
    },
    async writeBundle({ dir }, bundle) {
      const compressedSizes = new Map<string, number>();
      const chunks = Object.values(bundle).filter((file) => file.type === 'chunk');
      function entryFiles(page: string) {
        const html = bundle[page];
        if (html?.type !== 'asset' || typeof html.source !== 'string')
          throw new Error(`Missing HTML entry ${page}.`);
        const files = new Set<string>();
        for (const chunk of chunks)
          if (html.source.includes(`src="/${chunk.fileName}"`)) files.add(chunk.fileName);
        if (!files.size) throw new Error(`No entry script for ${page}.`);
        for (const key of Object.keys(bundle))
          if (key.startsWith('assets/theme-init-')) files.add(key);
        return files;
      }
      async function measure(
        name: string,
        files: Set<string>,
        limit: number,
        transferLimit: number,
      ) {
        let raw = 0;
        let transfer = 0;
        for (const key of files) {
          const file = bundle[key];
          if (file.type !== 'chunk') continue;
          for (const dependency of file.imports) files.add(dependency);
          for (const css of file.viteMetadata?.importedCss ?? []) files.add(css);
        }
        await Promise.all(
          Array.from(files, async (key) => {
            const file = bundle[key];
            const source = file.type === 'chunk' ? file.code : file.source;
            const size = Buffer.byteLength(source);
            raw += size;
            if (size < 1024) {
              transfer += size;
              return;
            }
            let bytes = compressedSizes.get(key);
            if (bytes === undefined) {
              const compressed = await brotli(source);
              bytes = compressed.length;
              if (dir) await writeFile(join(dir, key + '.br'), compressed);
              compressedSizes.set(key, bytes);
            }
            transfer += bytes;
          }),
        );
        if (raw > limit || transfer > transferLimit)
          throw new Error(
            `The ${name} scripts and styles exceed the size limit. The build uses ${raw}/${limit} bytes before compression and ${transfer}/${transferLimit} bytes with Brotli. Check the static imports.`,
          );
      }
      await measure('sign-in', entryFiles('src/web/access.html'), 59_000, 19_000);
      const entryChunk = (path: RegExp) => {
        const chunk = chunks.find((item) => Object.keys(item.modules).some((id) => path.test(id)));
        if (!chunk) throw new Error(`Missing web entry ${path}.`);
        return chunk.fileName;
      };
      const input = entryFiles('src/web/chat.html');
      input.add(entryChunk(chatEditor));
      await measure('chat input', input, 500_000, 140_000);
      const files = entryFiles('index.html');
      await measure('web entry', files, 550_000, 150_000);
      files.add(entryChunk(/[\\/]web[\\/]workspace\.tsx$/));
      await measure('workspace', files, 1_000_000, 275_000);
      files.add(entryChunk(/[\\/]web[\\/]pages[\\/]chat[\\/]index\.tsx$/));
      for (const file of input) files.add(file);
      files.add(entryChunk(/[\\/]clay[\\/]surface\.js$/));
      for (const key of Object.keys(bundle))
        if (/^assets\/clay(?:-worker)?-[\w-]+\.js$/.test(key)) files.add(key);
      await measure('chat', files, 1_790_000, 485_000);
      const analytics = chunks.find((chunk) =>
        /[\\/]web[\\/]lib[\\/]analytics-client\.ts$/.test(chunk.facadeModuleId ?? ''),
      );
      if (!analytics) this.error('The web build has no analytics client.');
      files.add(analytics.fileName);
      await measure('chat with usage sharing', files, 2_200_000, 590_000);
      for (const file of analytics.dynamicImports) files.add(file);
      for (const file of Object.keys(bundle))
        if (/^assets\/survey-card-/.test(file)) files.add(file);
      await measure('chat with surveys', files, 2_350_000, 640_000);
    },
  };
}

export default defineConfig(({ mode }) => {
  const desktop = mode === 'desktop';
  return {
    plugins: [react(), trimLibraries(), trimEditor(), chunkGraph(), !desktop && startupAssets()],
    worker: { format: 'es' },
    server: { host: '127.0.0.1', port: 4310, strictPort: true },
    build: {
      outDir: desktop ? 'dist/desktop-ui' : 'dist/web',
      emptyOutDir: true,
      modulePreload: {
        resolveDependencies(_, dependencies, { hostId, hostType }) {
          if (hostType === 'html') return dependencies;
          const loaded = loadedWith(hostId);
          return dependencies.filter((file) => !loaded.has(file));
        },
      },
      rolldownOptions: {
        input: desktop
          ? undefined
          : { index: 'index.html', access: 'src/web/access.html', chat: 'src/web/chat.html' },
        output: desktop
          ? undefined
          : {
              codeSplitting: {
                groups: [
                  {
                    name: 'react',
                    tags: ['$initial'],
                    test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/,
                  },
                  { name: 'bootstrap', test: /[\\/]web[\\/]bootstrap\.ts$/ },
                  { name: 'loader', test: /preload-helper|modulepreload-polyfill/ },
                  { name: 'theme', test: /theme\.css$/ },
                  {
                    name: 'common-icons',
                    test: /[\\/]ui[\\/]common-icons\.ts$/,
                    includeDependenciesRecursively: false,
                  },
                  {
                    name: 'chat-common',
                    test: /[\\/]web[\\/](?:components[\\/]composer[\\/](?:draft|opening)|lib[\\/](?:attachment-url|plain-draft|safe-link|ui-preferences))\.ts$/,
                  },
                  {
                    name: 'reader',
                    test: /[\\/]web[\\/]lib[\\/](?:markdown|message-markdown)\.ts$/,
                  },
                  { name: 'markup', test: /node_modules[\\/](?:react-markdown|remark-parse)[\\/]/ },
                  { name: 'markup-gfm', test: /node_modules[\\/]remark-gfm[\\/]/ },
                  { name: 'startup', test: /[\\/]web[\\/]main\.tsx$/ },
                  { name: 'store', test: /node_modules[\\/]use-sync-external-store[\\/]/ },
                  { name: 'dialog', test: /[\\/]@base-ui[\\/]react[\\/]dialog[\\/]/ },
                  { name: 'popup', test: /[\\/]@base-ui[\\/]react[\\/]utils[\\/]popups[\\/]/ },
                  { name: 'editor', test: chatEditor },
                  {
                    name: 'common',
                    test: /[\\/](?:day-format|preferences|use-browser-time-zone|loading|brand)\.tsx?$/,
                  },
                  { name: 'workspace', test: /[\\/]web[\\/]workspace\.tsx$/ },
                  {
                    name: 'message',
                    test: /[\\/](?:web[\\/](?:components[\\/](?:message[\\/]index|artifact-context|private-entry-context)|hooks[\\/]use-presentations)|shared[\\/]answer-text)\.tsx?$/,
                  },
                ],
              },
            },
        treeshake: {
          manualPureFunctions: [
            'phosphorIcon',
            'nodIcon',
            'Extension.create',
            'Node.create',
            'Mark.create',
          ],
          moduleSideEffects: [
            { test: /[\\/]ui[\\/](?:core-|common-)?icons\.tsx?$/, sideEffects: false },
          ],
        },
      },
    },
  };
});
