const express = require('express');
const cors = require('cors');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const db = require('./db'); // Connects to your PostgreSQL pool
const authRouter = require('./auth');

// 1. Import your priority calculation module
const calculatePriorityScore = require('./utils/priorityCalculator');

const app = express();
const PORT = process.env.PORT || 5000;
const clientOrigin = process.env.CLIENT_ORIGIN || 'http://localhost:3000';

if (!process.env.SESSION_SECRET) {
  console.error('Missing session setting: SESSION_SECRET.');
  console.error('From the server folder, start the app with: npm start');
  process.exit(1);
}

// Middleware
// The citizen app on localhost:3000 may send the login cookie. Other sites may not.
app.use(cors({
  origin: clientOrigin,
  credentials: true,
}));
app.use(express.json());
app.use(session({
  store: new PgSession({
    pool: db,
    tableName: 'session',
    createTableIfMissing: true,
  }),
  name: 'roadranker.sid',
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: false,
    maxAge: 7 * 24 * 60 * 60 * 1000,
  },
}));
app.use('/api/auth', authRouter);

// --- GET endpoint to fetch all reports sorted by Priority Score ---
app.get("/api/reports", async (req, res) => {
  try {
    // Sort highest priority scores first
    const allReports = await db.query("SELECT * FROM reports ORDER BY priority_score DESC");
    res.json(allReports.rows);
  } catch (err) {
    console.error(err.message);
    res.status(500).send("Server Error");
  }
});

// Straight-line distance between two map points, in metres.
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

function isSameOpenProblem(report, fields) {
  if (!report || report.status === 'Resolved') {
    return false;
  }
  if (report.category !== fields.category || report.severity !== fields.severity) {
    return false;
  }
  const ageMs = Date.now() - new Date(report.submission_timestamp).getTime();
  if (ageMs > 24 * 60 * 60 * 1000) {
    return false;
  }
  const distance = distanceMetres(
    Number(fields.lat), Number(fields.long), Number(report.lat), Number(report.long)
  );
  return distance <= allowedRadiusMetres(fields.device_accuracy, report.device_accuracy);
}

async function findCandidateReports(fields) {
  const result = await db.query(
    `SELECT id, category, severity, description, status, lat, long, device_accuracy,
            submission_timestamp, confirmation_count
     FROM reports
     WHERE category = $1
       AND severity = $2
       AND status IS DISTINCT FROM 'Resolved'
       AND submission_timestamp > NOW() - INTERVAL '24 hours'`,
    [fields.category, fields.severity]
  );

  return result.rows
    .map((report) => ({
      id: report.id,
      category: report.category,
      severity: report.severity,
      description: report.description,
      submission_timestamp: report.submission_timestamp,
      confirmation_count: report.confirmation_count,
      distance_metres: Math.round(distanceMetres(
        Number(fields.lat), Number(fields.long), Number(report.lat), Number(report.long)
      )),
      matches: isSameOpenProblem(report, fields),
    }))
    .filter((report) => report.matches)
    .sort((a, b) => a.distance_metres - b.distance_metres)
    .map(({ matches, ...candidate }) => candidate);
}

