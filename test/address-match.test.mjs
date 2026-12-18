import test from 'node:test';
import assert from 'node:assert/strict';
import { Loose, queries, pickSuggestion, verdict, sameAddress } from '../extension/lib/address-match.js';
import { splitStreet } from '../extension/lib/plan.js';

// A tracked label as planSales makes it, from a street line and the extra lines.
const label = (iso, street, postcode, extras = []) => ({ Postcode: postcode, StreetLine: street, AddressLine: [...extras, street].join(', '), Manual: splitStreet(iso, street, extras) });

// The suggestion lists are PostNL's answers of 2026-12-18.
const WIEN = ['Stephansplatz 3, 1010 Wien, Austria', 'Stephansplatz 5/3, 1010 Wien, Austria', 'Stephansplatz 6/3, 1010 Wien, Austria', 'U-Bahn Station Stephansplatz 300, 1010 Wien, Austria', 'U-Bahn Station Stephansplatz 301, 1010 Wien, Austria'];
const BRUSSEL = ['Grote Markt 1, 1000 Brussel, Belgium', 'Grote Markt 13 1, 1000 Brussel, Belgium', 'Grote Markt 19 1, 1000 Brussel, Belgium', 'Grote Markt 3 1, 1000 Brussel, Belgium', 'Grand-Place 1, 1000 Bruxelles, Belgium'];
const PARIS = ['55 RUE DU FAUBOURG SAINT HONORÉ, 8E ARRONDISSEMENT, 75008 PARIS, France'];

test('the exact street and number wins among suggestions that only hold the number', () => {
  assert.equal(pickSuggestion(WIEN, label('AT', 'Stephansplatz 3', '1010')), 0);
  assert.equal(pickSuggestion(BRUSSEL, label('BE', 'Grote Markt 1', '1000')), 0);
  assert.equal(pickSuggestion(WIEN, label('AT', 'Stephansplatz 5/3', '1010')), 1);
});

test('case, accents, hyphens, number-first order and a part between street and postcode do not matter', () => {
  assert.equal(pickSuggestion(PARIS, label('FR', '55 Rue du Faubourg Saint-Honoré', '75008')), 0);
  assert.equal(pickSuggestion(['Unter Den Linden 77, 10117 Berlin, Germany'], label('DE', 'Unter den Linden 77', '10117')), 0);
  assert.equal(pickSuggestion(['Hauptstrasse 12A, 10623 Berlin, Germany'], label('DE', 'Hauptstr. 12 a', '10623')), 0);
  assert.equal(pickSuggestion(['Hauptstraße 12, 10623 Berlin, Germany'], label('DE', 'Hauptstrasse 12', '10623')), 0);
});

test('a suggestion with another postcode is never chosen', () => {
  assert.equal(pickSuggestion(['Unter Den Linden 77, 10117 Berlin, Germany'], label('DE', 'Unter den Linden 77', '80331')), -1);
  assert.equal(pickSuggestion(['Hauptstraße 12, 12345 Berlin, Germany', 'Hauptstraße 12, 10623 Berlin, Germany'], label('DE', 'Hauptstraße 12', '10623')), 1);
});

test('close: the same numbers and the long words of the street name', () => {
  assert.equal(pickSuggestion(['4 AVENUE DE LA REPUBLIQUE, 75011 PARIS, France', '14 AVENUE DE LA REPUBLIQUE, 75011 PARIS, France'], label('FR', '4 Av. de la République', '75011')), 0);
  // PostNL leaves the small words out (answers of 2026-12-18)
  assert.equal(pickSuggestion(['Calle Alcala 50, 28014 Madrid, MADRID, Spain'], label('ES', 'Calle de Alcalá, 50', '28014')), 0);
  assert.equal(pickSuggestion(['Carrer Ferran 1, 08002 Barcelona, BARCELONA, Spain', 'Carrer Ferran 10, 08002 Barcelona, BARCELONA, Spain', 'Carrer Ferran 11, 08002 Barcelona, BARCELONA, Spain'], label('ES', 'Carrer de Ferran 1', '08002')), 0);
  // no other number may be in the street part
  assert.equal(pickSuggestion(['Stephansplatz 5/3, 1010 Wien, Austria', 'Stephansplatz 6/3, 1010 Wien, Austria'], label('AT', 'Stephansplatz 3', '1010')), -1);
  // another street with the same number
  assert.equal(pickSuggestion(['Lindenweg 77, 10117 Berlin, Germany'], label('DE', 'Unter den Linden 77', '10117')), -1);
  // a street name of short words only has nothing to compare
  assert.equal(pickSuggestion(['Rue du Lac 3 A, 1000 Bruxelles, Belgium'], label('BE', 'Rue du Lac 3', '1000')), -1);
});

