// PostNL's address check outside NL: what to search for, which suggestion is the address of the sale, and
// whether the address PostNL shows after the choice is that address. Pure functions: no page, no tab.
//
// p is a tracked label from planSales: Postcode, Manual ({ Street, Nr, Ext } or null), StreetLine (the street
// line as on Cardmarket) and AddressLine (the extra lines and the street line).
//
// A wrong choice sends a parcel to another address, so every rule here errs to "no choice": the address then
// goes in the separate fields by hand, unchecked but as the buyer wrote it.

// Words and numbers of an address text: lower case, no accents, "ß" = "ss", "str." at the end of a word =
// "strasse", split at everything that is not a letter or a digit. A house number takes its suffix with it
// ("12 a", "12-A", "12a" -> 12a; "12 bis" -> 12bis), so 12 and 12A are different and so are 131 and "13 1".
export function tokens(s) {
  const raw = String(s ?? '').toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/\p{Mn}/gu, '')
    .replace(/str\.?(?=[\s,]|$)/g, 'strasse').replace(/(\d)([a-z])/g, '$1 $2').split(/[^a-z0-9]+/).filter(Boolean);
  const out = [];
  for (const t of raw) {
    if (/^([a-z]|bis|ter|quater)$/.test(t) && /^\d+$/.test(out[out.length - 1] ?? '')) out[out.length - 1] += t;
    else out.push(t);
  }
  return out;
}
export const Loose = s => tokens(s).join('');
const key = s => tokens(s).join(' ');
const isNumber = t => /^\d/.test(t);
const sameSet = (a, b) => a.length === b.length && [...a].sort().join(' ') === [...b].sort().join(' ');

const houseNumber = m => m.Nr + (m.Ext ? (m.Ext.length === 1 ? m.Ext : ' ' + m.Ext) : '');

// The lines to search with, best first: the street and house number without the extra text (PostNL finds
// nothing for "c/o Hotel, Unter den Linden 77, 3. Stock"), then the street line as the buyer wrote it.
// FR and LU write the number first.
export function queries(iso, p) {
  const m = p.Manual;
  const clean = m ? (['FR', 'LU'].includes(iso) ? `${houseNumber(m)} ${m.Street}` : `${m.Street} ${houseNumber(m)}`) : '';
  const list = [clean, p.StreetLine].map(x => String(x ?? '').trim()).filter(Boolean);
  if (!list.length && p.AddressLine) list.push(p.AddressLine);
  const written = x => x.toLowerCase().replace(/\s+/g, ' ');
  return list.filter((x, i) => list.findIndex(y => written(y) === written(x)) === i);
}

// The postcode as a text of its own in s: "10623" is not in "110623", "111 20" is "11120".
function hasPostcode(s, postcode) {
  const pc = tokens(postcode).join('');
  if (!pc) return false;
  const text = String(s ?? '').toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '');
  return new RegExp(`(?<![a-z0-9])${[...pc].join('[\\s-]?')}(?![a-z0-9])`).test(text);
}

// A suggestion reads "Stephansplatz 3, 1010 Wien, Austria" (FR: "55 RUE X, 8E ARRONDISSEMENT, 75008 PARIS,
// France"): the part before the first comma is the street with the house number, the rest holds the postcode.
// Returns the index of the one suggestion that is the address, or -1. The postcode must be in the rest.
//   exact: the street part has the words and numbers of the sale's street + house number, in the same order
//          (number first or last). Without a house number in the sale: those of the street line as written.
//          The street line with its extra text ("Stephansplatz 5/3") is not a key when it could be split: the
//          extra text goes in its own fields after the choice.
//   close: PostNL leaves small words out ("Calle de Alcalá 50" is "Calle Alcala 50"). The same numbers with
//          the same suffixes, the same words of 4 letters or more, and no short word that the sale does not
//          have. "3 Rue Pasteur" is not "3 Rue Louis Pasteur", "Hauptstraße 12a" is not "Hauptstraße 12".
// A tier with two different suggestions chooses none: PostNL's text is then not enough to tell them apart.
export function pickSuggestion(texts, p) {
  const m = p.Manual;
  const keys = new Set((m ? [`${m.Street} ${m.Nr}${m.Ext}`, `${m.Nr}${m.Ext} ${m.Street}`] : [p.StreetLine]).map(key).filter(Boolean));
  const parts = texts.map((t, i) => { const c = String(t).indexOf(','); return { i, head: c < 0 ? String(t) : String(t).slice(0, c), rest: c < 0 ? '' : String(t).slice(c), all: key(t) }; })
    .filter(x => hasPostcode(x.rest, p.Postcode));
  const one = list => (list.length && list.every(x => x.all === list[0].all) ? list[0].i : -1);
  const exact = parts.filter(x => keys.has(key(x.head)));
  if (exact.length) return one(exact);
  if (!m) return -1;
  const split = list => ({ nums: list.filter(isNumber), long: list.filter(t => !isNumber(t) && t.length >= 4), short: list.filter(t => !isNumber(t) && t.length < 4) });
  const w = split(tokens(`${m.Street} ${m.Nr}${m.Ext}`));
  if (!w.long.length) return -1;
  return one(parts.filter(x => { const h = split(tokens(x.head)); return sameSet(h.nums, w.nums) && sameSet(h.long, w.long) && h.short.every(t => w.short.includes(t)); }));
}

// What to do with PostNL's answer to one search (q addr in content/pnl.js; null = no answer in time): text, the
// suggestion to choose, or why none is chosen. "Not found" wins over suggestions: the buttons of an older
// search can still be in the page.
export function verdict(st, p) {
  if (!st) return { why: 'PostNL gave no answer' };
  if (st.notFound) return { why: 'PostNL did not find the address' };
  const k = pickSuggestion(st.suggestions, p);
  return k < 0 ? { why: `no clear suggestion (${st.suggestions.join(' | ')})` } : { text: st.suggestions[k] };
}

// The address PostNL shows after the choice (the lines of the green box): the postcode of the sale, and its
// house number with its suffix as a number of its own (12 is not 12A, and not 112).
export function sameAddress(box, p) {
  if (!hasPostcode(box, p.Postcode)) return false;
  return !p.Manual || tokens(box).includes(tokens(`${p.Manual.Nr}${p.Manual.Ext}`).join(''));
}
