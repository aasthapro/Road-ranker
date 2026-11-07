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

// Browser ids are UUIDs saved by the citizen page. A comma-separated list of
// them is stored on the report so the same browser cannot confirm twice.
function isBrowserId(value) {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function listBrowserIds(value) {
  if (!value) {
    return [];
  }
  return String(value).split(',').filter(Boolean);
}

// --- POST endpoint to submit or confirm a report with smart deduplication & priority scoring ---
app.post("/api/reports", async (req, res) => {
  const { category, severity, description, lat, long, device_lat, device_long, device_accuracy, browser_id } = req.body;

  if (!isBrowserId(browser_id)) {
    return res.status(400).json({ error: "A browser id is required." });
  }

  try {
    // Same category, same severity, still open, nearby (~15 meters), within 24 hours.
    const proximityThreshold = 0.00015;

    const existingReport = await db.query(
      `SELECT * FROM reports
       WHERE category = $1
       AND severity = $2
       AND status IS DISTINCT FROM 'Resolved'
       AND ABS(lat - $3) < ${proximityThreshold}
       AND ABS(long - $4) < ${proximityThreshold}
       AND submission_timestamp > NOW() - INTERVAL '24 hours'
       ORDER BY submission_timestamp DESC
       LIMIT 1`,
      [category, severity, lat, long]
    );

    if (existingReport.rows.length > 0) {
      const matched = existingReport.rows[0];
      const confirmedBy = listBrowserIds(matched.confirmed_by);

      if (confirmedBy.includes(browser_id)) {
        return res.json({
          message: "You already confirmed this nearby report.",
          report: matched,
          isDuplicate: true,
          alreadyConfirmed: true
        });
      }

      const currentConfirmations = matched.confirmation_count + 1;
      const updatedScore = calculatePriorityScore({
        severity: matched.severity,
        created_at: matched.submission_timestamp,
        confirmation_count: currentConfirmations
      });
      const updatedConfirmedBy = confirmedBy.concat(browser_id).join(',');

      const updatedReport = await db.query(
        `UPDATE reports
         SET confirmation_count = $1, priority_score = $2, confirmed_by = $3
         WHERE id = $4
         RETURNING *`,
        [currentConfirmations, updatedScore, updatedConfirmedBy, matched.id]
      );

      console.log(`Nearby report ${matched.id} confirmed by a new browser. Priority score updated.`);
      return res.json({
        message: "Report confirmed successfully!",
        report: updatedReport.rows[0],
        isDuplicate: true,
        alreadyConfirmed: false
      });
    }

    const initialPriorityScore = calculatePriorityScore({
      severity: severity,
      created_at: new Date(),
      confirmation_count: 1
    });

    const newReport = await db.query(
      `INSERT INTO reports (category, severity, description, lat, long, device_lat, device_long, device_accuracy, priority_score, confirmed_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
      [category, severity, description, lat, long, device_lat, device_long, device_accuracy, initialPriorityScore, browser_id]
    );

    console.log("New unique report created with priority score:", initialPriorityScore);
    return res.json({
      message: "New report submitted successfully!",
      report: newReport.rows[0],
      isDuplicate: false,
      alreadyConfirmed: false
    });
  } catch (err) {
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