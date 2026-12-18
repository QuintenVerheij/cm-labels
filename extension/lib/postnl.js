// PostNL: every cart item (a stamp group or a tracked label) is filled in its own hidden tab, in parallel.
// PostNL keeps the cart per tab (sessionStorage 'current-order', an NgRx entity state), so at the end the items
// are merged into one tab's cart, in the shape of a cart built by hand. That tab comes to the front on the
// cart page: check it and pay there. Nothing here pays.
import { ext } from './ext.js';
import { Tab, sleep } from './tabs.js';
import { Norm, SuffixKey } from './plan.js';
import { queries, verdict, sameAddress } from './address-match.js';
import { count, plural } from './messages.js';

export const NAME = 'PostNL';
export const ORIGINS = ['https://jouw.postnl.nl/*'];
export const BRACKETS = [20, 50];   // Brief of kaart: the two weights of a postzegelcode (weight-0, weight-1)
export const START = 'https://jouw.postnl.nl/online-versturen/nl-NL/pakket/kiezen';
const S = {
  sel: v => ({ k: 'sel', v }), btn: v => ({ k: 'btn', v }), val: v => ({ k: 'value', v }), radio: (name, i) => ({ k: 'radio', name, i }),
  label: v => ({ k: 'label', v }), country: v => ({ k: 'country', v }), sugg: i => ({ k: 'sugg', i }),
  suggText: v => ({ k: 'suggText', v }), cookie: { k: 'cookie' }, manualBtn: { k: 'manualBtn' }, extraBtn: { k: 'extraBtn' }, changeBtn: { k: 'changeBtn' },
};
const SUCCESS = S.sel('.stamp-alert--success');
const euro = s => { const m = String(s).replace(/\s/g, '').match(/([\d.]+),(\d{2})/); return m ? +(m[1].replace(/\./g, '') + '.' + m[2]) : null; };
const same = (a, b) => String(a ?? '').replace(/\s+/g, ' ').trim() === String(b ?? '').replace(/\s+/g, ' ').trim();

function pick(texts, want, what) {
  let k = texts.indexOf(want);
  if (k < 0) { const hits = texts.map((t, i) => [t, i]).filter(([t]) => t.startsWith(want)); if (hits.length === 1) k = hits[0][1]; }
  if (k < 0) throw new Error(`PostNL has no ${what} '${want}'. On the page: ${texts.join(', ')}`);
  return k;
}
async function fill(tab, spec, text, what) {
  if (!text) return;
  let v = null;
  for (let i = 0; i < 3; i++) {
    v = await tab.safe('fill', null, spec, text);
    if (same(v, text)) return;
    await sleep(400);
  }
  throw new Error(v == null ? `field ${what} not found` : `field ${what} holds '${v}', expected '${text}'`);
}
// PostNL's cookie wall blocks the tab until answered and can pop up at any moment: every wait and click loop
// of a PostNL tab checks for it (Tab.onPoll) and answers "only needed cookies". cookieWall() also checks at
// the fixed steps of the flow.
async function cookieWall(tab, log) {
  const wall = await tab.safe('cookie', false);
  if (wall) log?.('PostNL cookie wall answered: only needed cookies');
  return !!wall;
}
// step(): one progress step done (see STEPS)
async function setCountry(tab, country, log, step) {
  await tab.waitFor({ exists: S.sel('input[name=package]') }, 20000, 'PostNL /kiezen');
  await cookieWall(tab, log);
  step();   // page
  if ((await tab.call('q', 'dest')) === country) return step();
  const cards = await tab.call('q', 'cards');
  await tab.clickUntil(S.btn('Ander land kiezen'), { exists: S.sel('input[placeholder^=Zoek]') }, { what: 'Ander land kiezen' });
  await fill(tab, S.sel('input[placeholder^=Zoek]'), country, 'country search');
  await tab.waitFor({ all: [{ q: 'countryNames', nonEmpty: true }, { text: 'resultaten gevonden' }] }, 10000, `country list for ${country}`);
  const names = await tab.call('q', 'countryNames');
  const name = names.includes(country) ? country : names.length === 1 ? names[0] : null;
  if (!name) throw new Error(`PostNL has no single match for '${country}': ${names.join(', ')}`);
  await tab.clickUntil(S.country(name), { q: 'dest', eq: name }, { what: `country ${name}` });
  // PostNL draws the product cards of the new country a moment after its name (0.8 s in 2026-12). Until then
  // the page shows the cards of the country before, and a product chosen from those keeps that country's
  // price: a label to Denmark at the Dutch price. Wait for other cards, then until they have their names.
  await tab.waitFor({ q: 'cardsChanged', args: [cards], eq: true }, 15000, `the products of ${name} (the page still shows those of the country before)`);
  await tab.waitFor({ q: 'radioTexts', args: ['package'], nonEmpty: true }, 10000, 'product cards');
  step();   // country
}
async function toCart(tab) {
  await tab.clickUntil(S.btn('Verder'), { any: [{ path: '/betalen' }, { path: '/douane' }] }, { what: 'Verder (to the cart)' });
  if ((await tab.call('q', 'path')).endsWith('/douane')) throw new Error('PostNL asks for customs (Douane); EU only');
  await tab.waitFor({ text: 'Totaalbedrag' }, 20000, 'cart page');
}

