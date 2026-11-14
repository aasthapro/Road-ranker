// Confirming an open report from the map.
// The phone reading in the request is compared with the stored problem pin.
// A copied problem pin is not accepted as proof that the citizen is nearby.

const calculatePriorityScore = require('./priorityCalculator');

function distanceMetres(lat1, lon1, lat2, lon2) {
  const earthRadius = 6371000;
  const toRadians = (degrees) => degrees * Math.PI / 180;
  const latitudeChange = toRadians(lat2 - lat1);
  const longitudeChange = toRadians(lon2 - lon1);
  const haversine = Math.sin(latitudeChange / 2) ** 2
    + Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(longitudeChange / 2) ** 2;
  return 2 * earthRadius * Math.asin(Math.sqrt(haversine));
}

// The poorer GPS reading, never below 50 metres and never above 150 metres.
function allowedRadiusMetres(firstAccuracy, secondAccuracy) {
  const readings = [Number(firstAccuracy), Number(secondAccuracy)]
    .filter((value) => Number.isFinite(value) && value > 0);
  const poorerReading = readings.length > 0 ? Math.max(...readings) : 50;
  return Math.min(150, Math.max(50, poorerReading));
}

function publicReport(report) {
  if (!report) {
    return report;
  }
  const {
    user_id,
    confirmed_by,
    device_lat,
    device_long,
    device_accuracy,
    ...rest
  } = report;
  return rest;
}

function deviceCanConfirm(report, device) {
  if (!report) {
    return { error: 'Report not found', status: 404 };
  }
  if (report.status === 'Resolved') {
    return { error: 'Resolved reports cannot be confirmed.', status: 400 };
  }
  if (!device || device.lat === null || device.lat === undefined
    || device.long === null || device.long === undefined
    || device.accuracy === null || device.accuracy === undefined) {
    return { error: 'Phone location is required to confirm a report.', status: 400 };
  }
  const radius = allowedRadiusMetres(device.accuracy, report.device_accuracy);
  const distance = distanceMetres(
    Number(device.lat), Number(device.long),
    Number(report.lat), Number(report.long)
  );
  if (!Number.isFinite(distance) || distance > radius) {
    return { error: 'You need to be near this problem to confirm it.', status: 400 };
  }
  return { distance };
}

// Locks the report, records one confirmation, and recalculates priority.
// A second confirmation by the same citizen leaves the count unchanged.
async function confirmReportAtPhone(client, { reportId, userId, device }) {
  const locked = await client.query(
    'SELECT * FROM reports WHERE id = $1 FOR UPDATE',
    [reportId]
  );
  const matched = locked.rows[0];
  const check = deviceCanConfirm(matched, device);
  if (check.error) {
    const error = new Error(check.error);
    error.status = check.status;
    throw error;
  }

  const inserted = await client.query(
    `INSERT INTO report_confirmations (report_id, user_id)
     VALUES ($1, $2)
     ON CONFLICT (report_id, user_id) DO NOTHING
     RETURNING report_id`,
    [matched.id, userId]
  );

  if (inserted.rows.length === 0) {
    const ownReport = Number(matched.user_id) === Number(userId);
    return {
      message: ownReport
        ? 'You submitted this report, so you are already counted.'
        : 'You already confirmed this report.',
      report: publicReport(matched),
      alreadyConfirmed: true,
      ownReport,
    };
  }

  const currentConfirmations = Number(matched.confirmation_count) + 1;
  const updatedScore = calculatePriorityScore({
    severity: matched.severity,
    submission_timestamp: matched.submission_timestamp,
    confirmation_count: currentConfirmations,
    location_score: matched.location_score,
  });
  const updatedReport = await client.query(
    `UPDATE reports
     SET confirmation_count = $1, priority_score = $2
     WHERE id = $3
     RETURNING *`,
    [currentConfirmations, updatedScore, matched.id]
  );
  return {
    message: 'Report confirmed successfully!',
    report: publicReport(updatedReport.rows[0]),
    alreadyConfirmed: false,
    ownReport: false,
  };
}

module.exports = {
  distanceMetres,
  allowedRadiusMetres,
  deviceCanConfirm,
  confirmReportAtPhone,
  publicReport,
};
