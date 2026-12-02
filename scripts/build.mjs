// Builds dist/starship-landing.html: one self-contained page (Three.js bundled in),
// which is exactly what gets published as the playable Artifact.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function listFiles(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? listFiles(p) : [p];
  }).sort();
}

// Build ID = hash of the source tree, so the page shows which source it came from.
const hash = createHash('sha256');
for (const f of listFiles(join(root, 'src'))) hash.update(f.slice(root.length)).update(readFileSync(f));
hash.update(readFileSync(join(root, 'package.json')));
const buildId = hash.digest('hex').slice(0, 10);

const result = await build({
  entryPoints: [join(root, 'src/main.js')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020', 'safari15'],
  write: false,
  legalComments: 'none',
  loader: { '.jpg': 'dataurl' },
  define: { __BUILD__: JSON.stringify(buildId) },
});
const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const page = readFileSync(join(root, 'src/page.html'), 'utf8');
const html = page.replace('<!--APP-->', () => `<script>\n${js}\n</script>`);
mkdirSync(join(root, 'dist'), { recursive: true });
const out = join(root, 'dist/starship-landing.html');
writeFileSync(out, html);
// Same page wrapped in a standard document skeleton (the Artifact host adds this itself),
// for playing straight from disk: open dist/play-local.html in a browser.
const local = `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n</head>\n<body>\n${html}\n</body>\n</html>\n`;
writeFileSync(join(root, 'dist/play-local.html'), local);
console.log(`built ${out} (${(html.length / 1024).toFixed(0)} KB, build ${buildId})`);
