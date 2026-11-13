const test = require('node:test');
const assert = require('node:assert/strict');
const {
  RETRY_BATCH_LIMIT,
  RETRY_GAP_MS,
  lookupEligibleCondition,
  isLookupEligible,
  ownsClaim,
  retryHours,
  overpassQuery,
  parseOverpassElements,
  fetchClassification,
  lookupReport,
  retryDueLocationLookups,
} = require('./locationLookup');

const now = new Date('2026-06-15T12:00:00.000Z');
const past = new Date('2026-06-15T11:00:00.000Z');
const future = new Date('2026-06-15T18:00:00.000Z');

function row(overrides) {
  return {
    status: 'Pending',
    location_status: 'pending',
    location_attempt_count: 0,
    location_next_retry_at: null,
    location_claim_id: null,
    ...overrides,
  };
}

test('retry eligibility follows the five location statuses', () => {
  assert.equal(isLookupEligible(row({ location_status: 'pending' }), now), true);
  assert.equal(isLookupEligible(row({
    location_status: 'pending',
    location_next_retry_at: future,
  }), now), false);
  assert.equal(isLookupEligible(row({
    location_status: 'unavailable',
    location_attempt_count: 1,
    location_next_retry_at: past,
  }), now), true);
  assert.equal(isLookupEligible(row({
    location_status: 'unavailable',
    location_attempt_count: 1,
    location_next_retry_at: future,
  }), now), false);
  assert.equal(isLookupEligible(row({
    location_status: 'unavailable',
    location_attempt_count: 3,
    location_next_retry_at: null,
  }), now), false);
  assert.equal(isLookupEligible(row({
    location_status: 'in_progress',
    location_attempt_count: 1,
    location_next_retry_at: past,
  }), now), true);
  assert.equal(isLookupEligible(row({
    location_status: 'in_progress',
    location_attempt_count: 2,
    location_next_retry_at: future,
  }), now), false);
  assert.equal(isLookupEligible(row({
    location_status: 'in_progress',
    location_attempt_count: 1,
    location_next_retry_at: null,
  }), now), false);
  assert.equal(isLookupEligible(row({ location_status: 'resolved' }), now), false);
  assert.equal(isLookupEligible(row({ location_status: 'not_requested' }), now), false);
  assert.equal(isLookupEligible(row({ status: 'Resolved', location_status: 'pending' }), now), false);

  assert.match(lookupEligibleCondition, /'pending'/);
  assert.match(lookupEligibleCondition, /'unavailable'/);
  assert.match(lookupEligibleCondition, /'in_progress'/);
  assert.match(lookupEligibleCondition, /'not_requested'/);
  assert.match(lookupEligibleCondition, /'resolved'/);
  assert.match(lookupEligibleCondition, /location_attempt_count < 3/);
  assert.match(lookupEligibleCondition, /status IS DISTINCT FROM 'Resolved'/);
});

test('a failed attempt waits 6 hours, then 24 hours, then stops', () => {
  assert.equal(retryHours(1), 6);
  assert.equal(retryHours(2), 24);
  assert.equal(retryHours(3), null);
});

test('a result applies only to the claim that requested it', () => {
  assert.equal(ownsClaim({
    location_status: 'in_progress',
    location_claim_id: 'claim-a',
  }, 'claim-a'), true);
  assert.equal(ownsClaim({
    location_status: 'in_progress',
    location_claim_id: 'claim-b',
  }, 'claim-a'), false);
  assert.equal(ownsClaim({
    location_status: 'unavailable',
    location_claim_id: 'claim-a',
  }, 'claim-a'), false);
});

test('the Overpass query uses the map pin', () => {
  const query = overpassQuery(12.91, 77.51);

  assert.match(query, /around:40,12\.91,77\.51/);
  assert.match(query, /around:300,12\.91,77\.51/);
  assert.doesNotMatch(query, /device/);
});

test('Overpass ways and amenities are parsed from geometry', () => {
  const parsed = parseOverpassElements([
    {
      type: 'way',
      id: 11,
      tags: { highway: 'residential' },
      geometry: [{ lat: 1, lon: 2 }, { lat: 1, lon: 3 }],
    },
    {
      type: 'node',
      id: 12,
      lat: 1.1,
      lon: 2.1,
      tags: { amenity: 'hospital' },
    },
    {
      type: 'way',
      id: 13,
      tags: { amenity: 'school' },
      geometry: [{ lat: 1.2, lon: 2.2 }, { lat: 1.3, lon: 2.3 }],
    },
  ]);

  assert.equal(parsed.ways.length, 1);
  assert.equal(parsed.ways[0].highway, 'residential');
  assert.equal(parsed.facilities.length, 2);
  assert.equal(parsed.facilities[0].amenity, 'hospital');
  assert.equal(parsed.facilities[1].points.length, 2);
});

