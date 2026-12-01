// Builds the browser-only demo into dist/: a static site (no server code) for Cloudflare Pages or any static host.
// The simulator host runs in the page (ui/transport-web.js); see "Web demo" in the README for what it leaves out.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), OUT = path.join(ROOT, 'dist');
fs.rmSync(OUT, { recursive: true, force: true }); // dist/ is generated and git-ignored
for (const d of ['ui', 'core', 'dsp']) fs.cpSync(path.join(ROOT, d), path.join(OUT, d), { recursive: true, filter: f => !/\.test\./.test(f) });
fs.writeFileSync(path.join(OUT, 'ui', 'transport.js'), "// Web demo build: the simulator runs in this page.\nexport * from '/ui/transport-web.js';\n");
fs.copyFileSync(path.join(ROOT, 'ui', 'index.html'), path.join(OUT, 'index.html'));
const lib = path.join(OUT, 'library'); fs.mkdirSync(lib);
const names = fs.readdirSync(path.join(ROOT, 'library')).filter(f => f.endsWith('.json')).sort().map(f => { fs.copyFileSync(path.join(ROOT, 'library', f), path.join(lib, f)); return f.slice(0, -5); });
fs.writeFileSync(path.join(lib, 'index.json'), JSON.stringify(names));
// Cloudflare Pages headers: module files revalidate on every load so a new deploy is picked up at once
fs.writeFileSync(path.join(OUT, '_headers'), '/*\n  Cache-Control: no-cache\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n');
console.log(`Web demo built in dist/ (${names.length} library projects). Preview: python3 -m http.server -d dist 8788`);
