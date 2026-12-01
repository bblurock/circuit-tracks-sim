// How the page talks to the simulator: here, the local daemon over HTTP (npm run sim).
// The browser-only demo build replaces this file with one that re-exports ui/transport-web.js.
const post = async (url, body, type = 'application/json') => (await fetch(url, { method: 'POST', headers: { 'Content-Type': type }, body })).json();
export const demo = false;
export const press = body => post('/api/press', JSON.stringify(body));
export const cmd = (name, args = {}) => post('/api/cmd', JSON.stringify({ name, args }));
export const packInfo = async () => (await fetch('/api/pack')).json();
export const importPack = file => post('/api/import-pack', file, 'application/octet-stream');
export const importSample = file => post('/api/import-sample?name=' + encodeURIComponent(file.name.replace(/\.[^.]+$/, '')), file, 'application/octet-stream');
export function subscribe(onMessage, onError) {
  const es = new EventSource('/api/events');
  es.onmessage = e => onMessage(JSON.parse(e.data));
  es.onerror = () => onError('Lost connection to the simulator daemon. Run: npm run sim');
}
// Renders the loop to a file in the data folder; resolves to { ok, href, name, result } or { ok: false, error }.
export async function exportLoop(format) {
  const j = await cmd('render', { format }); if (!j.ok) return j;
  const name = j.result.file.split('/').pop();
  return { ok: true, href: '/exports/' + encodeURIComponent(name), name, result: j.result };
}
