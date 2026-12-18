import test from 'node:test';
import assert from 'node:assert/strict';

let clicked = 0;
const button = text => ({ innerText: text, textContent: text, getAttribute: () => null, getClientRects: () => [1], click: () => { clicked++; } });
globalThis.getComputedStyle = () => ({ visibility: 'visible' });
let element = null;
globalThis.window = globalThis;
globalThis.location = { pathname: '/nl/verzenden' };
globalThis.document = { querySelector: () => element, querySelectorAll: () => [] };
await import('../extension/content/pnl.js');
const spec = { k: 'sel', v: 'button' };
const click = () => window.__cmlPNL.click(spec);

test('click presses an ordinary button', () => {
  clicked = 0; element = button('Verder'); location.pathname = '/nl/verzenden';
  assert.equal(click(), true);
  assert.equal(clicked, 1);
});

test('click refuses on the payment page', () => {
  clicked = 0; element = button('Verder'); location.pathname = '/nl/verzenden/betalen';
  assert.equal(click(), false);
  assert.equal(clicked, 0);
});

test('click refuses an element whose text speaks of paying or ordering', () => {
  location.pathname = '/nl/verzenden';
  for (const text of ['Nu betalen', 'Bestelling plaatsen', 'Afrekenen', 'Pay now', 'Place ORDER']) {
    clicked = 0; element = button(text);
    assert.equal(click(), false, text);
    assert.equal(clicked, 0, text);
  }
});

test('click presses an address suggestion whose text contains a deny-listed word', () => {
  location.pathname = '/nl/verzenden'; clicked = 0;
  const q = document.querySelectorAll;
  document.querySelectorAll = () => [button('Norderstraße 5, Norderstedt'), button('Rue du Paysan')];
  try {
    assert.equal(window.__cmlPNL.click({ k: 'suggText', v: 'Norderstraße 5, Norderstedt' }), true);
    assert.equal(window.__cmlPNL.click({ k: 'suggText', v: 'Rue du Paysan' }), true);
    assert.equal(clicked, 2);
    element = button('Betalen');
    assert.equal(window.__cmlPNL.click({ k: 'sel', v: 'button' }), false);
    assert.equal(clicked, 2);
    location.pathname = '/nl/verzenden/betalen';
    assert.equal(window.__cmlPNL.click({ k: 'suggText', v: 'Rue du Paysan' }), false);
    assert.equal(clicked, 2);
  } finally { document.querySelectorAll = q; location.pathname = '/nl/verzenden'; }
});

const field = (label, proto = Object.prototype) => ({ labels: [{ innerText: label }], __proto__: proto });
const withFields = (fields, fn) => { const q = document.querySelectorAll; document.querySelectorAll = sel => (sel === 'input,textarea' ? fields : []); try { return fn(); } finally { document.querySelectorAll = q; } };
const byLabel = () => window.__cmlPNL.exists({ k: 'label', v: 'Straat' });

test('a label spec throws when no field or several fields match', () => {
  withFields([field('Postcode')], () => assert.throws(byLabel, /0 fields/));
  withFields([field('Straat'), field('Straatnaam')], () => assert.throws(byLabel, /2 fields/));
  withFields([field('Straat'), field('Postcode')], () => assert.equal(byLabel(), true));
});

test('fill finds the value setter further up the prototype chain', () => {
  const base = { set value(v) { this._v = v; }, get value() { return this._v; } };
  const input = Object.assign(Object.create(Object.create(base)), { labels: [{ innerText: 'Straat' }], scrollIntoView() {}, focus() {}, blur() {}, dispatchEvent() {} });
  globalThis.Event = class {}; globalThis.FocusEvent = class {};
  withFields([input], () => assert.equal(window.__cmlPNL.fill({ k: 'label', v: 'Straat' }, 'Dorpsstraat'), 'Dorpsstraat'));
});

// A page as a map from selector to elements, for the address state (q addr).
const el = (text = '', o = {}) => ({ innerText: text, textContent: text, getAttribute: () => null, getClientRects: () => (o.hidden ? [] : [1]), labels: o.label ? [{ innerText: o.label }] : [], click() {} });
const withPage = (map, fn) => {
  const q = document.querySelector, qa = document.querySelectorAll;
  document.querySelectorAll = sel => map[sel] || []; document.querySelector = sel => (map[sel] || [])[0] || null;
  try { return fn(); } finally { document.querySelector = q; document.querySelectorAll = qa; }
};
const addr = map => withPage(map, () => window.__cmlPNL.q('addr'));
const LINE = 'textarea[formcontrolname=addressLine]', STREET = 'input[name=streetName]', SUGG = '.pnl-address-suggestion-item';
const manualLink = el('Adres zelf invullen zonder controle'), notFoundLink = el('Of vul alle losse adresvelden zelf in.');

