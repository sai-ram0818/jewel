'use strict';
/* Golden examples from §8.6 of flow.md - real outputs from the recordings. */

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildDescription, BuildError, DEFAULT_COMMENT } = require('../src/lib/description');
const { numberToWords } = require('../src/lib/numwords');

test('number to words, Indian English', () => {
  assert.equal(numberToWords(1), 'One');
  assert.equal(numberToWords(2), 'Two');
  assert.equal(numberToWords(14), 'Fourteen');
  assert.equal(numberToWords(500), 'Five Hundred');
  assert.equal(numberToWords(562), 'Five Hundred and Sixty-Two');
  assert.equal(numberToWords(21), 'Twenty-One');
  assert.equal(numberToWords(100), 'One Hundred');
  assert.equal(numberToWords(120000), 'One Lakh Twenty Thousand');
  assert.equal(numberToWords(9999999), 'Ninety-Nine Lakh Ninety-Nine Thousand Nine Hundred and Ninety-Nine');
});

test('golden 1 - ring, colored stone', () => {
  const out = buildDescription({
    metal: 'Yellow Gold', item: 'Ring', polish: 'Partly Rhodium Plated',
    weight_g: '5.25', pcs: 2, stone: 'Natural Diamonds', colored_count: 1,
  });
  assert.equal(out.description,
    'One Yellow Gold Ring, Partly Rhodium Plated, weighing in total 5.25 g., '
    + 'containing One(1) Colored Stones & Two(2) Natural Diamonds.');
  assert.equal(out.shape_cut, '(2) Round Brilliant');
});

test('golden 2 - necklace, colored + gemstone + 500 diamonds, trailing zero kept', () => {
  const out = buildDescription({
    metal: 'Yellow Gold', item: 'Necklace', polish: 'Partly Rhodium Plated',
    weight_g: '40.50', pcs: 500, stone: 'Natural Diamonds', colored_count: 1, gem_count: 1,
  });
  assert.equal(out.description,
    'One Yellow Gold Necklace, Partly Rhodium Plated, weighing in total 40.50 g., '
    + 'containing One(1) Colored Stones, One(1) Gemstones & Five Hundred(500) Natural Diamonds.');
});

test('golden 3 - plural list item becomes singular in the sentence', () => {
  const out = buildDescription({
    metal: 'Yellow Gold', item: 'Attachments', polish: 'Partly Rhodium Plated',
    weight_g: '11.45', pcs: 562, stone: 'Natural Diamonds', colored_count: 1,
  });
  assert.equal(out.description,
    'One Yellow Gold Attachment, Partly Rhodium Plated, weighing in total 11.45 g., '
    + 'containing One(1) Colored Stones & Five Hundred and Sixty-Two(562) Natural Diamonds.');
});

test('golden 4 - item that starts with a count word takes the metal after it', () => {
  const out = buildDescription({
    metal: 'Gold', item: 'One Pair of Earrings', weight_g: '5.64', pcs: 14, stone: 'Natural Diamonds',
  });
  assert.equal(out.description,
    'One Gold Pair of Earrings, weighing in total 5.64 g., containing Fourteen(14) Natural Diamonds.');
});

test('golden 5 - the acceptance scenario from §12.8', () => {
  const out = buildDescription({
    metal: 'Yellow Gold', item: 'Necklace', polish: 'Partly Rhodium Plated',
    weight_g: '50.42', pcs: 1, stone: 'Natural Diamonds', ct_wt: '5.7',
  });
  assert.equal(out.description,
    'One Yellow Gold Necklace, Partly Rhodium Plated, weighing in total 50.42 g., '
    + 'containing One(1) Natural Diamonds.');
  assert.equal(out.shape_cut, '(1) Round Brilliant');
  assert.equal(out.total_est_weight, '5.7');
  assert.equal(out.comments, DEFAULT_COMMENT);
});

test('golden 6 - missing stone', () => {
  assert.throws(
    () => buildDescription({ metal: 'Yellow Gold', item: 'Ring', weight_g: '5.25', pcs: 2 }),
    (err) => err instanceof BuildError && err.message === 'Missing Stone',
  );
});

test('other validation messages', () => {
  assert.throws(() => buildDescription({ metal: 'Gold', weight_g: '1', pcs: 1, stone: 'X' }),
    /Missing Item/);
  assert.throws(() => buildDescription({ item: 'Ring', weight_g: '0', pcs: 1, stone: 'X' }),
    /Missing Weight/);
  assert.throws(() => buildDescription({ item: 'Ring', weight_g: '1', pcs: 0, stone: 'X' }),
    /Missing Pieces/);
});

test('existing comments and shape are not overwritten', () => {
  const out = buildDescription(
    { metal: 'Gold', item: 'Ring', weight_g: '3', pcs: 1, stone: 'Natural Diamonds' },
    { comments: 'Client supplied.', shape_cut: 'Oval' },
  );
  assert.equal(out.comments, 'Client supplied.');
  assert.equal(out.shape_cut, 'Oval');
});
