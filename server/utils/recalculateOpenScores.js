// Same weights and rounding as calculatePriorityScore.
// "now" and the Node time zone are passed in so the day count matches that function.
const openReportScoreSql = `
  ROUND((
    0.4 * CASE severity WHEN 'High' THEN 1.0 WHEN 'Medium' THEN 0.6 ELSE 0.2 END
    + 0.3 * LEAST(
        1.0,
        GREATEST(
          0,
          FLOOR(EXTRACT(EPOCH FROM ($1::timestamptz - (submission_timestamp AT TIME ZONE $2))) / 86400.0)
        ) / 30.0
      )
    + 0.3 * LEAST(1.0, LOG(1 + COALESCE(confirmation_count, 0)) / LOG(101))
  )::numeric, 3)
`;

function scoreClock() {
  return [new Date().toISOString(), Intl.DateTimeFormat().resolvedOptions().timeZone];
}

async function recalculateOpenReportScores(db) {
  const result = await db.query(
    `UPDATE reports
     SET priority_score = ${openReportScoreSql}
     WHERE status != 'Resolved'`,
    scoreClock()
  );
  return result.rowCount;
}

// Refreshes one open report. The caller must already have moved it out of Resolved.
async function recalculateReportScore(db, reportId) {
  const result = await db.query(
    `UPDATE reports
     SET priority_score = ${openReportScoreSql}
     WHERE id = $3
       AND status != 'Resolved'`,
    [...scoreClock(), reportId]
  );
  return result.rowCount;
}

module.exports = recalculateOpenReportScores;
module.exports.recalculateReportScore = recalculateReportScore;
