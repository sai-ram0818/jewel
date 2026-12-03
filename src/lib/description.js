'use strict';
/* Description Builder / "Magic Wand" (§8). Pure functions - also used by the
   POST /api/description/build endpoint and by the unit tests. */

const { numberToWords } = require('./numwords');

const DEFAULT_COMMENT =
  'Grading & Identification as mounting permits. Description and Weights purported by the client.';

/* Plural list entries that read as a single item in the sentence. */
const SINGULAR = {
  Attachments: 'Attachment',
  Earrings: 'Earring',
  Bangles: 'Bangle',
};

/* Items that already begin with a count word: the metal goes after the count. */
const COUNT_WORDS = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Half', 'Single', 'Pair'];

class BuildError extends Error {
  constructor(message) { super(message); this.name = 'BuildError'; this.status = 400; }
}

const str = (v) => (v === undefined || v === null ? '' : String(v).trim());

/** "" / null / 0 all mean "skip this part". */
function countOf(v) {
  const s = str(v);
  if (!s) return 0;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

/** "One Pair of Earrings" + "Gold" -> "One Gold Pair of Earrings". */
function phraseItem(item, metal) {
  const words = item.split(/\s+/);
  const first = words[0];
  const m = metal ? `${metal} ` : '';
  if (COUNT_WORDS.includes(first) && words.length > 1) {
    return `${first} ${m}${words.slice(1).join(' ')}`.trim();
  }
  const singular = SINGULAR[item] || item;
  return `One ${m}${singular}`.trim();
}

/** §8.4 - fixed order, skip empty counts, " & " before the last part. */
function stoneList({ coloredCount, gemCount, pcs, stone }) {
  const parts = [];
  if (coloredCount > 0) parts.push(`${numberToWords(coloredCount)}(${coloredCount}) Colored Stones`);
  if (gemCount > 0) parts.push(`${numberToWords(gemCount)}(${gemCount}) Gemstones`);
  if (pcs > 0) parts.push(`${numberToWords(pcs)}(${pcs}) ${stone}`);
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(', ')} & ${parts[parts.length - 1]}`;
}

const isDiamondStone = (stone) => /diamond/i.test(stone);

/**
 * Build the formal description from builder inputs.
 * @returns {{description, shape_cut, total_est_weight, comments, stone_list}}
 */
function buildDescription(input = {}, current = {}) {
  const metal = str(input.metal);
  const item = str(input.item);
  const polish = str(input.polish);
  const weight = str(input.weight_g ?? input.weight);
  const stone = str(input.stone);
  const pcs = countOf(input.pcs);
  const gemCount = countOf(input.gem_count ?? input.gemCount);
  const coloredCount = countOf(input.colored_count ?? input.coloredCount);
  const ctWt = str(input.ct_wt ?? input.carat_weight ?? input.ctWt);

  if (!item) throw new BuildError('Missing Item');
  if (!weight || !(Number(weight) > 0)) throw new BuildError('Missing Weight');
  if (pcs <= 0) throw new BuildError('Missing Pieces');
  if (!stone) throw new BuildError('Missing Stone');

  const head = phraseItem(item, metal);
  const polishClause = polish ? `, ${polish}` : '';
  const list = stoneList({ coloredCount, gemCount, pcs, stone });
  const description = `${head}${polishClause}, weighing in total ${weight} g., containing ${list}.`;

  const currentShape = str(current.shape_cut);
  const shape_cut = currentShape || (isDiamondStone(stone) ? `(${pcs}) Round Brilliant` : currentShape);

  const currentComments = str(current.comments);
  const comments = currentComments || DEFAULT_COMMENT;

  return {
    description,
    shape_cut: shape_cut || '',
    total_est_weight: ctWt || str(current.total_est_weight),
    comments,
    stone_list: list,
  };
}

module.exports = { buildDescription, stoneList, phraseItem, BuildError, DEFAULT_COMMENT, SINGULAR };
