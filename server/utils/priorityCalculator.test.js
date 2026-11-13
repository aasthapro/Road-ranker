const test = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const calculatePriorityScore = require('./priorityCalculator');
const { wallClockTimestamp, WEIGHTS, NEUTRAL_LOCATION_SCORE } = require('./priorityCalculator');
const { openReportScoreSql } = require('./recalculateOpenScores');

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

test('published scores for a neutral location', () => {
  freezeAt('2026-06-15T12:00:00.000Z');
  const filedNow = '2026-06-15T12:00:00.000Z';
  const neglected = '2026-05-16T12:00:00.000Z';

  assert.equal(score({ severity: 'High', submission_timestamp: filedNow, confirmation_count: 1 }), 0.438);
  assert.equal(score({ severity: 'Medium', submission_timestamp: filedNow, confirmation_count: 1 }), 0.294);
  assert.equal(score({ severity: 'High', submission_timestamp: filedNow, confirmation_count: 10 }), 0.527);
  assert.equal(score({ severity: 'High', submission_timestamp: filedNow, confirmation_count: 100 }), 0.642);
  assert.equal(score({ severity: 'Medium', submission_timestamp: neglected, confirmation_count: 1 }), 0.574);
  assert.equal(score({ severity: 'High', submission_timestamp: neglected, confirmation_count: 1 }), 0.718);
  assert.equal(score({ severity: 'Low', submission_timestamp: filedNow, confirmation_count: 1 }), 0.15);
});

test('a missing location score uses the neutral value', () => {
  freezeAt('2026-06-15T12:00:00.000Z');
  const filedNow = '2026-06-15T12:00:00.000Z';
  const neutral = score({
    severity: 'High',
    submission_timestamp: filedNow,
    confirmation_count: 1,
    location_score: NEUTRAL_LOCATION_SCORE,
  });

  assert.equal(score({ severity: 'High', submission_timestamp: filedNow, confirmation_count: 1 }), neutral);
  assert.equal(score({
    severity: 'High',
    submission_timestamp: filedNow,
    confirmation_count: 1,
    location_score: null,
  }), neutral);
});

test('a neglected Medium report outranks a new High report at the same location', () => {
  freezeAt('2026-06-15T12:00:00.000Z');
  const neglectedMedium = score({
    severity: 'Medium',
    submission_timestamp: '2026-05-16T12:00:00.000Z',
    confirmation_count: 1,
    location_score: 0.35,
  });
  const newHigh = score({
    severity: 'High',
    submission_timestamp: '2026-06-15T12:00:00.000Z',
    confirmation_count: 1,
    location_score: 0.35,
  });

  assert.equal(neglectedMedium, 0.574);
  assert.equal(newHigh, 0.438);
  assert.ok(neglectedMedium > newHigh);
});

test('location raises a score without replacing severity or age', () => {
  freezeAt('2026-06-15T12:00:00.000Z');
  const filedNow = '2026-06-15T12:00:00.000Z';
  const neglected = '2026-05-16T12:00:00.000Z';

  const residentialHigh = score({
    severity: 'High', submission_timestamp: filedNow, confirmation_count: 1, location_score: 0.2,
  });
  const highwayMedium = score({
    severity: 'Medium', submission_timestamp: filedNow, confirmation_count: 1, location_score: 1,
  });
  const highwayLow = score({
    severity: 'Low', submission_timestamp: filedNow, confirmation_count: 1, location_score: 1,
  });
  const residentialMedium = score({
    severity: 'Medium', submission_timestamp: filedNow, confirmation_count: 1, location_score: 0.2,
  });
  const neglectedResidentialMedium = score({
    severity: 'Medium', submission_timestamp: neglected, confirmation_count: 1, location_score: 0.2,
  });
  const newHighwayHigh = score({
    severity: 'High', submission_timestamp: filedNow, confirmation_count: 1, location_score: 1,
  });

  assert.equal(residentialHigh, 0.42);
  assert.equal(highwayMedium, 0.372);
  assert.equal(highwayLow, 0.228);
  assert.equal(residentialMedium, 0.276);
  assert.equal(neglectedResidentialMedium, 0.556);
  assert.equal(newHighwayHigh, 0.516);
  assert.ok(residentialHigh > highwayMedium);
  assert.ok(residentialMedium > highwayLow);
  assert.ok(neglectedResidentialMedium > newHighwayHigh);
});

