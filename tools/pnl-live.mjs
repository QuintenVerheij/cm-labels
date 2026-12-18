// Manual check of the PostNL cart flow against the real jouw.postnl.nl, not part of `npm test`. Run it when a
// label fails in a new way, or to see whether PostNL changed a form:
//   node tools/pnl-live.mjs            every country below
//   node tools/pnl-live.mjs DK FR IT   only these
//   node tools/pnl-live.mjs --window   with a visible browser window
// It runs the real buildCart of extension/lib/postnl.js for one tracked label per country, with the extension's
// chrome.* calls answered over a CDP pipe. No extension is loaded, no login is needed and nothing pays: the run
// ends on PostNL's cart page, in a profile of its own (cm-labels/chrome-pnl-live under %LOCALAPPDATA% or
// ~/Library/Application Support), and the browser is closed. It needs Google Chrome in its default place
// (tools/chrome.mjs). The addresses are public buildings or made up; the recipient is "Jan Jansen".
//
// Per country it prints the form PostNL showed and the price. Exit code 1 when a label fails or when a country
// with a postcode pattern in extension/data/countries.json has no address here. A form other than the one
// noted below is reported, not failed: the flow reads the form from the page.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromeExe, appDataDir } from './chrome.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const METHOD = 'Brievenbuspakje met track & trace (Tracked Letterbox packet)';
// ISO: [street line, "<postcode> <town>", the form PostNL showed on 2026-12-18]
//   checked = lookup form, a suggestion was the address; fields = direct form, PostNL checks nothing.
const ADDRESSES = {
  AT: ['Stephansplatz 3', '1010 Wien', 'checked'],
  BE: ['Grote Markt 1', '1000 Brussel', 'checked'],
  BG: ['ul. Rakovski 100', '1000 Sofia', 'fields'],
  CY: ['Ledra Street 10', '1011 Nicosia', 'fields'],
  CZ: ['Vodičkova 12', '110 00 Praha', 'fields'],
  DE: ['Unter den Linden 77', '10117 Berlin', 'checked'],
  DK: ['Rådhuspladsen 1', '1550 København V', 'fields'],
  EE: ['Viru 4', '10140 Tallinn', 'fields'],
  ES: ['Calle de Alcalá 50', '28014 Madrid', 'checked'],
  FI: ['Mannerheimintie 10', '00100 Helsinki', 'fields'],
  FR: ['55 Rue du Faubourg Saint-Honoré', '75008 Paris', 'checked'],
  GR: ['Ermou 20', '105 63 Athina', 'fields'],
  HR: ['Ilica 10', '10000 Zagreb', 'fields'],
  HU: ['Váci utca 12', '1052 Budapest', 'fields'],
  IE: ["O'Connell Street 12", 'D01 F5P2 Dublin', 'fields'],
  IT: ['Via Roma 10/B', '00186 Roma', 'fields'],
  LT: ['Gedimino pr. 9', '01103 Vilnius', 'fields'],
  LU: ['12 rue de la Gare', '1611 Luxembourg', 'fields'],
  LV: ['Brīvības iela 21', 'LV-1010 Rīga', 'fields'],
  MT: ['Republic Street 20', 'VLT 1117 Valletta', 'fields'],
  PL: ['ul. Długa 12', '00-001 Warszawa', 'fields'],
  PT: ['Rua Augusta 12', '1100-148 Lisboa', 'fields'],
  RO: ['Calea Victoriei 12', '010063 București', 'fields'],
  SE: ['Storgatan 5', '111 20 Stockholm', 'fields'],
  SI: ['Čopova ulica 5', '1000 Ljubljana', 'fields'],
  SK: ['Obchodná 10', '811 06 Bratislava', 'fields'],
};

const args = process.argv.slice(2), visible = args.includes('--window');
const read = n => JSON.parse(fs.readFileSync(path.join(root, 'extension', 'data', `${n}.json`), 'utf8'));
const countries = read('countries');
const cfg = { methods: read('methods'), countries, byName: Object.fromEntries(Object.entries(countries).map(([iso, v]) => [v[0], iso])) };
const missing = Object.entries(countries).filter(([iso, c]) => iso !== 'NL' && c.length >= 3 && !ADDRESSES[iso]).map(([iso]) => iso);
const only = args.filter(a => !a.startsWith('--')).map(a => a.toUpperCase());
const unknown = only.filter(iso => !ADDRESSES[iso]);
if (unknown.length) { console.error(`no address for: ${unknown.join(', ')}\nknown: ${Object.keys(ADDRESSES).join(' ')}`); process.exit(1); }
const isos = only.length ? only : Object.keys(ADDRESSES);