// Stamp group: Brief of kaart, 20 or 50 g, postzegelcode, quantity.
async function stampFlow(tab, g, log, step) {
  await setCountry(tab, g.country, log, step);
  const w = g.weight === 20 ? 'weight-0' : 'weight-1';
  await tab.clickUntil(S.val('package-0'), { all: [{ checked: S.val('package-0') }, { exists: S.val(w) }] }, { what: 'Brief of kaart' });
  step();
  await tab.clickUntil(S.val(w), { all: [{ checked: S.val(w) }, { checked: S.sel('input[name=senderOptions]') }, { checked: S.val('franking-option-0') }, { exists: S.sel('.stepper-number-input') }] }, { what: `${g.weight} g` });
  step();
  for (let cur = +(await tab.call('q', 'qty')); cur !== g.qty;) {
    const next = cur < g.qty ? cur + 1 : cur - 1;
    await tab.clickUntil(S.btn(cur < g.qty ? 'Meer' : 'Minder'), { q: 'qty', eq: String(next) }, { what: 'quantity' });
    cur = next;
  }
  step();   // quantity
  const checked = await tab.call('q', 'checkedValues');
  if (!['package-0', w, 'franking-option-0'].every(v => checked.includes(v)) || (await tab.call('q', 'qty')) !== String(g.qty)) throw new Error(`selection wrong before Verder: ${checked.join(',')}`);
  await toCart(tab);
  step();
  log(`${g.code} x${g.qty}: in its cart (${await tab.call('q', 'total')})`);
}

// ---- The recipient address outside NL.
// PostNL has two forms, and which country gets which can change, so the page is read (q addr in content/pnl.js):
//   lookup  postcode, town and one address line; PostNL searches and answers with suggestions or "not found".
//   direct  street, house number and suffix fields; PostNL checks nothing.
const STREET = S.sel('input[name=streetName]'), LINE = S.sel('textarea[formcontrolname=addressLine]');
const LIMIT = 35;   // PostNL's limit for the street, the house number, the suffix, the town and each extra field
const FORM = name => ({ q: 'addrForm', eq: name });

// The separate address fields: the direct form, or the manual fields of the lookup form.
async function fillFields(tab, p, why) {
  let m = p.Manual;
  if (!m) {
    // No house number in the address: the whole line is the street, where PostNL takes a street without a number.
    if (!(await tab.call('q', 'addr')).nrOptional) throw new Error(`${why}'${p.AddressLine}' has no street + house number, and PostNL needs a house number for ${p.Country}`);
    m = { Street: p.AddressLine, Nr: '', Ext: '', Fields: {} };
  }
  for (const [what, v] of [['street', m.Street], ['house number', m.Nr], ['house number suffix', m.Ext], ['city', p.Town]]) {
    if (String(v ?? '').length > LIMIT) throw new Error(`${why}${what} '${v}' is longer than ${LIMIT} characters (PostNL limit); shorten it by hand`);
  }
  await fill(tab, STREET, m.Street, 'Straatnaam');
  await fill(tab, S.label('Huisnummer'), m.Nr, 'Huisnummer');
  await fill(tab, S.label('Toevoeging'), m.Ext, 'Toevoeging');
  await extraFields(tab, m.Fields);
  await fill(tab, S.sel('input[name=postalCode]'), p.Postcode, 'Postcode');
  await fill(tab, S.sel('input[name=town]'), p.Town, 'Plaats');
  return m;
}
async function extraFields(tab, fields) {
  if (!Object.keys(fields || {}).length) return;
  await tab.clickUntil(S.extraBtn, { exists: S.label('Gebouw') }, { what: 'extra address fields' });
  for (const [f, v] of Object.entries(fields)) await fill(tab, S.label(f), v, f);
}
const written = m => [m.Street, [m.Nr, m.Ext].filter(Boolean).join(' ') || '(no house number)', ...Object.entries(m.Fields || {}).map(([f, v]) => `${f}: ${v}`)].join(' | ');

