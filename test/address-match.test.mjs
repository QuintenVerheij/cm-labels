import test from 'node:test';
import assert from 'node:assert/strict';
import { Loose, tokens, queries, pickSuggestion, verdict, sameAddress } from '../extension/lib/address-match.js';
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
  // 'Stephansplatz 5/3' is number 5 with extra text 3: the extra text goes in its own field, so number 5 is wanted
  assert.equal(pickSuggestion(WIEN, label('AT', 'Stephansplatz 5/3', '1010')), -1);
  assert.equal(pickSuggestion([...WIEN, 'Stephansplatz 5, 1010 Wien, Austria'], label('AT', 'Stephansplatz 5/3', '1010')), 5);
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
  assert.equal(pickSuggestion(['4 AVENUE REPUBLIQUE, 75011 PARIS, France', '14 AVENUE REPUBLIQUE, 75011 PARIS, France'], label('FR', '4 Avenue de la République', '75011')), 0);
  // an abbreviation is another word: no choice
  assert.equal(pickSuggestion(['4 AVENUE DE LA REPUBLIQUE, 75011 PARIS, France'], label('FR', '4 Av. de la République', '75011')), -1);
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

test('a house number suffix is part of the number, in both directions', () => {
  assert.equal(pickSuggestion(['Hauptstraße 12, 10623 Berlin, Germany'], label('DE', 'Hauptstraße 12a', '10623')), -1);
  assert.equal(pickSuggestion(['Hauptstraße 12A, 10623 Berlin, Germany'], label('DE', 'Hauptstraße 12', '10623')), -1);
  assert.equal(pickSuggestion(['Hauptstraße 12, 10623 Berlin, Germany', 'Hauptstraße 12 A, 10623 Berlin, Germany'], label('DE', 'Hauptstraße 12a', '10623')), 1);
  assert.equal(pickSuggestion(['12 BIS RUE DE LA PAIX, 75002 PARIS, France', '12 RUE DE LA PAIX, 75002 PARIS, France'], label('FR', '12 bis rue de la Paix', '75002')), 0);
  const p = label('DE', 'Hauptstraße 12a', '10623');
  assert.equal(sameAddress('Hauptstraße 12\n10623 Berlin', p), false);
  assert.equal(sameAddress('Hauptstraße 12 A\n10623 Berlin', p), true);
  assert.equal(sameAddress('Hauptstraße 12A\n10623 Berlin', label('DE', 'Hauptstraße 12', '10623')), false);
});

test('another street with the words of the sale in it is not the street', () => {
  assert.equal(pickSuggestion(['3 RUE LOUIS PASTEUR, 75011 PARIS, France'], label('FR', '3 Rue Pasteur', '75011')), -1);
  assert.equal(pickSuggestion(['5 IMPASSE VICTOR HUGO, 75011 PARIS, France'], label('FR', '5 Rue Victor Hugo', '75011')), -1);
  assert.equal(pickSuggestion(['Alte Hauptstraße 5, 10623 Berlin, Germany'], label('DE', 'Hauptstraße 5', '10623')), -1);
  assert.equal(pickSuggestion(['Via Garibaldi 5, 1000 Bruxelles, Belgium'], label('BE', 'Rue Garibaldi 5', '1000')), -1);
});

