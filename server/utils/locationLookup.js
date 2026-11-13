// Claims one location lookup, calls Overpass, and applies the result only
// when this attempt still owns the row. The map pin is reports.lat / reports.long.

const crypto = require('crypto');
const classifyLocation = require('./locationClassifier');
const calculatePriorityScore = require('./priorityCalculator');

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const LOOKUP_TIMEOUT_MS = 4000;
const RETRY_BATCH_LIMIT = 20;
const RETRY_GAP_MS = 1000;
const LEASE_MINUTES = 30;

const lookupEligibleCondition = `
  status IS DISTINCT FROM 'Resolved'
  AND location_attempt_count < 3
  AND location_status IS DISTINCT FROM 'not_requested'
  AND location_status IS DISTINCT FROM 'resolved'
  AND (
    (
      location_status IN ('pending', 'unavailable')
      AND (location_next_retry_at IS NULL OR location_next_retry_at <= NOW())
    )
    OR (
      location_status = 'in_progress'
      AND location_next_retry_at IS NOT NULL
      AND location_next_retry_at <= NOW()
    )
  )
`;

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isLookupEligible(row, now) {
  const moment = now instanceof Date ? now : new Date(now);
  if (!row || row.status === 'Resolved') {
    return false;
  }
  if (row.location_status === 'not_requested' || row.location_status === 'resolved') {
    return false;
  }
  if (Number(row.location_attempt_count) >= 3) {
    return false;
  }
  const next = row.location_next_retry_at ? new Date(row.location_next_retry_at) : null;
  const due = next === null || next <= moment;
  if (row.location_status === 'pending' || row.location_status === 'unavailable') {
    return due;
  }
  if (row.location_status === 'in_progress') {
    return next !== null && next <= moment;
  }
  return false;
}

function ownsClaim(row, claimId) {
  return Boolean(
    row
    && row.location_status === 'in_progress'
    && claimId
    && row.location_claim_id === claimId
  );
}

function retryHours(attemptCount) {
  if (attemptCount <= 1) return 6;
  if (attemptCount === 2) return 24;
  return null;
}

function overpassQuery(lat, lon) {
  return `[out:json][timeout:4];
(
  way(around:40,${lat},${lon})["highway"];
  node(around:300,${lat},${lon})["amenity"~"^(hospital|school|college|university|kindergarten)$"];
  way(around:300,${lat},${lon})["amenity"~"^(hospital|school|college|university|kindergarten)$"];
);
out geom;`;
}

function pointsFromElement(element) {
  if (Array.isArray(element.geometry) && element.geometry.length > 0) {
    return element.geometry.map((point) => ({ lat: point.lat, lon: point.lon }));
  }
  if (Number.isFinite(element.lat) && Number.isFinite(element.lon)) {
    return [{ lat: element.lat, lon: element.lon }];
  }
  return [];
}

function parseOverpassElements(elements) {
  const ways = [];
  const facilities = [];
  for (const element of elements || []) {
    const points = pointsFromElement(element);
    if (points.length === 0) {
      continue;
    }
    const tags = element.tags || {};
    if (element.type === 'way' && tags.highway) {
      ways.push({ id: element.id, highway: tags.highway, points });
    }
    if (tags.amenity) {
      facilities.push({ amenity: tags.amenity, points });
    }
  }
  return { ways, facilities };
}

async function fetchClassification(lat, lon, fetchImpl = global.fetch, timeoutMs = LOOKUP_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(OVERPASS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'User-Agent': 'RoadRanker/1.0 (student road report location lookup)',
      },
      body: 'data=' + encodeURIComponent(overpassQuery(lat, lon)),
      signal: controller.signal,
    });
    if (!response.ok) {
      return { ok: false, reason: 'http' };
    }
    let body;
    try {
      body = await response.json();
    } catch (err) {
      return { ok: false, reason: 'invalid' };
    }
    if (!body || !Array.isArray(body.elements)) {
      return { ok: false, reason: 'invalid' };
    }
    return {
      ok: true,
      classification: classifyLocation(lat, lon, parseOverpassElements(body.elements)),
    };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return { ok: false, reason: 'timeout' };
    }
    return { ok: false, reason: 'network' };
  } finally {
    clearTimeout(timer);
  }
}

async function claimLocationLookup(db, reportId) {
  const claimId = crypto.randomUUID();
  const result = await db.query(
    `UPDATE reports
     SET location_status = 'in_progress',
         location_attempt_count = location_attempt_count + 1,
         location_claim_id = $2,
         location_next_retry_at = NOW() + INTERVAL '${LEASE_MINUTES} minutes'
     WHERE id = $1
       AND ${lookupEligibleCondition}
     RETURNING id, lat, long, location_claim_id, location_attempt_count, status`,
    [reportId, claimId]
  );
  return result.rows[0] || null;
}