// PostNL's answer to a search: suggestions or "not found", with no search under way, read twice the same.
// before: the answer to the search before this one. A new search starts a moment after the text changes, so
// the same answer counts only after 1.2 s. null: no answer in time.
const answerOf = st => (st && !st.loading && (st.notFound || st.suggestions.length) ? JSON.stringify(st) : null);
async function answer(tab, before, ms = 10000) {
  let last = null;
  for (const t = Date.now(); Date.now() - t < ms; await sleep(150)) {
    await tab.poll();
    const st = await tab.safe('q', null, 'addr');
    const sig = answerOf(st);
    if (sig && sig === last && (sig !== before || Date.now() - t > 1200)) return st;
    last = sig;
  }
  return null;
}

// The lookup form. Search with the street and house number only, then with the street line as written; choose
// a suggestion only when it is the address (pickSuggestion), and compare the address PostNL then shows. Extra
// address text goes in after the choice, through "Adres wijzigen". No clear answer: the manual fields.
// Returns true when the address was typed in by hand and PostNL did not check it.
async function lookupAddress(tab, p, log) {
  await fill(tab, S.sel('input[name=postalCode]'), p.Postcode, 'Postcode');
  await fill(tab, S.sel('input[name=town]'), p.Town, 'Plaats');
  const tried = [];
  let before = answerOf(await tab.safe('q', null, 'addr'));   // an answer to the postcode and town alone
  for (const line of queries(p.Iso, p)) {
    await fill(tab, LINE, line, 'Aanvullende adresgegevens');
    let st = await answer(tab, before);
    if (!st) {   // no answer: type the line again, once
      await tab.safe('fill', null, LINE, '');
      await fill(tab, LINE, line, 'Aanvullende adresgegevens');
      st = await answer(tab, null);
    }
    before = answerOf(st) ?? before;
    const { text, why } = verdict(st, p);
    if (!text) { tried.push(`'${line}': ${why}`); continue; }
    await tab.clickUntil(S.suggText(text), FORM('chosen'), { what: `address suggestion '${text}'` });
    const box = (await tab.call('q', 'addr')).box;
    if (!sameAddress(box, p)) throw new Error(`PostNL shows '${box.replace(/\s+/g, ' ')}' after the suggestion '${text}'; that is not ${p.Postcode} '${p.AddressLine}'`);
    log(`${p.Id}: suggestion ${text}`);
    const fields = p.Manual?.Fields || {};
    if (Object.keys(fields).length) {
      await tab.clickUntil(S.changeBtn, { exists: STREET }, { what: 'Adres wijzigen' });
      if (!(await tab.call('q', 'value', 'input[name=streetName]'))) throw new Error(`PostNL shows no street after 'Adres wijzigen' for the suggestion '${text}'`);
      await extraFields(tab, fields);
      log(`${p.Id}: extra address fields added to the suggestion${Object.entries(fields).map(([f, v]) => ` | ${f}: ${v}`).join('')}`);
    }
    return false;
  }
  const why = tried.join('; ');
  if (!(await tab.safe('exists', false, S.manualBtn))) throw new Error(`${why}; and PostNL shows no link for the manual address fields`);
  await tab.clickUntil(S.manualBtn, { exists: STREET }, { what: 'manual address fields' });
  const m = await fillFields(tab, p, `${why}; `);
  log(`${p.Id}: manual address (${why}): ${written(m)} - PostNL does not check it`);
  return true;
}

