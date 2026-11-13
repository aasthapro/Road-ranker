const test = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const {
  citizenHistorySql,
  adminHistorySql,
  ensureStatusHistory,
  recordInitialStatus,
  writeStatusChange,
  updateReportStatus,
  citizenHistory,
  readStatusHistory,
} = require('./statusHistory');

test('citizen history keeps only the timeline fields', () => {
  const rows = citizenHistory([{
    old_status: 'Pending',
    new_status: 'In Progress',
    changed_at: '2026-11-14T00:00:00.000Z',
    changed_by: 4,
    changed_by_name: 'Admin',
  }]);

  assert.deepEqual(Object.keys(rows[0]).sort(), ['changed_at', 'new_status', 'old_status']);
  assert.equal(JSON.stringify(rows).includes('Admin'), false);
  assert.equal(JSON.stringify(rows).includes('changed_by'), false);
  assert.doesNotMatch(citizenHistorySql, /changed_by/);
  assert.match(adminHistorySql, /changed_by_name/);
  assert.doesNotMatch(adminHistorySql, /changed_by[^_]/);
});

test('status history follows the report transaction rules', async (t) => {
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
    await ensureStatusHistory(pool);
    const before = await client.query(`
      SELECT
        (SELECT count(*)::int FROM users) AS users,
        (SELECT count(*)::int FROM session) AS session,
        (SELECT count(*)::int FROM reports) AS reports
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
      `INSERT INTO reports (category, severity, description, lat, long, user_id, priority_score)
       VALUES ('Pothole', 'Medium', '', 12.9, 77.6, $1, 0)
       RETURNING id, status`,
      [ownerId]
    );
    const reportId = inserted.rows[0].id;
    assert.equal(inserted.rows[0].status, 'Pending');
    await recordInitialStatus(client, {
      reportId,
      userId: ownerId,
      changedAt: '2026-11-14 00:00:00',
    });

    const toProgress = await updateReportStatus(client, {
      reportId,
      nextStatus: 'In Progress',
      actorId: otherId,
    });
    const toResolved = await updateReportStatus(client, {
      reportId,
      nextStatus: 'Resolved',
      actorId: otherId,
    });
    const reopened = await updateReportStatus(client, {
      reportId,
      nextStatus: 'In Progress',
      actorId: otherId,
    });
    const duplicate = await updateReportStatus(client, {
      reportId,
      nextStatus: 'In Progress',
      actorId: otherId,
    });
    assert.equal(toProgress.changed, true);
    assert.equal(toResolved.changed, true);
    assert.equal(reopened.changed, true);
    assert.equal(reopened.previousStatus, 'Resolved');
    assert.equal(duplicate.changed, false);

    const citizenView = await readStatusHistory(client, {
      reportId,
      viewerUserId: ownerId,
      isAdmin: false,
    });
    assert.deepEqual(
      citizenView.history.map((entry) => entry.new_status),
      ['Pending', 'In Progress', 'Resolved', 'In Progress']
    );
    assert.equal(citizenView.history[0].old_status, null);
    assert.equal(citizenView.history[1].old_status, 'Pending');
    assert.equal(citizenView.history[2].old_status, 'In Progress');
    assert.equal(citizenView.history[3].old_status, 'Resolved');
    for (const entry of citizenView.history) {
      assert.deepEqual(Object.keys(entry).sort(), ['changed_at', 'new_status', 'old_status']);
    }
    assert.equal(JSON.stringify(citizenView).includes('changed_by'), false);

    const denied = await readStatusHistory(client, {
      reportId,
      viewerUserId: otherId,
      isAdmin: false,
    });
    assert.equal(denied.error.status, 404);

    const adminView = await readStatusHistory(client, {
      reportId,
      viewerUserId: otherId,
      isAdmin: true,
    });
    assert.equal(adminView.history.length, 4);
    assert.equal(typeof adminView.history[1].changed_by_name, 'string');
    assert.equal(Object.hasOwn(adminView.history[1], 'changed_by'), false);

    const second = await client.query(
      `INSERT INTO reports (category, severity, description, lat, long, user_id, priority_score)
       VALUES ('Pothole', 'Low', '', 12.91, 77.61, $1, 0)
       RETURNING id`,
      [ownerId]
    );
    const secondId = second.rows[0].id;
    await recordInitialStatus(client, {
      reportId: secondId,
      userId: ownerId,
      changedAt: '2026-11-14 00:05:00',
    });
    await client.query('SAVEPOINT failed_change');
    await assert.rejects(
      () => writeStatusChange(client, {
        reportId: secondId,
        previousStatus: 'Pending',
        nextStatus: 'In Progress',
        actorId: 0,
        name: 'Missing account',
      })
    );
    await client.query('ROLLBACK TO SAVEPOINT failed_change');
    const restored = await client.query(
      'SELECT status FROM reports WHERE id = $1',
      [secondId]
    );
    const failedHistory = await client.query(
      `SELECT count(*)::int AS entries
       FROM report_status_history
       WHERE report_id = $1 AND old_status IS NOT NULL`,
      [secondId]
    );
    assert.equal(restored.rows[0].status, 'Pending');
    assert.equal(failedHistory.rows[0].entries, 0);

    await client.query('ROLLBACK');
    const after = await client.query(`
      SELECT
        (SELECT count(*)::int FROM users) AS users,
        (SELECT count(*)::int FROM session) AS session,
        (SELECT count(*)::int FROM reports) AS reports
    `);
    assert.deepEqual(after.rows[0], before.rows[0]);
  } finally {
    try {
      await client.query('ROLLBACK');
    } catch (error) {
      // The transaction was already closed.
    }
    client.release();
    await pool.end();
  }
});
