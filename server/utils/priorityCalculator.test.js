const test = require('node:test');
const assert = require('node:assert/strict');
const calculatePriorityScore = require('./priorityCalculator');

const OriginalDate = Date;

function freezeAt(iso) {
  const fixed = new OriginalDate(iso).getTime();
  function FrozenDate(...args) {
    if (args.length === 0) {
      return new OriginalDate(fixed);
    }
    return new OriginalDate(...args);
  }
  FrozenDate.now = () => fixed;
  FrozenDate.parse = OriginalDate.parse;
  FrozenDate.UTC = OriginalDate.UTC;
  FrozenDate.prototype = OriginalDate.prototype;
  global.Date = FrozenDate;
}

test.afterEach(() => {
  global.Date = OriginalDate;
});

function score(report) {
  return calculatePriorityScore(report);
}

test('published scores for the viva examples', () => {
  freezeAt('2026-06-15T12:00:00.000Z');
  const filedNow = '2026-06-15T12:00:00.000Z';
  const neglected = '2026-05-16T12:00:00.000Z';

  assert.equal(score({ severity: 'High', created_at: filedNow, confirmation_count: 1 }), 0.445);
  assert.equal(score({ severity: 'High', created_at: filedNow, confirmation_count: 10 }), 0.556);
  assert.equal(score({ severity: 'High', created_at: filedNow, confirmation_count: 100 }), 0.7);
  assert.equal(score({ severity: 'Medium', created_at: neglected, confirmation_count: 1 }), 0.585);
  assert.equal(score({ severity: 'High', created_at: neglected, confirmation_count: 1 }), 0.745);
  assert.equal(score({ severity: 'Low', created_at: filedNow, confirmation_count: 1 }), 0.125);
});

test('a neglected Medium report outranks a new High report', () => {
  freezeAt('2026-06-15T12:00:00.000Z');
  const neglectedMedium = score({
    severity: 'Medium',
    created_at: '2026-05-16T12:00:00.000Z',
    confirmation_count: 1,
  });
  const newHigh = score({
    severity: 'High',
    created_at: '2026-06-15T12:00:00.000Z',
    confirmation_count: 1,
  });

  assert.equal(neglectedMedium, 0.585);
  assert.equal(newHigh, 0.445);
  assert.ok(neglectedMedium > newHigh);
});

test('age is whole days, capped at 30, and never negative', () => {
  freezeAt('2026-06-15T12:00:00.000Z');

  const almostThirty = score({
    severity: 'Medium',
    created_at: '2026-05-16T13:00:00.000Z',
    confirmation_count: 1,
  });
  const beyondCap = score({
    severity: 'Medium',
    created_at: '2026-01-01T12:00:00.000Z',
    confirmation_count: 1,
  });
  const future = score({
    severity: 'Medium',
    created_at: '2026-06-16T12:00:00.000Z',
    confirmation_count: 1,
  });

  assert.equal(almostThirty, 0.575);
  assert.equal(beyondCap, 0.585);
  assert.equal(future, 0.285);
});

test('confirmations cap at 100 and a missing count counts as zero', () => {
  freezeAt('2026-06-15T12:00:00.000Z');
  const filedNow = '2026-06-15T12:00:00.000Z';

  assert.equal(score({ severity: 'High', created_at: filedNow, confirmation_count: 0 }), 0.4);
  assert.equal(score({ severity: 'High', created_at: filedNow }), 0.4);
  assert.equal(score({ severity: 'High', created_at: filedNow, confirmation_count: 100 }), 0.7);
  assert.equal(score({ severity: 'High', created_at: filedNow, confirmation_count: 500 }), 0.7);
});

test('an unknown severity is scored as Low', () => {
  freezeAt('2026-06-15T12:00:00.000Z');
  const filedNow = '2026-06-15T12:00:00.000Z';

  assert.equal(
    score({ severity: 'Urgent', created_at: filedNow, confirmation_count: 1 }),
    score({ severity: 'Low', created_at: filedNow, confirmation_count: 1 })
  );
});