async function foreignAddress(tab, p, log) {
  try { await tab.waitFor({ any: [FORM('lookup'), FORM('direct')] }, 10000); } catch {
    const st = await tab.safe('q', null, 'addr');
    throw new Error(st?.form ? `PostNL shows the address form in the state '${st.form}' at the start; cm-labels fills only a new form` : 'PostNL shows no address fields that cm-labels knows (the form changed?)');
  }
  if ((await tab.call('q', 'addrForm')) === 'lookup') return lookupAddress(tab, p, log);
  const m = await fillFields(tab, p, '');
  log(`${p.Id}: address fields: ${written(m)} - PostNL has no address check for ${p.Country}`);
  return true;
}

// The recipient e-mail, and where it comes from. Cardmarket's own for the sale wins. Without one: Cardmarket's
// shipment address for the sale (shipment-<sale number>@cardmarket.com, which Cardmarket forwards to the buyer;
// a setting, on by default), so the buyer gets PostNL's track & trace mail and a country where PostNL makes the
// field mandatory needs no address of the seller. Else the seller's fallback, only where the field is mandatory.
export function recipientEmail(p, { shipmentEmail = true, fallbackEmail = '', required = false } = {}) {
  if (p.Email) return { email: p.Email, from: 'cardmarket' };
  if (shipmentEmail && /^\d+$/.test(String(p.Id ?? ''))) return { email: `shipment-${p.Id}@cardmarket.com`, from: 'shipment' };
  if (required && fallbackEmail) return { email: fallbackEmail, from: 'fallback' };
  return { email: '', from: required ? 'missing' : 'none' };
}