test('addr: the lookup form with suggestions, and while PostNL searches', () => {
  const st = addr({ [LINE]: [el()], [SUGG]: [el('Stephansplatz 3,\n 1010 Wien, Austria'), el('Stephansplatz 5/3, 1010 Wien, Austria')], button: [manualLink] });
  assert.deepEqual(st, { form: 'lookup', loading: false, notFound: false, suggestions: ['Stephansplatz 3, 1010 Wien, Austria', 'Stephansplatz 5/3, 1010 Wien, Austria'], manualBtn: true, changeBtn: false, nrOptional: false, box: '' });
  assert.equal(addr({ [LINE]: [el()], '.loading': [el('Zoeken')] }).loading, true);
  assert.equal(addr({ [LINE]: [el()], '.loading': [el('Zoeken', { hidden: true })] }).loading, false);
});

test('addr: not found; a hidden suggestion of an older search does not count, a visible one is reported beside it', () => {
  const error = el('Sorry, we kunnen het adres niet vinden. Check het adres en probeer het nog eens.');
  const st = addr({ [LINE]: [el()], '.stamp-alert--error': [error], [SUGG]: [el('Unter Den Linden 77, 10117 Berlin, Germany', { hidden: true })], button: [notFoundLink] });
  assert.deepEqual([st.form, st.notFound, st.suggestions, st.manualBtn], ['lookup', true, [], true]);
  const both = addr({ [LINE]: [el()], '.stamp-alert--error': [error], [SUGG]: [el('Unter Den Linden 77, 10117 Berlin, Germany')] });
  assert.deepEqual([both.notFound, both.suggestions.length], [true, 1]);
  // an error box about something else is not "not found"
  assert.equal(addr({ [LINE]: [el()], '.stamp-alert--error': [el('Er ging iets mis')] }).notFound, false);
});

test('addr: a chosen suggestion, the manual fields and the direct form', () => {
  const change = el('Adres wijzigen');
  const chosen = addr({ '.stamp-alert--success': [el('Unter Den Linden 77\n10117 Berlin\nGermany')], 'button,a': [change] });
  assert.deepEqual([chosen.form, chosen.changeBtn, chosen.box], ['chosen', true, 'Unter Den Linden 77\n10117 Berlin\nGermany']);
  const nr = el('', { label: 'Huisnummer' }), street = el('', { label: 'Straatnaam' });
  const manual = addr({ [STREET]: [street], 'input,textarea': [street, nr], '.stamp-alert--information': [el('Het adres wordt niet meer gecheckt.')] });
  assert.deepEqual([manual.form, manual.nrOptional], ['manual', false]);
  const direct = addr({ [STREET]: [street], 'input,textarea': [street, el('', { label: 'Huisnummer (niet verplicht)' })] });
  assert.deepEqual([direct.form, direct.nrOptional], ['direct', true]);
  assert.equal(addr({}).form, null);
  assert.equal(addr({ [STREET]: [el('', { hidden: true })] }).form, null);
});

test('a suggestion is found by its text, and only when it is visible', () => {
  const a = el('Grote Markt 1, 1000 Brussel, Belgium', { hidden: true }), b = el('Grote Markt 1, 1000 Brussel, Belgium');
  withPage({ [SUGG]: [a, b] }, () => {
    assert.equal(window.__cmlPNL.exists({ k: 'suggText', v: 'Grote Markt 1, 1000 Brussel, Belgium' }), true);
    assert.equal(window.__cmlPNL.exists({ k: 'suggText', v: 'Grote Markt 13 1, 1000 Brussel, Belgium' }), false);
  });
  withPage({ [SUGG]: [a] }, () => assert.equal(window.__cmlPNL.exists({ k: 'suggText', v: 'Grote Markt 1, 1000 Brussel, Belgium' }), false));
});

test('cardsChanged: the product cards of the country before do not count', () => {
  const card = text => ({ closest: () => ({ innerText: text }) });
  const nl = [card('Brief of kaart\n€ 1,31'), card('Brievenbuspakje\n0 tot 2 kilo\n€ 4,55')], dk = [card('Brief of kaart\n€ 1,90'), card('Brievenbuspakje\n0 tot 1 kilo\nvanaf € 10,25')];
  const cards = list => withPage({ 'input[name=package]': list }, () => window.__cmlPNL.q('cards'));
  const before = cards(nl);
  assert.equal(before, 'Brief of kaart € 1,31 | Brievenbuspakje 0 tot 2 kilo € 4,55');
  const changed = list => withPage({ 'input[name=package]': list }, () => window.__cmlPNL.q('cardsChanged', before));
  assert.equal(changed(nl), false);
  assert.equal(changed([]), false);
  assert.equal(changed(dk), true);
});
