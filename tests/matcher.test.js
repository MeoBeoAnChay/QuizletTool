const test = require('node:test');
const assert = require('node:assert/strict');
const matcher = require('../src/utils/matcher.js');

const SAMPLE_CARDS = [
  { term: 'Photosynthesis', definition: 'Process by which green plants convert sunlight into chemical energy' },
  { term: 'Mitochondria', definition: 'Powerhouse of the cell that generates ATP' },
  { term: 'Quang hợp', definition: 'Quá trình thực vật chuyển đổi ánh sáng mặt trời thành năng lượng' },
  { term: 'TCP', definition: 'Transmission Control Protocol' },
  { term: 'UDP', definition: 'User Datagram Protocol' }
];

test('normalizeText handles whitespace, casing, and non-breaking spaces', () => {
  assert.equal(matcher.normalizeText('  Hello\u00a0\n  World!  '), 'hello world!');
});

test('findCandidates searches both term->definition and definition->term', () => {
  const fromTerm = matcher.findCandidates('Photosynthesis', SAMPLE_CARDS);
  assert.equal(fromTerm[0].answer, SAMPLE_CARDS[0].definition);
  assert.equal(fromTerm[0].score, 1.0);

  const fromDef = matcher.findCandidates('User Datagram Protocol', SAMPLE_CARDS);
  assert.equal(fromDef[0].answer, 'UDP');
  assert.equal(fromDef[0].score, 1.0);
});

test('pickBestOption selects the right multiple-choice option including Vietnamese text', () => {
  const options = [
    'Quá trình phân giải protein',
    'Quá trình thực vật chuyển đổi ánh sáng mặt trời thành năng lượng',
    'Quá trình hô hấp tế bào'
  ];
  const picked = matcher.pickBestOption('Quang hợp', options, SAMPLE_CARDS);
  assert.ok(picked);
  assert.equal(picked.index, 1);
});

test('checkTrueFalsePair distinguishes matching and non-matching pairs', () => {
  const valid = matcher.checkTrueFalsePair('TCP', 'Transmission Control Protocol', SAMPLE_CARDS);
  assert.equal(valid.matched, true);
  assert.equal(valid.confident, true);

  const invalid = matcher.checkTrueFalsePair('TCP', 'User Datagram Protocol', SAMPLE_CARDS);
  assert.equal(invalid.matched, false);
  assert.equal(invalid.confident, true);
});

test('findMatchPairs pairs tiles greedily without reusing tiles', () => {
  const tiles = [
    { id: 't1', text: 'TCP' },
    { id: 't2', text: 'User Datagram Protocol' },
    { id: 't3', text: 'Transmission Control Protocol' },
    { id: 't4', text: 'UDP' }
  ];
  const pairs = matcher.findMatchPairs(tiles, SAMPLE_CARDS);
  assert.equal(pairs.length, 2);

  const pairSets = pairs.map((p) => [p.tileA.id, p.tileB.id].sort().join('-')).sort();
  assert.deepEqual(pairSets, ['t1-t3', 't2-t4']);
});

test('parseImportedText parses tab-separated Quizlet exports and deduplicates', () => {
  const raw = 'Apple\tQuả táo\nBanana\tQuả chuối\nApple\tQuả táo\nInvalidLine\n';
  const parsed = matcher.parseImportedText(raw);
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], { term: 'Apple', definition: 'Quả táo' });
});

test('extractSetIdFromUrl extracts ID from standard and localized Quizlet URLs', () => {
  assert.equal(matcher.extractSetIdFromUrl('https://quizlet.com/849201923/biology-ch1-flash-cards/'), '849201923');
  assert.equal(matcher.extractSetIdFromUrl('https://quizlet.com/vn/12345678/test'), '12345678');
  assert.equal(matcher.extractSetIdFromUrl('https://quizlet.com/latest'), null);
  assert.equal(matcher.extractSetIdFromUrl('https://quizlet.live/123456'), null);
  assert.equal(matcher.extractSetIdFromUrl('https://quizlet.com/live/123456'), null);
});

test('pickBestOption matches Japanese multi-line definition with short kanji/kana', () => {
  const jpCards = [
    {
      term: 'はつでんする',
      definition: '発電する ---------------- PHÁT ĐIỆN ⇒ Phát điện'
    },
    {
      term: 'ていでんする',
      definition: '停電する ---------------- ĐÌNH ĐIỆN ⇒ Mất điện'
    }
  ];
  const prompt = '発電する\n----------------\nPHÁT ĐIỆN\n⇒ Phát điện';
  const options = ['ようすい', 'もちだす', 'ていでんする', 'はつでんする'];
  const picked = matcher.pickBestOption(prompt, options, jpCards);
  assert.ok(picked);
  assert.equal(picked.index, 3);
});