test('a timeout, an HTTP error, and invalid JSON do not invent a classification', async () => {
  const timeout = await fetchClassification(12.9, 77.5, (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => {
      const error = new Error('aborted');
      error.name = 'AbortError';
      reject(error);
    });
  }), 20);
  const httpError = await fetchClassification(12.9, 77.5, async () => ({
    ok: false,
    status: 504,
    json: async () => ({}),
  }));
  const invalid = await fetchClassification(12.9, 77.5, async () => ({
    ok: true,
    json: async () => {
      throw new SyntaxError('bad');
    },
  }));
  const missingElements = await fetchClassification(12.9, 77.5, async () => ({
    ok: true,
    json: async () => ({ remark: 'runtime error' }),
  }));

  assert.equal(timeout.ok, false);
  assert.equal(timeout.reason, 'timeout');
  assert.equal(httpError.reason, 'http');
  assert.equal(invalid.reason, 'invalid');
  assert.equal(missingElements.reason, 'invalid');
});

test('lookup posts the saved pin and drops a result whose claim was replaced', async () => {
  const bodies = [];
  let claimId = null;
  const db = {
    async query(sql, params) {
      if (sql.includes("location_status = 'in_progress'")) {
        claimId = params[1];
        return {
          rows: [{
            id: 7,
            lat: '12.91000000',
            long: '77.51000000',
            location_claim_id: claimId,
            location_attempt_count: 1,
            status: 'Pending',
          }],
        };
      }
      return { rows: [], rowCount: 0 };
    },
    async connect() {
      return {
        async query(sql) {
          if (sql.includes('FOR UPDATE')) {
            return {
              rows: [{
                status: 'Pending',
                location_status: 'in_progress',
                location_claim_id: 'newer-claim',
                severity: 'High',
                submission_timestamp: new Date(),
                confirmation_count: 1,
              }],
            };
          }
          if (sql.startsWith('ROLLBACK') || sql.startsWith('BEGIN')) {
            return { rows: [] };
          }
          return { rowCount: 0, rows: [] };
        },
        release() {},
      };
    },
  };

  const result = await lookupReport(db, 7, {
    fetchImpl: async (_url, options) => {
      bodies.push(decodeURIComponent(options.body));
      return { ok: true, json: async () => ({ elements: [] }) };
    },
  });

  assert.equal(result.status, 'stale');
  assert.match(bodies[0], /12\.91/);
  assert.match(bodies[0], /77\.51/);
  assert.equal(ownsClaim({ location_status: 'in_progress', location_claim_id: claimId }, 'newer-claim'), false);
});

test('a failed lookup records unavailable only for the current claim', async () => {
  let claimId = null;
  let failureClaimId = null;
  let failureHours = null;
  const db = {
    async query(sql, params) {
      if (sql.includes("SET location_status = 'in_progress'")) {
        claimId = params[1];
        return {
          rows: [{
            id: 4,
            lat: 12.9,
            long: 77.6,
            location_claim_id: claimId,
            location_attempt_count: 1,
            status: 'Pending',
          }],
        };
      }
      return { rows: [], rowCount: 0 };
    },
    async connect() {
      return {
        async query(sql, params) {
          if (sql.includes('FOR UPDATE')) {
            return {
              rows: [{
                location_status: 'in_progress',
                location_claim_id: claimId,
                location_attempt_count: 1,
              }],
            };
          }
          if (sql.includes('UPDATE reports')) {
            failureHours = params[1];
            failureClaimId = params[2];
            return { rowCount: 1 };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };

  const result = await lookupReport(db, 4, {
    fetchImpl: async () => ({ ok: false, status: 504, json: async () => ({}) }),
  });

  assert.equal(result.status, 'unavailable');
  assert.equal(result.reason, 'http');
  assert.equal(failureHours, 6);
  assert.equal(failureClaimId, claimId);
});

test('an unclaimed report does not call Overpass', async () => {
  let called = false;
  const result = await lookupReport({
    async query() {
      return { rows: [] };
    },
  }, 9, {
    fetchImpl: async () => {
      called = true;
      return { ok: true, json: async () => ({ elements: [] }) };
    },
  });

  assert.equal(result.status, 'not_claimed');
  assert.equal(called, false);
});

test('the nightly retry expires a third attempt and spaces the remaining requests', async () => {
  const queries = [];
  const waits = [];
  const db = {
    async query(sql) {
      queries.push(sql);
      if (sql.includes('SELECT id')) {
        return { rows: [{ id: 1 }, { id: 2 }] };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  const checked = await retryDueLocationLookups(db, {
    wait: async (ms) => {
      waits.push(ms);
    },
    fetchImpl: async () => {
      throw new Error('claim should fail before fetch');
    },
  });

  assert.equal(checked, 2);
  assert.match(queries[0], /location_attempt_count >= 3/);
  assert.doesNotMatch(queries[0], /priority_score/);
  assert.match(queries[1], new RegExp('LIMIT ' + RETRY_BATCH_LIMIT));
  assert.match(queries[1], /not_requested/);
  assert.deepEqual(waits, [RETRY_GAP_MS]);
});
