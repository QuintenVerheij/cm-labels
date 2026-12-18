// PostNL's address check outside NL: what to search for, which suggestion is the address of the sale, and
// whether the address PostNL shows after the choice is that address. Pure functions: no page, no tab.
//
// p is a tracked label from planSales: Postcode, Manual ({ Street, Nr, Ext } or null), StreetLine (the street
// line as on Cardmarket) and AddressLine (the extra lines and the street line).

// Compare key: lower case, no accents, "ß" = "ss", "str." at the end of a word = "strasse", letters and digits only.
export const Loose = s => String(s ?? '').toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/\p{Mn}/gu, '')
  .replace(/str\.?(?=[\s,]|$)/g, 'strasse').replace(/[^a-z0-9]/g, '');
const numbers = s => (String(s ?? '').match(/\d+/g) || []).map(Number).sort((a, b) => a - b).join(',');
// The words of a street name that tell it apart: 4 letters or more ("rue de la Paix" -> paix).
const longWords = s => String(s ?? '').toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/\p{Mn}/gu, '').split(/[^a-z]+/).filter(w => w.length >= 4);

const houseNumber = m => m.Nr + (m.Ext ? (m.Ext.length === 1 ? m.Ext : ' ' + m.Ext) : '');

// The lines to search with, best first: the street and house number without the extra text (PostNL finds
// nothing for "c/o Hotel, Unter den Linden 77, 3. Stock"), then the street line as the buyer wrote it.
// FR and LU write the number first.
export function queries(iso, p) {
  const m = p.Manual;
  const clean = m ? (['FR', 'LU'].includes(iso) ? `${houseNumber(m)} ${m.Street}` : `${m.Street} ${houseNumber(m)}`) : '';
  const list = [clean, p.StreetLine].map(x => String(x ?? '').trim()).filter(Boolean);
  if (!list.length && p.AddressLine) list.push(p.AddressLine);
  const key = x => x.toLowerCase().replace(/\s+/g, ' ');
  return list.filter((x, i) => list.findIndex(y => key(y) === key(x)) === i);
}

// A suggestion reads "Stephansplatz 3, 1010 Wien, Austria" (FR: "55 RUE X, 8E ARRONDISSEMENT, 75008 PARIS,
// France"): the part before the first comma is the street with the house number, the rest holds the postcode.
// Returns the index of the one suggestion that is the address, or -1.
//   exact: the street part is the street + number of the sale (either order), or the street line as written.
//   close: the same numbers and no others ("Stephansplatz 5/3" is not "Stephansplatz 3"), and every long word of
//          the street name ("Av. de la République 4" finds "4 AVENUE DE LA REPUBLIQUE").
// A tier with two different suggestions chooses none: PostNL's text is then not enough to tell them apart.
export function pickSuggestion(texts, p) {
  const m = p.Manual, pc = Loose(p.Postcode);
  const keys = new Set([m && `${m.Street} ${m.Nr}${m.Ext}`, m && `${m.Nr}${m.Ext} ${m.Street}`, p.StreetLine].filter(Boolean).map(Loose).filter(Boolean));
  const parts = texts.map((t, i) => { const c = String(t).indexOf(','); return { i, head: c < 0 ? String(t) : String(t).slice(0, c), rest: c < 0 ? '' : String(t).slice(c), all: Loose(t) }; })
    .filter(x => pc && Loose(x.rest).includes(pc));
  const one = list => (list.length && list.every(x => x.all === list[0].all) ? list[0].i : -1);
  const exact = parts.filter(x => keys.has(Loose(x.head)));
  if (exact.length) return one(exact);
  if (!m) return -1;
  const want = numbers(`${m.Street} ${m.Nr} ${m.Ext}`), words = longWords(m.Street);
  if (!words.length) return -1;
  return one(parts.filter(x => numbers(x.head) === want && words.every(w => longWords(x.head).includes(w))));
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
// house number as a number of its own.
export function sameAddress(box, p) {
  const text = String(box ?? '');
  if (!p.Postcode || !Loose(text).includes(Loose(p.Postcode))) return false;
  return !p.Manual || new RegExp(`(?<!\\d)${p.Manual.Nr}(?!\\d)`).test(text);
}
