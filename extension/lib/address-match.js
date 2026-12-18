// PostNL's address check outside NL: what to search for, which suggestion is the address of the sale, and
// whether the address PostNL shows after the choice is that address. Pure functions: no page, no tab.
//
// p is a tracked label from planSales: Postcode, Manual ({ Street, Nr, Ext } or null), StreetLine (the street
// line as on Cardmarket) and AddressLine (the extra lines and the street line).
//
// A wrong choice sends a parcel to another address, so every rule here errs to "no choice": the address then
// goes in the separate fields by hand, unchecked but as the buyer wrote it.

// Words and numbers of an address text: lower case, no accents, "ß" = "ss", "str." at the end of a word =
// "strasse", split at everything that is not a letter or a digit of any script (Greek and Cyrillic words stay
// words). A house number takes its suffix with it ("12 a", "12-A", "12a" -> 12a; "12 bis" -> 12bis), so 12 and
// 12A are different and so are 131 and "13 1".
const FOLD = { ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', æ: 'ae', œ: 'oe', ı: 'i' };
const fold = s => String(s ?? '').toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/\p{Mn}/gu, '').replace(/[øłđðþæœı]/g, c => FOLD[c]);
export function tokens(s) {
  const raw = fold(s).replace(/str\.?(?=[\s,\d]|$)/g, 'strasse ').replace(/(\d)(\p{L})/gu, '$1 $2').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const out = [];
  for (const t of raw) {
    if (/^(\p{L}|bis|ter|quater)$/u.test(t) && /^\d+$/.test(out[out.length - 1] ?? '')) out[out.length - 1] += t;
    else out.push(t);
  }
  return out;
}
export const Loose = s => tokens(s).join('');
const key = s => tokens(s).join(' ');
const isNumber = t => /^\d/.test(t);
const sameSet = (a, b) => a.length === b.length && [...a].sort().join(' ') === [...b].sort().join(' ');
// The articles that PostNL leaves out of a street name ("Calle de Alcalá" is "Calle Alcala"). Every other
// word tells streets apart, however short: "Rue du Dr Roux" is not "Rue Roux", "Am Markt" is not "Markt",
// "Calle E" is not "Calle D", "Calle Dos de Mayo" is not "Calle Mayo", "Albert I" is not "Albert".
const SMALL = new Set(['de', 'del', 'della', 'dello', 'delle', 'dei', 'des', 'du', 'la', 'le', 'el', 'los', 'las', 'les', 'di', 'da', 'do', 'das']);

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

// The postcode as a text of its own in one line of s: "10623" is not in "110623". A space or dash is taken or
// left only where the sale's postcode has one ("111 20" is "11120", "L-1234" is "L1234"); numbers that only stand
// next to each other are not a postcode ("Haus 101 17" is not 10117).
function hasPostcode(s, postcode) {
  const pc = fold(postcode).trim().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (!pc.length) return false;
  return new RegExp(`(?<![\\p{L}\\p{N}])${pc.join('[ -]?')}(?![\\p{L}\\p{N}])`, 'u').test(fold(s));
}

// Is this street part ("Stephansplatz 3", "55 RUE DU FAUBOURG SAINT HONORÉ") the street and house number of
// the sale? 'exact', 'close' or null.
//   exact: the words and numbers of the sale's street + house number, in the same order (number first or last).
//          Without a house number in the sale: those of the street line as written. The street line with its
//          extra text ("Stephansplatz 5/3") is not a key when it could be split: the extra text goes in its own
//          fields after the choice.
//   close: PostNL leaves articles out. The house number with its suffix at the start or the end, the other
//          numbers in the same order ("Via 4 Novembre 10" is not "Via 10 Novembre 4"), the same other words in
//          the same order, and the same articles or none on one side ("Rue des Bois" is not "Rue du Bois").
//          "3 Rue Pasteur" is not "3 Rue Louis Pasteur", "Hauptstraße 12a" is not "Hauptstraße 12".
// A split that the street line does not back chooses nothing: "Hauptstraße 12-A" is split as number 12 with the
// extra text A, and number 12 is another house.
function streetIs(head, p) {
  const m = p.Manual, h = tokens(head);
  if (!h.some(t => !isNumber(t))) return null;
  // no house number could be split off: the street line as written, unless a number is in the extra lines
  if (!m) return h.join(' ') === key(p.StreetLine) && tokens(p.AddressLine).filter(isNumber).every(t => h.includes(t)) ? 'exact' : null;
  const nr = tokens(`${m.Nr}${m.Ext}`).join(''), street = tokens(m.Street);
  if (p.StreetLine && !tokens(p.StreetLine).includes(nr)) return null;
  if ([[...street, nr], [nr, ...street]].some(k => k.join(' ') === h.join(' '))) return 'exact';
  const split = list => ({ words: list.filter(t => !isNumber(t) && !SMALL.has(t)), small: list.filter(t => SMALL.has(t)), nums: list.filter(isNumber) });
  const a = split(h), w = split(street);
  if (!w.words.some(t => t.length >= 4) || a.words.join(' ') !== w.words.join(' ')) return null;
  if (a.small.length && w.small.length && !sameSet(a.small, w.small)) return null;
  // the house number is the first or the last word; the numbers of the street name follow in their order
  const rest = h[h.length - 1] === nr ? h.slice(0, -1) : h[0] === nr ? h.slice(1) : null;
  return rest && rest.filter(isNumber).join(' ') === w.nums.join(' ') ? 'close' : null;
}

// A suggestion reads "Stephansplatz 3, 1010 Wien, Austria" (FR: "55 RUE X, 8E ARRONDISSEMENT, 75008 PARIS,
// France"): the part before the first comma is the street with the house number, the rest holds the postcode.
// Returns the index of the one suggestion that is the address (streetIs, and the postcode of the sale in the
// rest), or -1. Exact goes before close. A tier with two different suggestions chooses none: PostNL's text is
// then not enough to tell them apart.
export function pickSuggestion(texts, p) {
  const parts = texts.map((t, i) => { const c = String(t).indexOf(','); return { i, head: c < 0 ? String(t) : String(t).slice(0, c), rest: c < 0 ? '' : String(t).slice(c), all: key(t) }; })
    .filter(x => hasPostcode(x.rest, p.Postcode)).map(x => ({ ...x, is: streetIs(x.head, p) }));
  const one = list => (list.length && list.every(x => x.all === list[0].all) ? list[0].i : -1);
  const exact = parts.filter(x => x.is === 'exact');
  return one(exact.length ? exact : parts.filter(x => x.is === 'close'));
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

// The address PostNL shows after the choice (the lines of the green box, the street line first): the street
// and house number of the sale by the same rule as for a suggestion, and its postcode in the other lines.
export function sameAddress(box, p) {
  const lines = String(box ?? '').split('\n').map(l => l.trim()).filter(Boolean);
  return lines.length > 1 && !!streetIs(lines[0], p) && hasPostcode(lines.slice(1).join('\n'), p.Postcode);
}