// ---- Chrome over a CDP pipe, and the chrome.* calls of lib/ext.js and lib/tabs.js on top of it.
const profile = path.join(appDataDir, 'cm-labels', 'chrome-pnl-live');
const browser = spawn(chromeExe, [`--user-data-dir=${profile}`, '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check', '--window-size=1300,1000', ...(visible ? [] : ['--headless=new']), 'about:blank'],
  { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
const out = browser.stdio[3], inp = browser.stdio[4];
let id = 0, buf = ''; const pending = new Map();
inp.on('data', d => {
  buf += d.toString();
  let i; while ((i = buf.indexOf('\0')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); } }
});
const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); out.write(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0'); });
const tabs = new Map(); let nextTab = 1;
const evalIn = async (tabId, expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, tabs.get(tabId).sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
globalThis.chrome = {
  runtime: {},
  tabs: {
    async create({ url }) { const { targetId } = await send('Target.createTarget', { url }); const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }); await send('Page.enable', {}, sessionId); tabs.set(nextTab, { targetId, sessionId }); return { id: nextTab++, windowId: 1 }; },
    async get(t) { let status = 'loading', url = ''; try { status = (await evalIn(t, 'document.readyState')) === 'complete' ? 'complete' : 'loading'; url = await evalIn(t, 'location.href'); } catch { } return { id: t, status, url, windowId: 1 }; },
    async update(t, { url }) { if (url) await send('Page.navigate', { url }, tabs.get(t).sessionId); return { id: t, windowId: 1 }; },
    async reload(t) { await send('Page.reload', {}, tabs.get(t).sessionId); },
    async remove(t) { await send('Target.closeTarget', { targetId: tabs.get(t).targetId }); },
    async group() { return 1; }, async ungroup() { },
  },
  tabGroups: { async update() { } }, windows: { async update() { } },
  scripting: {
    // func: inTab of lib/ext.js, which calls the content script's function; files: the content script itself.
    async executeScript({ target: { tabId }, func, args: a, files }) {
      if (files) { for (const f of files) await evalIn(tabId, fs.readFileSync(path.join(root, 'extension', f), 'utf8')); return [{}]; }
      return [{ result: await evalIn(tabId, `(${func.toString()})(...${JSON.stringify(a)})`) }];
    },
  },
};
const lib = n => import(pathToFileURL(path.join(root, 'extension', 'lib', n)).href);
const { buildCart } = await lib('postnl.js');
const { planSales } = await lib('plan.js');

// The sale number is the country's position: a real one is digits only, and the shipment e-mail needs that.
const sales = isos.map((iso, i) => ({
  id: String(1000000000 + i), methodName: METHOD, method: `${METHOD} max. 500 g`, grams: 500, tracked: true, value: 5, email: null, phone: null,
  lines: [{ kind: 'Name', text: 'Jan Jansen' }, { kind: 'Street', text: ADDRESSES[iso][0] }, { kind: 'City', text: ADDRESSES[iso][1] }, { kind: 'Country', text: countries[iso][0] }],
}));
const plan = planSales(sales, cfg, 'NL', {});
const bad = plan.tracked.filter(t => t.error);
for (const t of bad) console.log(`${t.Iso}: the plan fails: ${t.error}`);
const lines = [], t0 = Date.now();
const res = await buildCart({ stamps: [], tracked: plan.tracked.filter(t => !t.error), fallbackEmail: '', conc: 4, windowId: 1, log: m => { lines.push(m); console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s  ${m}`); } });
await send('Browser.close').catch(() => { });
out.end(); inp.destroy();

console.log('');
let failed = bad.length, changed = 0;
for (const it of res.items) {
  const [saleId, iso] = it.key.split(' '), mine = lines.filter(l => l.startsWith(`${saleId}: `));
  const form = mine.some(l => /: suggestion /.test(l)) ? 'checked' : mine.some(l => /: address fields: /.test(l)) ? 'fields' : mine.some(l => /: manual address /.test(l)) ? 'not found' : '?';
  const was = ADDRESSES[iso][2], note = !it.ok ? `FAILED: ${it.error}` : form === was ? '' : `CHANGED: was '${was}' on 2026-12-18`;
  if (!it.ok) failed++; else if (form !== was) changed++;
  console.log(`${iso}  ${it.ok ? form.padEnd(9) : '-'.padEnd(9)}  ${it.ok ? `€ ${it.total.toFixed(2)}` : ''}  ${note}`);
}
console.log(`\n${res.items.length - (failed - bad.length)} of ${isos.length} in the cart${res.merged ? `, cart total € ${res.total?.toFixed(2)} (expected € ${res.expected?.toFixed(2)})${res.check ? '' : ' - THE CART CHECK FAILED'}` : `, no merged cart${res.error ? `: ${res.error}` : ''}`}${changed ? `; ${changed} with another form than noted in this file` : ''}`);
if (missing.length) console.log(`No address in this file for: ${missing.join(', ')} (countries with a postcode pattern in the country data)`);
process.exit(failed || missing.length || (res.items.length > failed - bad.length && !res.check) ? 1 : 0);