// Tracked label: product, weight band, option, recipient, address, phone/e-mail as on Cardmarket.
async function trackedFlow(tab, p, { fallbackEmail, shipmentEmail, log, step }) {
  await setCountry(tab, p.Country, log, step);
  let k = pick(await tab.call('q', 'radioTexts', 'package'), p.Product, 'product');
  await tab.clickUntil(S.radio('package', k), { all: [{ checked: S.radio('package', k) }, { exists: S.sel('input[name=senderOptions]') }] }, { what: p.Product });
  step();   // product
  const bands = await tab.call('q', 'bands');
  if (bands.length) {
    const max = l => { const m = l.match(/(\d+)\s*tot\s*(\d+)\s*(gram|kilo)/); return m ? +m[2] * (m[3] === 'kilo' ? 1000 : 1) : null; };
    const w = bands.map((b, i) => [max(b), i]).filter(([m]) => m != null && m >= p.Grams).sort((a, b) => a[0] - b[0])[0];
    if (!w) throw new Error(`no PostNL weight band holds ${p.Grams} g: ${bands.join(', ')}`);
    await tab.clickUntil(S.radio('weight', w[1]), { all: [{ checked: S.radio('weight', w[1]) }, { exists: S.sel('input[name=senderOptions]') }] }, { what: bands[w[1]] });
  }
  k = pick(await tab.call('q', 'radioTexts', 'senderOptions'), p.Option, 'option');
  await tab.clickUntil(S.radio('senderOptions', k), { checked: S.radio('senderOptions', k) }, { what: p.Option });
  step();   // weight band + option
  if ((await tab.call('q', 'qty')) !== '1') throw new Error(`quantity is ${await tab.call('q', 'qty')}, expected 1`);
  await tab.clickUntil(S.btn('Verder'), { all: [{ path: '/invullen' }, { exists: S.sel('input[name=firstName]') }] }, { what: 'Verder (to the address)' });
  await cookieWall(tab, log);
  step();   // address form

  if (!(await tab.safe('test', false, { checked: S.val('individual') }))) await tab.clickUntil(S.val('individual'), { checked: S.val('individual') }, { what: 'Persoon' });
  await fill(tab, S.sel('input[name=firstName]'), p.First, 'Voornaam');
  await fill(tab, S.sel('input[name=lastName]'), p.Last, 'Achternaam');
  step();   // name
  let manual = false;
  if (p.Iso === 'NL') {
    await fill(tab, S.sel('input[name=postalCode]'), p.Postcode, 'Postcode');
    await fill(tab, S.sel('input[name=houseNumber]'), p.Number, 'Huisnummer');
    // PostNL loads the Toevoeging options after postcode + number; the green address box comes when the
    // address is complete (after the suffix, when the address has one).
    try { await tab.waitFor({ any: [{ exists: SUCCESS }, { suffixCount: 1 }] }, 10000); } catch { throw new Error(`PostNL found no address for ${p.Postcode} ${p.Number}: ${await tab.call('q', 'errors')}`); }
    const all = await tab.call('q', 'suffixOptions');
    if (p.Suffix) {
      const i = all.map(SuffixKey).indexOf(p.SuffixKey);
      if (!p.SuffixKey || i < 1) throw new Error(`house number suffix '${p.Suffix}' is not in the PostNL list for ${p.Postcode} ${p.Number}: ${all.filter(Boolean).join(', ') || '(none)'}`);
      await tab.call('setSuffix', i);
      await tab.waitFor({ suffixIndex: i }, 3000, 'house number suffix');
      log(`${p.Id}: suffix '${p.Suffix}' -> '${all[i]}'`);
    } else if (!(await tab.safe('exists', false, SUCCESS)) && all.some(Boolean)) {
      throw new Error(`PostNL wants a house number suffix for ${p.Postcode} ${p.Number} (${all.filter(Boolean).join(', ')}); Cardmarket has none`);
    }
    try { await tab.waitFor({ exists: SUCCESS }, 10000); } catch { throw new Error(`PostNL shows no address for ${p.Postcode} ${p.Number} ${p.Suffix}: ${await tab.call('q', 'errors')}`); }
    const found = await tab.call('q', 'successLines');
    log(`${p.Id}: lookup ${found.join(' / ')}`);
    const sm = (found[0] || '').match(/^(.+?)\s+\d/);
    if (found.length < 2 || !sm || Norm(sm[1]) !== Norm(p.Street)) throw new Error(`PostNL street '${found[0]}' differs from Cardmarket '${p.Street} ${p.Number}${p.Suffix}'`);
    if (Norm((found[1] || '').replace(/^\S+\s+/, '')) !== Norm(p.Town)) throw new Error(`PostNL city '${found[1]}' differs from Cardmarket '${p.Town}'`);
    step();   // address
  } else {
    manual = await foreignAddress(tab, p, log);
    step();   // address
    // The phone number is optional: one that PostNL rejects is taken out, the label is still made.
    if (p.Phone) {
      await fill(tab, S.sel('input[name=phoneNumber]'), p.Phone, 'Telefoon');
      await sleep(300);
      if (/invalid:phoneNumber/.test(await tab.call('q', 'errors'))) {
        await tab.call('fill', S.sel('input[name=phoneNumber]'), '');
        log(`${p.Id}: PostNL rejects the phone number '${p.Phone}'; it is not sent`);
      }
    }
  }
  const { email, from } = recipientEmail(p, { shipmentEmail, fallbackEmail, required: !p.Email && await tab.call('q', 'emailRequired') });
  if (from === 'missing') throw new Error(`PostNL requires an e-mail address for ${p.Country} and Cardmarket has none; set a fallback e-mail in Settings`);
  if (from === 'shipment') log(`${p.Id}: no e-mail on the sale: using Cardmarket's shipment address ${email}`);
  if (from === 'fallback') log(`${p.Id}: e-mail required for ${p.Country}: using the fallback e-mail`);
  await fill(tab, S.sel('input[name=emailAddress]'), email, 'E-mailadres');
  await sleep(300);
  const err = await tab.call('q', 'errors');
  if (err) throw new Error(`PostNL rejects the form: ${err}`);
  step();   // phone + e-mail
  await toCart(tab);
  step();
  log(`${p.Id}: in its cart (${await tab.call('q', 'total')})`);
  return { manual };
}

// Progress steps. Stamp code: page loaded, country, Brief of kaart, weight, quantity, in its cart.
// Shipping label: page loaded, country, product, weight band + option, address form, name, address,
// phone + e-mail, in its cart. At the end: carts merged, cart reloaded, total checked.
export const STEPS = { stamp: 6, tracked: 9, merge: 3 };

