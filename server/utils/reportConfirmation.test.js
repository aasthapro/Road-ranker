const test = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const calculatePriorityScore = require('./priorityCalculator');
const {
  deviceCanConfirm,
  confirmReportAtPhone,
  publicReport,
} = require('./reportConfirmation');

const pin = { lat: 12.9716, long: 77.5946 };

function reportAt(status, extra = {}) {
  return {
    id: 1,
    status,
    lat: pin.lat,
    long: pin.long,
    device_accuracy: 10,
    category: 'Pothole',
    severity: 'High',
    ...extra,
  };
}

test('phone confirmation uses the phone reading and the stored pin', () => {
  const nearby = deviceCanConfirm(reportAt('Pending'), { ...pin, accuracy: 12 });
  assert.equal(nearby.error, undefined);
  assert.ok(nearby.distance < 1);

  const far = deviceCanConfirm(reportAt('Pending'), {
    lat: 12.99,
    long: 77.5946,
    accuracy: 12,
  });
  assert.equal(far.status, 400);
  assert.match(far.error, /near this problem/);

  const copiedPinIsNotADevice = deviceCanConfirm(reportAt('Pending'), {
    accuracy: null,
  });
  assert.equal(copiedPinIsNotADevice.status, 400);
  assert.match(copiedPinIsNotADevice.error, /Phone location is required/);

  assert.equal(deviceCanConfirm(reportAt('Resolved'), { ...pin, accuracy: 12 }).status, 400);
  assert.equal(deviceCanConfirm(null, { ...pin, accuracy: 12 }).status, 404);

  const wideAccuracy = deviceCanConfirm(reportAt('In Progress'), {
    lat: 12.9727,
    long: 77.5946,
    accuracy: 5000,
  });
  assert.equal(wideAccuracy.error, undefined);
  assert.ok(wideAccuracy.distance < 150);

  const beyondCap = deviceCanConfirm(reportAt('In Progress'), {
    lat: 12.9732,
    long: 77.5946,
    accuracy: 5000,
  });
  assert.equal(beyondCap.status, 400);
});