test('two different suggestions in the best tier choose none; the same text twice chooses the first', () => {
  assert.equal(pickSuggestion(['Grote Markt 1, 1000 Brussel, Belgium', 'Grote Markt 1, 1000 Bruxelles, Belgium'], label('BE', 'Grote Markt 1', '1000')), -1);
  assert.equal(pickSuggestion(['Grote Markt 1, 1000 Brussel, Belgium', 'Grote Markt 1, 1000 Brussel, Belgium'], label('BE', 'Grote Markt 1', '1000')), 0);
  assert.equal(pickSuggestion([], label('BE', 'Grote Markt 1', '1000')), -1);
});

test('without a house number only the street line as written can match', () => {
  const p = label('IE', 'Rose Cottage', 'D02 X285');
  assert.equal(p.Manual, null);
  assert.equal(pickSuggestion(['Rose Cottage, D02 X285 Dublin, Ireland', 'Rose Cottage Lane 1, D02 X285 Dublin, Ireland'], p), 0);
  assert.equal(pickSuggestion(['Rose Cottage Lane 1, D02 X285 Dublin, Ireland'], p), -1);
});

test('queries: the clean street line first, then the line as written, without doubles', () => {
  assert.deepEqual(queries('DE', label('DE', 'Unter den Linden 77', '10117')), ['Unter den Linden 77']);
  assert.deepEqual(queries('DE', label('DE', 'Hauptstraße 12 Haus 3', '10623', ['c/o Hotel'])), ['Hauptstraße 12', 'Hauptstraße 12 Haus 3']);
  assert.deepEqual(queries('FR', label('FR', '12 bis rue de la Paix', '75002')), ['12 bis rue de la Paix']);
  assert.deepEqual(queries('BE', label('BE', 'Rue de la Loi 16 bte 4', '1000')), ['Rue de la Loi 16', 'Rue de la Loi 16 bte 4']);
  assert.deepEqual(queries('IT', label('IT', 'Via Roma 10/B', '00186')), ['Via Roma 10B', 'Via Roma 10/B']);
  assert.deepEqual(queries('IE', label('IE', 'Rose Cottage', 'D02 X285')), ['Rose Cottage']);
  // a run saved before StreetLine existed
  assert.deepEqual(queries('DE', { Postcode: '1', Manual: null, AddressLine: 'Am Stock' }), ['Am Stock']);
});

test('sameAddress: the green box must hold the postcode and the house number', () => {
  const p = label('DE', 'Unter den Linden 77', '10117');
  assert.equal(sameAddress('Unter Den Linden 77\n10117 Berlin\nGermany', p), true);
  assert.equal(sameAddress('Unter Den Linden 177\n10117 Berlin\nGermany', p), false);
  assert.equal(sameAddress('Unter Den Linden 77\n10119 Berlin\nGermany', p), false);
  assert.equal(sameAddress('', p), false);
  assert.equal(sameAddress('Rådhuspladsen\n111 20 Stockholm', { Postcode: '11120', Manual: null }), true);
});

test('verdict: not found wins over suggestions of an older search; no answer and no clear suggestion say why', () => {
  const p = label('DE', 'Unter den Linden 77', '10117'), sugg = ['Unter Den Linden 77, 10117 Berlin, Germany'];
  assert.deepEqual(verdict({ notFound: false, suggestions: sugg }, p), { text: sugg[0] });
  assert.deepEqual(verdict({ notFound: true, suggestions: sugg }, p), { why: 'PostNL did not find the address' });
  assert.deepEqual(verdict(null, p), { why: 'PostNL gave no answer' });
  assert.deepEqual(verdict({ notFound: false, suggestions: ['Lindenweg 77, 10117 Berlin, Germany'] }, p), { why: 'no clear suggestion (Lindenweg 77, 10117 Berlin, Germany)' });
});

test('Loose', () => {
  assert.equal(Loose('Hauptstr. 12 a'), 'hauptstrasse12a');
  assert.equal(Loose('Straße des 17. Juni'), 'strassedes17juni');
  assert.equal(Loose('Saint-Honoré'), 'sainthonore');
});