// All items in parallel (at most conc tabs at once); merge the carts into the first successful tab.
// onProgress(done, total, { items, of }): after every step of every item (see STEPS), for a progress bar;
// done/total count steps, items/of count the finished items. A failed item counts all its steps as done.
export async function buildCart({ stamps, tracked, fallbackEmail, shipmentEmail = true, conc = 6, windowId, log, onProgress = () => {} }) {
  const items = [...stamps.map(g => ({ kind: 'stamp', key: `${g.code} x${g.qty}`, g })), ...tracked.map(p => ({ kind: 'tracked', key: `${p.Id} ${p.Iso}`, p }))];
  const results = []; let next = 0, done = 0;
  const total = items.reduce((a, it) => a + STEPS[it.kind], 0) + STEPS.merge;
  const report = () => onProgress(Math.min(done, total), total, { items: results.length, of: items.length });
  report();
  await Promise.all(Array.from({ length: Math.min(conc, items.length) }, async () => {
    while (next < items.length) {
      const it = items[next++];
      const tab = await Tab.open(START, { file: 'content/pnl.js', ns: '__cmlPNL', windowId });
      tab.onPoll = t => cookieWall(t, m => log(`${it.key}: ${m}`));
      const r = { ...it, tab };
      let steps = 0;
      const step = () => { if (steps < STEPS[it.kind]) { steps++; done++; report(); } };
      try {
        const t = Date.now();
        if (it.kind === 'stamp') await stampFlow(tab, it.g, log, step);
        else Object.assign(r, await trackedFlow(tab, it.p, { fallbackEmail, shipmentEmail, log, step }));
        r.ok = true; r.ms = Date.now() - t;
        r.order = await tab.call('q', 'order'); r.total = euro(await tab.call('q', 'total'));
        if (!r.order) throw new Error('PostNL has no cart (current-order) in this tab');
      } catch (e) {
        r.ok = false; r.error = e.message;
        if (String(await tab.safe('q', '', 'path')).endsWith('/betalen')) r.error += ' (its tab is on the PostNL payment page /betalen, with the item in its cart)';
        log(`${it.key}: FAILED: ${r.error}`);
      }
      results.push(r);
      done += STEPS[it.kind] - steps;   // the rest of a failed item
      report();
    }
  }));
  const ok = results.filter(r => r.ok);
  const summary = { items: results.map(r => ({ kind: r.kind, key: r.key, ok: r.ok, error: r.error || null, manual: !!r.manual, total: r.total ?? null, ms: r.ms ?? null })) };
  if (!ok.length) { done = total; report(); return { ...summary, merged: false }; }   // failed tabs stay open to look at
  const base = ok[0];
  const holding = () => `${plural(ok.length, 'tab')} still holding items: ${ok.map(r => r.key).join(', ')}`;
  let entities, sum, expected, lines;
  try {
    entities = await base.tab.call('mergeOrders', ok.slice(1).map(r => r.order));
    done++; report();
    await base.tab.reload();
    await base.tab.waitFor({ text: 'Totaalbedrag' }, 20000, 'merged cart');
    done++; report();
    sum = euro(await base.tab.call('q', 'total'));
    expected = Math.round(ok.reduce((s, r) => s + (r.total || 0), 0) * 100) / 100;
    lines = await base.tab.call('q', 'cartLines');
  } catch (e) {
    done = total; report();
    log(`Cart merge FAILED: ${e.message}. No tab was closed; ${holding()}`);
    return { ...summary, merged: false, error: `Cart merge failed: ${e.message}` };
  }
  // A quantity of 2 is two entities but one line: compare lines with items, the total with the tab carts.
  const check = sum === expected && lines === ok.length;
  if (check) for (const r of ok.slice(1)) await r.tab.close();
  else log(`Cart merge check failed: no tab was closed; ${holding()}`);
  try { await ext.tabs.ungroup?.(base.tab.id); } catch { }   // tab groups: not in every Firefox
  await base.tab.activate();
  done = total; report();
  log(`Cart: ${count(ok.length, 'line')} (${count(entities, 'entity', 'entities')}), total € ${sum?.toFixed(2)} (expected € ${expected.toFixed(2)}, ${count(lines, 'line')} on the page)${check ? '' : ' - CHECK THE CART'}`);
  return { ...summary, merged: true, count: ok.length, entities, total: sum, expected, check };
}
