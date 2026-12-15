// PKG-01, PKG-02, PKG-03 (and a localStorage grep) without needing a template checkout:
// run the same guards publish.mjs applies, and report instead of copying.
import { readFileSync, statSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const src = resolve('dist/simulation/index.html');
if (!existsSync(src)) {
  console.error('BLOCKED: run `npm run build:offline` first');
  process.exit(2);
}
const html = readFileSync(src, 'utf8');
const kb = statSync(src).size / 1024;
const results = [];
const check = (id, name, ok, detail) => results.push({ id, name, ok, detail });

const urls = [...html.matchAll(/https?:\/\/[^\s"'`)<>\\]+/g)]
  .map((m) => m[0])
  .filter((u) => !/^https?:\/\/www\.w3\.org\//.test(u));
check(
  'PKG-01',
  'One self-contained file (no <script src>, no remote <link>)',
  !/<script[^>]+src=/i.test(html) && !/<link[^>]+href=["']https?:/i.test(html),
  'script src / remote link tags',
);
check('PKG-02', 'No external address', urls.length === 0, urls.length ? [...new Set(urls)].slice(0, 5).join(', ') : 'only the W3C XML namespace is allowed');
check('PKG-03', 'Size budget (<= 400 kB)', kb <= 400, `${kb.toFixed(1)} kB`);
check('PKG-09', 'No localStorage/sessionStorage in the shipped bundle', !/\b(localStorage|sessionStorage)\b/.test(html), 'AGENT.md rule 3');

let bad = 0;
for (const r of results) {
  if (!r.ok) bad++;
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.id}  ${r.name}  [${r.detail}]`);
}
console.log(bad ? `\n${bad} packaging check(s) failed` : `\nAll ${results.length} static packaging checks passed (${kb.toFixed(1)} kB).`);
process.exit(bad ? 1 : 0);