test('a map confirmation follows the existing confirmation rules', async (t) => {
  if (!process.env.PGHOST || !process.env.PGUSER || !process.env.PGDATABASE) {
    t.skip('database settings are not loaded');
    return;
  }

  const pool = new Pool({
    host: process.env.PGHOST,
    port: Number(process.env.PGPORT),
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE,
  });
  const client = await pool.connect();
  try {
    const before = await client.query(`
      SELECT
        (SELECT count(*)::int FROM users) AS users,
        (SELECT count(*)::int FROM session) AS session,
        (SELECT count(*)::int FROM reports) AS reports,
        (SELECT count(*)::int FROM report_confirmations) AS confirmations,
        (SELECT count(*)::int FROM report_status_history) AS history
    `);
    const accounts = await client.query('SELECT id FROM users ORDER BY id');
    if (accounts.rows.length < 2) {
      t.skip('two accounts are required');
      return;
    }
    const ownerId = accounts.rows[0].id;
    const otherId = accounts.rows[1].id;

    await client.query('BEGIN');
    const inserted = await client.query(
      `INSERT INTO reports (
         category, severity, description, lat, long, device_accuracy,
         user_id, confirmation_count, priority_score, location_score, status
       ) VALUES (
         'Pothole', 'Medium', 'keep me', $1, $2, 20,
         $3, 1, 0.100, 0.35, 'Pending'
       ) RETURNING id`,
      [pin.lat, pin.long, ownerId]
    );
    const reportId = inserted.rows[0].id;
    await client.query(
      'INSERT INTO report_confirmations (report_id, user_id) VALUES ($1, $2)',
      [reportId, ownerId]
    );
    await client.query(
      `INSERT INTO report_status_history (report_id, old_status, new_status, changed_by)
       VALUES ($1, NULL, 'Pending', $2)`,
      [reportId, ownerId]
    );

    const ownerAgain = await confirmReportAtPhone(client, {
      reportId,
      userId: ownerId,
      device: { ...pin, accuracy: 15 },
    });
    assert.equal(ownerAgain.alreadyConfirmed, true);
    assert.equal(ownerAgain.ownReport, true);
    assert.equal(ownerAgain.report.confirmation_count, 1);
    assert.equal(Object.hasOwn(ownerAgain.report, 'user_id'), false);
    assert.equal(Object.hasOwn(ownerAgain.report, 'device_lat'), false);

    const confirmed = await confirmReportAtPhone(client, {
      reportId,
      userId: otherId,
      device: { ...pin, accuracy: 15 },
    });
    const stored = await client.query(
      `SELECT category, severity, status, confirmation_count, priority_score, location_score
       FROM reports WHERE id = $1`,
      [reportId]
    );
    const expectedScore = calculatePriorityScore({
      severity: 'Medium',
      submission_timestamp: (await client.query(
        'SELECT submission_timestamp FROM reports WHERE id = $1',
        [reportId]
      )).rows[0].submission_timestamp,
      confirmation_count: 2,
      location_score: 0.35,
    });
    assert.equal(confirmed.alreadyConfirmed, false);
    assert.equal(confirmed.report.confirmation_count, 2);
    assert.equal(Number(stored.rows[0].confirmation_count), 2);
    assert.equal(Number(stored.rows[0].priority_score), expectedScore);
    assert.equal(stored.rows[0].category, 'Pothole');
    assert.equal(stored.rows[0].severity, 'Medium');
    assert.equal(stored.rows[0].status, 'Pending');
    assert.equal(Number(stored.rows[0].location_score), 0.35);
    assert.equal(publicReport(confirmed.report).user_id, undefined);

    const repeated = await confirmReportAtPhone(client, {
      reportId,
      userId: otherId,
      device: { ...pin, accuracy: 15 },
    });
    const afterRepeat = await client.query(
      'SELECT confirmation_count FROM reports WHERE id = $1',
      [reportId]
    );
    assert.equal(repeated.alreadyConfirmed, true);
    assert.equal(repeated.ownReport, false);
    assert.equal(Number(afterRepeat.rows[0].confirmation_count), 2);

    await assert.rejects(
      () => confirmReportAtPhone(client, {
        reportId,
        userId: otherId,
        device: { lat: 13.05, long: 77.5946, accuracy: 10 },
      }),
      (error) => error.status === 400
    );
    const afterFar = await client.query(
      'SELECT confirmation_count, status FROM reports WHERE id = $1',
      [reportId]
    );
    assert.equal(Number(afterFar.rows[0].confirmation_count), 2);

    await client.query(
      `UPDATE reports SET status = 'Resolved' WHERE id = $1`,
      [reportId]
    );
    await assert.rejects(
      () => confirmReportAtPhone(client, {
        reportId,
        userId: otherId,
        device: { ...pin, accuracy: 10 },
      }),
      (error) => error.status === 400 && /Resolved/.test(error.message)
    );

    const history = await client.query(
      'SELECT count(*)::int AS entries FROM report_status_history WHERE report_id = $1',
      [reportId]
    );
    assert.equal(history.rows[0].entries, 1);

    await assert.rejects(
      () => confirmReportAtPhone(client, {
        reportId: 0,
        userId: otherId,
        device: { ...pin, accuracy: 10 },
      }),
      (error) => error.status === 404
    );

    await client.query('ROLLBACK');
    const after = await client.query(`
      SELECT
        (SELECT count(*)::int FROM users) AS users,
        (SELECT count(*)::int FROM session) AS session,
        (SELECT count(*)::int FROM reports) AS reports,
        (SELECT count(*)::int FROM report_confirmations) AS confirmations,
        (SELECT count(*)::int FROM report_status_history) AS history
    `);
    assert.deepEqual(after.rows[0], before.rows[0]);
  } finally {
    client.release();
    await pool.end();
  }
});