test('age is whole days, capped at 30, and never negative', () => {
  freezeAt('2026-06-15T12:00:00.000Z');

  const almostThirty = score({
    severity: 'Medium',
    submission_timestamp: '2026-05-16T13:00:00.000Z',
    confirmation_count: 1,
  });
  const beyondCap = score({
    severity: 'Medium',
    submission_timestamp: '2026-01-01T12:00:00.000Z',
    confirmation_count: 1,
  });
  const future = score({
    severity: 'Medium',
    submission_timestamp: '2026-06-16T12:00:00.000Z',
    confirmation_count: 1,
  });

  assert.equal(almostThirty, 0.565);
  assert.equal(beyondCap, 0.574);
  assert.equal(future, 0.294);
});

test('confirmations cap at 100 and a missing count counts as zero', () => {
  freezeAt('2026-06-15T12:00:00.000Z');
  const filedNow = '2026-06-15T12:00:00.000Z';

  assert.equal(score({ severity: 'High', submission_timestamp: filedNow, confirmation_count: 0 }), 0.402);
  assert.equal(score({ severity: 'High', submission_timestamp: filedNow }), 0.402);
  assert.equal(score({ severity: 'High', submission_timestamp: filedNow, confirmation_count: 100 }), 0.642);
  assert.equal(score({ severity: 'High', submission_timestamp: filedNow, confirmation_count: 500 }), 0.642);
});

test('an unknown severity is scored as Low', () => {
  freezeAt('2026-06-15T12:00:00.000Z');
  const filedNow = '2026-06-15T12:00:00.000Z';

  assert.equal(
    score({ severity: 'Urgent', submission_timestamp: filedNow, confirmation_count: 1 }),
    score({ severity: 'Low', submission_timestamp: filedNow, confirmation_count: 1 })
  );
});

test('the sql score uses the same weights and neutral location', () => {
  assert.match(openReportScoreSql, new RegExp(String(WEIGHTS.severity)));
  assert.match(openReportScoreSql, new RegExp(String(WEIGHTS.age)));
  assert.match(openReportScoreSql, new RegExp(String(WEIGHTS.confirmations)));
  assert.match(openReportScoreSql, new RegExp(String(WEIGHTS.location)));
  assert.match(openReportScoreSql, /COALESCE\(location_score, 0\.35\)/);
  assert.match(openReportScoreSql, /86400\.0/);
  assert.match(openReportScoreSql, /\/ 30\.0/);
  assert.match(openReportScoreSql, /LOG\(101\)/);
});

test('javascript and sql scores match', async (t) => {
  if (!process.env.PGHOST || !process.env.PGUSER || !process.env.PGDATABASE) {
    t.skip('database settings are not loaded');
    return;
  }

  freezeAt('2026-06-15T12:00:00.000Z');
  const pool = new Pool({
    host: process.env.PGHOST,
    port: Number(process.env.PGPORT),
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE,
  });
  const cases = [
    ['High', '2026-06-15T12:00:00.000Z', 1, 0.35],
    ['Medium', '2026-06-15T12:00:00.000Z', 1, 0.35],
    ['Low', '2026-06-15T12:00:00.000Z', 1, 0.2],
    ['High', '2026-06-15T12:00:00.000Z', 1, 1],
    ['High', '2026-06-14T13:00:00.000Z', 1, 0.35],
    ['High', '2026-06-14T12:00:00.000Z', 10, 0.35],
    ['Medium', '2026-05-16T12:00:00.000Z', 1, 0.2],
    ['Medium', '2026-05-16T13:00:00.000Z', 1, 0.35],
    ['Medium', '2026-05-15T12:00:00.000Z', 100, 1],
    ['High', '2026-06-16T12:00:00.000Z', 0, null],
    ['Urgent', '2026-06-15T12:00:00.000Z', 1, 0.35],
  ];

  try {
    for (const [severity, filedIso, confirmationCount, location] of cases) {
      const filedAt = new OriginalDate(filedIso);
      const result = await pool.query(
        `SELECT ${openReportScoreSql} AS score
         FROM (VALUES ($3::text, $4::timestamp, $5::int, $6::double precision))
           AS reports(severity, submission_timestamp, confirmation_count, location_score)`,
        [
          new Date().toISOString(),
          Intl.DateTimeFormat().resolvedOptions().timeZone,
          severity,
          wallClockTimestamp(filedAt),
          confirmationCount,
          location,
        ]
      );
      assert.equal(Number(result.rows[0].score), score({
        severity,
        submission_timestamp: filedAt,
        confirmation_count: confirmationCount,
        location_score: location,
      }));
    }
  } finally {
    await pool.end();
  }
});