async function recordLookupFailure(db, reportId, claimId) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query(
      `SELECT location_claim_id, location_status, location_attempt_count
       FROM reports
       WHERE id = $1
       FOR UPDATE`,
      [reportId]
    );
    const row = locked.rows[0];
    if (!ownsClaim(row, claimId)) {
      await client.query('ROLLBACK');
      return false;
    }
    const hours = retryHours(Number(row.location_attempt_count));
    const updated = await client.query(
      `UPDATE reports
       SET location_status = 'unavailable',
           location_next_retry_at = CASE
             WHEN $2::int IS NULL THEN NULL
             ELSE NOW() + ($2::int * INTERVAL '1 hour')
           END
       WHERE id = $1
         AND location_claim_id = $3
         AND location_status = 'in_progress'`,
      [reportId, hours, claimId]
    );
    if (updated.rowCount !== 1) {
      await client.query('ROLLBACK');
      return false;
    }
    await client.query('COMMIT');
    return true;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function applyLookupSuccess(db, reportId, claimId, classification) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query(
      `SELECT status, location_claim_id, location_status, severity,
              submission_timestamp, confirmation_count
       FROM reports
       WHERE id = $1
       FOR UPDATE`,
      [reportId]
    );
    const row = locked.rows[0];
    if (!ownsClaim(row, claimId)) {
      await client.query('ROLLBACK');
      return { applied: false, reason: 'stale' };
    }

    const values = [
      classification.locationScore,
      classification.roadClass,
      classification.roadOsmId,
      classification.roadDistanceM,
      classification.roadMatch,
      classification.hospitalDistanceM,
      classification.schoolDistanceM,
      reportId,
      claimId,
    ];
    let prioritySql = '';
    if (row.status !== 'Resolved') {
      const priorityScore = calculatePriorityScore({
        severity: row.severity,
        submission_timestamp: row.submission_timestamp,
        confirmation_count: row.confirmation_count,
        location_score: classification.locationScore,
      });
      values.push(priorityScore);
      prioritySql = `, priority_score = $${values.length}`;
    }

    const updated = await client.query(
      `UPDATE reports
       SET location_score = $1,
           road_class = $2,
           road_osm_id = $3,
           road_distance_m = $4,
           road_match = $5,
           hospital_distance_m = $6,
           school_distance_m = $7,
           location_status = 'resolved',
           location_resolved_at = NOW(),
           location_next_retry_at = NULL
           ${prioritySql}
       WHERE id = $8
         AND location_claim_id = $9
         AND location_status = 'in_progress'`,
      values
    );
    if (updated.rowCount !== 1) {
      await client.query('ROLLBACK');
      return { applied: false, reason: 'stale' };
    }
    await client.query('COMMIT');
    return { applied: true };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function lookupReport(db, reportId, options = {}) {
  const claimed = await claimLocationLookup(db, reportId);
  if (!claimed) {
    return { status: 'not_claimed' };
  }
  const lat = Number(claimed.lat);
  const lon = Number(claimed.long);
  const result = await fetchClassification(lat, lon, options.fetchImpl || global.fetch, options.timeoutMs);
  if (!result.ok) {
    const recorded = await recordLookupFailure(db, reportId, claimed.location_claim_id);
    return { status: recorded ? 'unavailable' : 'stale', reason: result.reason };
  }
  const applied = await applyLookupSuccess(db, reportId, claimed.location_claim_id, result.classification);
  return { status: applied.applied ? 'resolved' : 'stale', classification: result.classification };
}

async function expireFinalAttempts(db) {
  const result = await db.query(
    `UPDATE reports
     SET location_status = 'unavailable',
         location_next_retry_at = NULL
     WHERE status IS DISTINCT FROM 'Resolved'
       AND location_status = 'in_progress'
       AND location_attempt_count >= 3
       AND location_next_retry_at IS NOT NULL
       AND location_next_retry_at <= NOW()`
  );
  return result.rowCount;
}

async function retryDueLocationLookups(db, options = {}) {
  const pause = options.wait || wait;
  await expireFinalAttempts(db);
  const due = await db.query(
    `SELECT id
     FROM reports
     WHERE ${lookupEligibleCondition}
     ORDER BY id
     LIMIT ${RETRY_BATCH_LIMIT}`
  );
  for (let index = 0; index < due.rows.length; index += 1) {
    await lookupReport(db, due.rows[index].id, options);
    if (index < due.rows.length - 1) {
      await pause(RETRY_GAP_MS);
    }
  }
  return due.rows.length;
}

module.exports = {
  OVERPASS_URL,
  LOOKUP_TIMEOUT_MS,
  RETRY_BATCH_LIMIT,
  RETRY_GAP_MS,
  lookupEligibleCondition,
  isLookupEligible,
  ownsClaim,
  retryHours,
  overpassQuery,
  parseOverpassElements,
  fetchClassification,
  claimLocationLookup,
  recordLookupFailure,
  applyLookupSuccess,
  lookupReport,
  expireFinalAttempts,
  retryDueLocationLookups,
};
