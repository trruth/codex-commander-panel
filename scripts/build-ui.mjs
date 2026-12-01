import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, '..');

const jsResult = await build({
  entryPoints: [join(ROOT, 'ui', 'app.ts')],
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['es2022'],
  write: false,
});

const cssText = readFileSync(join(ROOT, 'ui', 'styles.css'), 'utf8');
const template = readFileSync(join(ROOT, 'ui', 'index.html'), 'utf8');
const jsText = jsResult.outputFiles[0].text;

// Avoid closing script tag issues inside inline script
const safeJs = jsText.replace(/<\/script>/gi, '<\\/script>');
const html = template
  .replace('/*INLINE_CSS*/', () => cssText)
  .replace('/*INLINE_JS*/', () => safeJs);

mkdirSync(join(ROOT, 'dist'), { recursive: true });
const outPath = join(ROOT, 'dist', 'app.html');
writeFileSync(outPath, html, 'utf8');
console.log(`Built ${outPath} (${Buffer.byteLength(html, 'utf8')} bytes)`);
