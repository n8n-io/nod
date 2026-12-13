import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function startupLimit(client: 'web' | 'desktop'): Plugin {
  const limit = client === 'web' ? 550_000 : 420_000;
  return {
    name: 'nod-startup-size',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const files = new Set<string>();
      for (const file of Object.values(bundle)) {
        if (file.type === 'chunk' && file.isEntry) files.add(file.fileName);
      }
      let bytes = 0;
      for (const name of files) {
        const file = bundle[name];
        if (file?.type !== 'chunk') continue;
        bytes += Buffer.byteLength(file.code);
        for (const dependency of file.imports) files.add(dependency);
      }
      if (bytes > limit)
        this.error(
          `The ${client} startup scripts use ${bytes} bytes. The limit is ${limit} bytes. Check the static imports.`,
        );
    },
  };
}

export default defineConfig(({ mode }) => {
  const desktop = mode === 'desktop';
  return {
    plugins: [react(), !desktop && tailwindcss(), startupLimit(desktop ? 'desktop' : 'web')],
    server: { host: '127.0.0.1', port: 4310, strictPort: true },
    build: {
      outDir: desktop ? 'dist/desktop-ui' : 'dist/web',
      emptyOutDir: true,
      rolldownOptions: {
        treeshake: { manualPureFunctions: ['n8nIcon', 'lucideIcon'] },
      },
    },
  };
});
