import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = new URL('../', import.meta.url);
const browserOutput = new URL('dist/renderer/', root);
rmSync(browserOutput, { recursive: true, force: true });

const common = { absWorkingDir: fileURLToPath(root), bundle: true, minify: true, metafile: true };
const results = await Promise.all([
  build({
    ...common,
    entryPoints: ['src/extension.mjs'],
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['vscode'],
    outfile: 'dist/extension.cjs',
  }),
  build({
    ...common,
    entryPoints: { renderer: 'src/renderer-webview.mjs' },
    platform: 'browser',
    format: 'esm',
    target: 'chrome120',
    splitting: true,
    outdir: 'dist/renderer',
    chunkNames: 'chunks/[name]-[hash]',
  }),
]);

const packagePaths = new Set();
for (const result of results) {
  for (const input of Object.keys(result.metafile.inputs)) {
    const match = /(?:^|(?<=\/))node_modules\/((?:@[^/]+\/)?[^/]+)\//g;
    const packages = Array.from(input.matchAll(match));
    const last = packages.at(-1);
    if (last) packagePaths.add(input.slice(0, last.index + last[0].length));
  }
}

// Mermaid's published modules already contain the ELK implementation.
const fromMermaid = createRequire(new URL('node_modules/mermaid/package.json', root));
const elkPackage = dirname(fromMermaid.resolve('elkjs/package.json'));
packagePaths.add(`${relative(fileURLToPath(root), elkPackage).split(sep).join('/')}/`);

const notices = [...packagePaths].sort().map((path) => {
  const directory = new URL(path, root);
  const metadata = JSON.parse(readFileSync(new URL('package.json', directory), 'utf8'));
  const licenses = readdirSync(directory).filter((name) => /^(?:licen[sc]e|copying|notice)(?:\..+)?$/i.test(name));
  const text = licenses.map((name) => readFileSync(new URL(name, directory), 'utf8').trim()).join('\n\n');
  return `${metadata.name} ${metadata.version}\n\n${text || (metadata.license ?? '')}`;
});
writeFileSync(new URL('dist/THIRD-PARTY-NOTICES.txt', root), `${notices.join('\n\n---\n\n')}\n`);