test('numbers are compared as numbers: 131 is not "13 1", 53 is not 5/3, 10623 is not in 110623', () => {
  assert.equal(pickSuggestion(BRUSSEL, label('BE', 'Grote Markt 131', '1000')), -1);
  assert.equal(pickSuggestion(WIEN, label('AT', 'Stephansplatz 53', '1010')), -1);
  assert.equal(pickSuggestion(['Hauptstraße 12, 110623 Berlin, Germany'], label('DE', 'Hauptstraße 12', '10623')), -1);
  assert.equal(pickSuggestion(['Storgatan 5, 111 20 Stockholm, Sweden'], label('SE', 'Storgatan 5', '111 20')), 0);
  assert.equal(pickSuggestion(['Storgatan 5, 11120 Stockholm, Sweden'], label('SE', 'Storgatan 5', '111 20')), 0);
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

test('sameAddress: the green box must be the street, the house number and the postcode of the sale', () => {
  const p = label('DE', 'Unter den Linden 77', '10117');
  assert.equal(sameAddress('Unter Den Linden 77\n10117 Berlin\nGermany', p), true);
  assert.equal(sameAddress('Unter Den Linden 177\n10117 Berlin\nGermany', p), false);
  assert.equal(sameAddress('Unter Den Linden 77\n10119 Berlin\nGermany', p), false);
  assert.equal(sameAddress('Bahnhofstraße 77\n10117 Berlin\nGermany', p), false);
  assert.equal(sameAddress('', p), false);
  assert.equal(sameAddress('Unter Den Linden 77, 10117 Berlin', p), false);
  // a number in the postcode is not the house number
  assert.equal(sameAddress('Drottninggatan 5\n111 20 Stockholm\nSweden', label('SE', 'Drottninggatan 20', '111 20')), false);
  assert.equal(sameAddress('55 RUE DU FAUBOURG SAINT HONORÉ\n8E ARRONDISSEMENT\n75008 PARIS\nFrance', label('FR', '55 Rue du Faubourg Saint-Honoré', '75008')), true);
  assert.equal(sameAddress('Rose Cottage\nD02 X285 Dublin', label('IE', 'Rose Cottage', 'D02 X285')), true);
});

test('words of another script stay words', () => {
  assert.equal(pickSuggestion(['Αθηνάς 5, 105 63 Αθήνα, Greece'], label('GR', 'Ερμού 5', '105 63')), -1);
  assert.equal(pickSuggestion(['Αθηνάς 5, 105 63 Αθήνα, Greece', 'Ερμού 5, 105 63 Αθήνα, Greece'], label('GR', 'Ερμού 5', '105 63')), 1);
  assert.equal(pickSuggestion(['ул. Алабин 5, 1000 София, Bulgaria'], label('BG', 'ул. Витоша 5', '1000')), -1);
  assert.equal(pickSuggestion(['Stergade 5, 1100 København, Denmark'], label('DK', 'Østergade 5', '1100')), -1);
  assert.equal(pickSuggestion(['Østergade 5, 1100 København, Denmark'], label('DK', 'Østergade 5', '1100')), 0);
  assert.equal(pickSuggestion(['5, 1100 København, Denmark'], label('DK', 'Østergade 5', '1100')), -1);
});

test('numbers in a street name keep their place, and short words count unless PostNL leaves them out', () => {
  assert.equal(pickSuggestion(['Via 10 Novembre 4, 00100 Roma, Italy'], label('IT', 'Via 4 Novembre 10', '00100')), -1);
  assert.equal(pickSuggestion(['VIA 4 NOVEMBRE 10, 00100 Roma, Italy'], label('IT', 'Via 4 Novembre, 10', '00100')), 0);
  assert.equal(pickSuggestion(['Straße des 135. Juni 17, 10623 Berlin, Germany'], label('DE', 'Straße des 17. Juni 135', '10623')), -1);
  assert.equal(pickSuggestion(['5 RUE ROUX, 75015 PARIS, France'], label('FR', '5 Rue du Dr Roux', '75015')), -1);
  assert.equal(pickSuggestion(['5 RUE JEAN, 75015 PARIS, France'], label('FR', '5 Rue St Jean', '75015')), -1);
  assert.equal(pickSuggestion(['Markt 5, 10115 Berlin, Germany'], label('DE', 'Am Markt 5', '10115')), -1);
  assert.equal(pickSuggestion(['Via Settembre 5, 00100 Roma, Italy'], label('IT', 'Via XX Settembre 5', '00100')), -1);
});

test('only articles may be left out: letters, numerals, word order and other articles tell streets apart', () => {
  const none = (iso, street, pc, sugg) => assert.equal(pickSuggestion([sugg], label(iso, street, pc)), -1, `${street} / ${sugg}`);
  none('ES', 'Calle E 5', '28830', 'Calle D 5, 28830 San Fernando, MADRID, Spain');
  none('ES', 'Calle I 5', '28830', 'Calle L 5, 28830 San Fernando, MADRID, Spain');
  none('ES', 'Calle Mayo 5', '28004', 'Calle Dos de Mayo 5, 28004 Madrid, MADRID, Spain');
  none('ES', 'Calle Jaume I 5', '08002', 'Calle Jaume 5, 08002 Barcelona, BARCELONA, Spain');
  none('FR', '5 Rue des Bois', '75001', '5 RUE DU BOIS, 75001 PARIS, France');
  none('ES', 'Calle del Mar 5', '28004', 'Calle de la Mar 5, 28004 Madrid, MADRID, Spain');
  none('FR', '5 Rue Louis Pierre', '75001', '5 RUE PIERRE LOUIS, 75001 PARIS, France');
  assert.equal(sameAddress('Calle D 5\n28830 San Fernando\nSpain', label('ES', 'Calle E 5', '28830')), false);
  assert.equal(pickSuggestion(['5 RUE PAIX, 75002 PARIS, France'], label('FR', '5 Rue de la Paix', '75002')), 0);
});

test('a postcode is one text in one line; a number in the extra lines is not lost', () => {
  assert.equal(pickSuggestion(['Stephansplatz 3, Stiege 10 10, 1020 Wien, Austria'], label('AT', 'Stephansplatz 3', '1010')), -1);
  assert.equal(pickSuggestion(['Hauptstraße 5, Haus 101 17, 20095 Hamburg, Germany'], label('DE', 'Hauptstraße 5', '10117')), -1);
  assert.equal(sameAddress('Stephansplatz 3\nTop 10\n10 Wien\nAustria', label('AT', 'Stephansplatz 3', '1010')), false);
  assert.equal(pickSuggestion(['Hauptstraße, 10117 Berlin, Germany'], label('DE', 'Hauptstraße', '10117', ['12'])), -1);
});

test('a house number that the street line does not back chooses nothing', () => {
  const both = ['Hauptstraße 12, 10115 Berlin, Germany', 'Hauptstraße 12A, 10115 Berlin, Germany'];
  for (const line of ['Hauptstraße 12-A', 'Hauptstraße 12 - A', 'Hauptstraße 12.A']) assert.equal(pickSuggestion(both, label('DE', line, '10115')), -1, line);
  assert.equal(pickSuggestion(both, label('DE', 'Hauptstraße 12a', '10115')), 1);
  assert.equal(pickSuggestion(['Hauptstrasse 5, 10115 Berlin, Germany'], label('DE', 'Hauptstr.5', '10115')), 0);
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
  assert.deepEqual(tokens('Rue de la Loi 16-B, 13 1'), ['rue', 'de', 'la', 'loi', '16b', '13', '1']);
  assert.equal(Loose('Straße des 17. Juni'), 'strassedes17juni');
  assert.equal(Loose('Saint-Honoré'), 'sainthonore');
});