// Saves a new report and counts the logged-in citizen as its first confirmation.
async function createCitizenReport(client, fields) {
  const initialPriorityScore = calculatePriorityScore({
    severity: fields.severity,
    created_at: new Date(),
    confirmation_count: 1
  });
  const inserted = await client.query(
    `INSERT INTO reports (
      category, severity, description, lat, long, device_lat, device_long,
      device_accuracy, priority_score, user_id
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
    [
      fields.category, fields.severity, fields.description, fields.lat, fields.long,
      fields.device_lat, fields.device_long, fields.device_accuracy,
      initialPriorityScore, fields.userId
    ]
  );
  await client.query(
    `INSERT INTO report_confirmations (report_id, user_id) VALUES ($1, $2)`,
    [inserted.rows[0].id, fields.userId]
  );
  return inserted.rows[0];
}

async function confirmCitizenReport(client, fields, userId, reportId) {
  const locked = await client.query(
    "SELECT * FROM reports WHERE id = $1 FOR UPDATE",
    [reportId]
  );
  const matched = locked.rows[0];
  if (!isSameOpenProblem(matched, fields)) {
    const error = new Error("That report is no longer a match for this submission.");
    error.status = 400;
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
    return {
      message: "You already confirmed this nearby report.",
      report: matched,
      isDuplicate: true,
      alreadyConfirmed: true
    };
  }

  const currentConfirmations = Number(matched.confirmation_count) + 1;
  const updatedScore = calculatePriorityScore({
    severity: matched.severity,
    created_at: matched.submission_timestamp,
    confirmation_count: currentConfirmations
  });
  const updatedReport = await client.query(
    `UPDATE reports
     SET confirmation_count = $1, priority_score = $2
     WHERE id = $3
     RETURNING *`,
    [currentConfirmations, updatedScore, matched.id]
  );
  console.log(`Nearby report ${matched.id} confirmed by user ${userId}. Priority score updated.`);
  return {
    message: "Report confirmed successfully!",
    report: updatedReport.rows[0],
    isDuplicate: true,
    alreadyConfirmed: false
  };
}

async function withReportTransaction(work) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// --- POST endpoint to submit or confirm a report with smart deduplication & priority scoring ---
app.post("/api/reports", async (req, res) => {
  if (!req.session.userId) {
    return res.status(401).json({ error: "You are not logged in." });
  }

  const { category, severity, description, lat, long, device_lat, device_long, device_accuracy, decision, report_id } = req.body;
  const userId = req.session.userId;
  const fields = { category, severity, description, lat, long, device_lat, device_long, device_accuracy };

  try {
    if (decision === "same") {
      const result = await withReportTransaction((client) => confirmCitizenReport(client, fields, userId, report_id));
      return res.json(result);
    }

    if (decision === "new") {
      const newReport = await withReportTransaction((client) => createCitizenReport(client, { ...fields, userId }));
      console.log("New unique report created with priority score:", newReport.priority_score);
      return res.json({
        message: "New report submitted successfully!",
        report: newReport,
        isDuplicate: false,
        alreadyConfirmed: false
      });
    }

    if (decision !== undefined) {
      return res.status(400).json({ error: "Choose whether this is the same problem or a different one." });
    }

    const candidates = await findCandidateReports(fields);
    if (candidates.length > 0) {
      return res.json({ needsDecision: true, candidates });
    }

    const newReport = await withReportTransaction((client) => createCitizenReport(client, { ...fields, userId }));
    console.log("New unique report created with priority score:", newReport.priority_score);
    return res.json({
      message: "New report submitted successfully!",
      report: newReport,
      isDuplicate: false,
      alreadyConfirmed: false
    });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error(err.message);
    res.status(500).send("Server Error");
  }
});

// --- PUT endpoint to update a report's status ---
app.put("/api/reports/:id/status", async (req, res) => {
  const { id } = req.params;
  const { status } = req.body; // e.g., 'Pending', 'In Progress', 'Resolved'

  try {
    const updatedReport = await db.query(
      `UPDATE reports SET status = $1 WHERE id = $2 RETURNING *`,
      [status, id]
    );

    if (updatedReport.rows.length === 0) {
      return res.status(404).json({ error: "Report not found" });
    }

    res.json({
      message: "Status updated successfully!",
      report: updatedReport.rows[0]
    });
  } catch (err) {
    console.error(err.message);
    res.status(500).send("Server Error");
  }
});

const cron = require('node-cron');

// Schedule a background task to run every night at midnight (00:00)
cron.schedule('0 0 * * *', async () => {
  console.log('Running nightly priority score recalculation for pending reports...');
  try {
    // 1. Fetch all pending or active reports
    const result = await db.query("SELECT * FROM reports WHERE status != 'Resolved'");
    const reports = result.rows;

    // 2. Recalculate priority score for each report based on its original creation date
    for (const report of reports) {
      const updatedScore = calculatePriorityScore({
        severity: report.severity,
        created_at: report.submission_timestamp,
        confirmation_count: report.confirmation_count
      });

      // 3. Bulk update the database with the refreshed score
      await db.query(
        "UPDATE reports SET priority_score = $1 WHERE id = $2",
        [updatedScore, report.id]
      );
    }

    console.log(`Successfully updated priority scores for ${reports.length} reports.`);
  } catch (err) {
    console.error('Error during nightly cron job score update:', err.message);
  }
});

// Start server
app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});