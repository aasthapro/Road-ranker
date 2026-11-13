// Append-only report status history.
// Citizens receive old_status, new_status, and changed_at.
// Administrators also receive the name stored at the time of the event.

const citizenHistorySql = `
  SELECT old_status, new_status, changed_at
  FROM report_status_history
  WHERE report_id = $1
  ORDER BY changed_at ASC, id ASC
`;

const adminHistorySql = `
  SELECT old_status, new_status, changed_by_name, changed_at
  FROM report_status_history
  WHERE report_id = $1
  ORDER BY changed_at ASC, id ASC
`;

async function ensureStatusHistory(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS report_status_history (
      id SERIAL PRIMARY KEY,
      report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE RESTRICT,
      old_status VARCHAR(20),
      new_status VARCHAR(20) NOT NULL,
      changed_by INTEGER REFERENCES users(id) ON DELETE RESTRICT,
      changed_by_name VARCHAR(100),
      changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT report_status_history_old_status_check
        CHECK (old_status IS NULL OR old_status IN ('Pending', 'In Progress', 'Resolved')),
      CONSTRAINT report_status_history_new_status_check
        CHECK (new_status IN ('Pending', 'In Progress', 'Resolved'))
    )
  `);
  await db.query(`
    CREATE INDEX IF NOT EXISTS report_status_history_report_id_idx
      ON report_status_history (report_id, changed_at, id)
  `);
  await db.query(`
    INSERT INTO report_status_history (
      report_id, old_status, new_status, changed_by, changed_by_name, changed_at
    )
    SELECT r.id, NULL, 'Pending', r.user_id, u.full_name,
           COALESCE(r.submission_timestamp, CURRENT_TIMESTAMP)
    FROM reports r
    LEFT JOIN users u ON u.id = r.user_id
    WHERE NOT EXISTS (
      SELECT 1 FROM report_status_history h WHERE h.report_id = r.id
    )
  `);
  await db.query(`
    INSERT INTO report_status_history (
      report_id, old_status, new_status, changed_by, changed_by_name, changed_at
    )
    SELECT r.id, 'Pending', r.status, NULL, NULL,
           COALESCE(r.submission_timestamp, CURRENT_TIMESTAMP)
    FROM reports r
    WHERE r.status <> 'Pending'
      AND NOT EXISTS (
        SELECT 1
        FROM report_status_history h
        WHERE h.report_id = r.id
          AND h.old_status IS NOT NULL
      )
  `);
}

async function actorName(client, userId) {
  const result = await client.query(
    'SELECT full_name FROM users WHERE id = $1',
    [userId]
  );
  if (result.rows.length === 0) {
    const error = new Error('The account for this status change was not found.');
    error.status = 401;
    throw error;
  }
  return result.rows[0].full_name;
}

async function recordInitialStatus(client, { reportId, userId, changedAt }) {
  const name = await actorName(client, userId);
  await client.query(
    `INSERT INTO report_status_history (
       report_id, old_status, new_status, changed_by, changed_by_name, changed_at
     ) VALUES ($1, NULL, 'Pending', $2, $3, $4)`,
    [reportId, userId, name, changedAt]
  );
}

async function writeStatusChange(client, { reportId, previousStatus, nextStatus, actorId, name }) {
  await client.query(
    'UPDATE reports SET status = $1 WHERE id = $2',
    [nextStatus, reportId]
  );
  await client.query(
    `INSERT INTO report_status_history (
       report_id, old_status, new_status, changed_by, changed_by_name, changed_at
     ) VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP)`,
    [reportId, previousStatus, nextStatus, actorId, name]
  );
}

// Updates the live status and appends one history row.
// The caller owns the transaction. An unchanged status writes nothing.
async function updateReportStatus(client, { reportId, nextStatus, actorId }) {
  const current = await client.query(
    'SELECT status FROM reports WHERE id = $1 FOR UPDATE',
    [reportId]
  );
  if (current.rows.length === 0) {
    const error = new Error('Report not found');
    error.status = 404;
    throw error;
  }
  const previousStatus = current.rows[0].status;
  if (previousStatus === nextStatus) {
    return { changed: false, previousStatus };
  }
  const name = await actorName(client, actorId);
  await writeStatusChange(client, {
    reportId,
    previousStatus,
    nextStatus,
    actorId,
    name,
  });
  return { changed: true, previousStatus };
}

function citizenHistory(rows) {
  return rows.map((row) => ({
    old_status: row.old_status,
    new_status: row.new_status,
    changed_at: row.changed_at,
  }));
}

function adminHistory(rows) {
  return rows.map((row) => ({
    old_status: row.old_status,
    new_status: row.new_status,
    changed_by_name: row.changed_by_name,
    changed_at: row.changed_at,
  }));
}

async function readStatusHistory(client, { reportId, viewerUserId, isAdmin }) {
  const report = await client.query(
    'SELECT id, user_id FROM reports WHERE id = $1',
    [reportId]
  );
  if (report.rows.length === 0) {
    return { error: { status: 404, message: 'Report not found' } };
  }
  const ownerId = report.rows[0].user_id === null ? null : Number(report.rows[0].user_id);
  if (!isAdmin && ownerId !== Number(viewerUserId)) {
    return { error: { status: 404, message: 'Report not found' } };
  }
  const history = await client.query(isAdmin ? adminHistorySql : citizenHistorySql, [reportId]);
  return {
    history: isAdmin ? adminHistory(history.rows) : citizenHistory(history.rows),
  };
}

module.exports = {
  citizenHistorySql,
  adminHistorySql,
  ensureStatusHistory,
  recordInitialStatus,
  writeStatusChange,
  updateReportStatus,
  citizenHistory,
  adminHistory,
  readStatusHistory,
};
