// Guarded copy of the single-file bundle into a ph3-exp-template checkout.
// Refuses anything that would break the "offline, no CDN" rule (AGENT.md rule 4).
import { readFileSync, mkdirSync, copyFileSync, statSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';

const src = resolve('dist/simulation/index.html');
const target = process.argv[2];
if (!target) {
  console.error('usage: publish.mjs <template-dir>');
  process.exit(2);
}
if (!existsSync(src)) {
  console.error('run `npm run build:offline` first');
  process.exit(2);
}

const html = readFileSync(src, 'utf8');
const fail = (m) => {
  console.error('PUBLISH REFUSED: ' + m);
  process.exit(1);
};

const urls = [...html.matchAll(/https?:\/\/[^\s"'`)<>\\]+/g)]
  .map((m) => m[0])
  .filter((u) => !/^https?:\/\/www\.w3\.org\//.test(u));
if (urls.length) fail('external URLs in bundle: ' + [...new Set(urls)].slice(0, 5).join(', '));
if (/<script[^>]+src=/i.test(html)) fail('bundle must be a single inlined file');
if (/<link[^>]+href=["']https?:/i.test(html)) fail('remote link tag');
const kb = statSync(src).size / 1024;
if (kb > 400) fail(`bundle is ${kb.toFixed(0)} kB (> 400 kB budget)`);

const out = join(resolve(target), 'experiment', 'simulation');
mkdirSync(out, { recursive: true });
copyFileSync(src, join(out, 'index.html'));
console.log(`published ${kb.toFixed(1)} kB -> ${out}/index.html`);
