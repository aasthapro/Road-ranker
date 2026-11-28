const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const db = require('./db'); // Connects to your PostgreSQL pool
const authRouter = require('./auth');
const requireAdmin = authRouter.requireAdmin;
const { requireAllowedOrigin } = require('./originCheck');

// 1. Import your priority calculation module
const calculatePriorityScore = require('./utils/priorityCalculator');
const wallClockTimestamp = calculatePriorityScore.wallClockTimestamp;
const recalculateOpenReportScores = require('./utils/recalculateOpenScores');
const recalculateReportScore = recalculateOpenReportScores.recalculateReportScore;
const { lookupReport, retryDueLocationLookups } = require('./utils/locationLookup');
const {
  ensureStatusHistory,
  recordInitialStatus,
  updateReportStatus,
  readStatusHistory,
} = require('./utils/statusHistory');
const {
  distanceMetres,
  allowedRadiusMetres,
  confirmReportAtPhone,
} = require('./utils/reportConfirmation');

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
app.use(requireAllowedOrigin(clientOrigin));
app.use(express.json());
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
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

// Columns a citizen or the admin queue may see.
// user_id and the phone GPS reading stay in the database for matching.
const publicReportColumns = `
  id, category, severity, description, photo_url, lat, long,
  submission_timestamp, status, confirmation_count, priority_score
`;

function reportForClient(report) {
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

// --- GET endpoint to fetch all reports sorted by Priority Score ---
app.get("/api/reports", async (req, res) => {
  try {
    // Sort highest priority scores first
    const allReports = await db.query(
      `SELECT ${publicReportColumns} FROM reports ORDER BY priority_score DESC`
    );
    res.json(allReports.rows);
  } catch (err) {
    console.error(err.message);
    res.status(500).send("Server Error");
  }
});

// The admin queue includes the filer's name. The email stays out of this response.
// Reports saved before accounts existed have no name.
app.get('/api/reports/queue', requireAdmin, async (req, res) => {
  try {
    const queue = await db.query(
      `SELECT r.id, r.category, r.severity, r.description, r.photo_url, r.lat, r.long,
              r.submission_timestamp, r.status, r.confirmation_count, r.priority_score,
              u.full_name AS filed_by
       FROM reports r
       LEFT JOIN users u ON u.id = r.user_id
       ORDER BY r.priority_score DESC`
    );
    res.json(queue.rows);
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: 'Server Error' });
  }
});

// Reports filed by the logged-in citizen, newest first.
app.get("/api/reports/mine", async (req, res) => {
  if (!req.session.userId) {
    return res.status(401).json({ error: "You are not logged in." });
  }

  try {
    const mine = await db.query(
      `SELECT id, category, severity, description, lat, long, submission_timestamp,
              status, confirmation_count, priority_score, photo_url
       FROM reports
       WHERE user_id = $1
       ORDER BY submission_timestamp DESC, id DESC`,
      [req.session.userId]
    );
    res.json(mine.rows);
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: "Server Error" });
  }
});

function problemPinDistance(report, fields) {
  return distanceMetres(
    Number(fields.lat), Number(fields.long), Number(report.lat), Number(report.long)
  );
}

// Phone GPS against the existing problem pin. Missing GPS means this check does not apply.
function phoneToProblemDistance(report, fields) {
  if (fields.device_lat === null || fields.device_lat === undefined
    || fields.device_long === null || fields.device_long === undefined) {
    return null;
  }
  return distanceMetres(
    Number(fields.device_lat), Number(fields.device_long),
    Number(report.lat), Number(report.long)
  );
}

// Pin-to-pin match first. If the pin is outside the radius, the phone reading can still match.
// Both checks use the poorer accuracy, clamped to 50–150 metres, so the new phone's accuracy counts.
// The returned distance is from the check that matched. Null means neither check matched.
function matchingDistanceMetres(report, fields) {
  if (!report || report.status === 'Resolved') {
    return null;
  }
  if (report.category !== fields.category || report.severity !== fields.severity) {
    return null;
  }
  const radius = allowedRadiusMetres(fields.device_accuracy, report.device_accuracy);
  const pinDistance = problemPinDistance(report, fields);
  if (pinDistance <= radius) {
    return pinDistance;
  }
  const phoneDistance = phoneToProblemDistance(report, fields);
  if (phoneDistance !== null && phoneDistance <= radius) {
    return phoneDistance;
  }
  return null;
}

function isSameOpenProblem(report, fields) {
  return matchingDistanceMetres(report, fields) !== null;
}

async function findCandidateReports(fields) {
  const result = await db.query(
    `SELECT id, category, severity, description, status, lat, long, device_accuracy,
            submission_timestamp, confirmation_count
     FROM reports
     WHERE category = $1
       AND severity = $2
       AND status IS DISTINCT FROM 'Resolved'`,
    [fields.category, fields.severity]
  );

  return result.rows
    .map((report) => {
      const matchedDistance = matchingDistanceMetres(report, fields);
      return {
        id: report.id,
        category: report.category,
        severity: report.severity,
        description: report.description,
        submission_timestamp: report.submission_timestamp,
        confirmation_count: report.confirmation_count,
        distance_metres: matchedDistance === null ? null : Math.round(matchedDistance),
        matches: matchedDistance !== null,
      };
    })
    .filter((report) => report.matches)
    .sort((a, b) => a.distance_metres - b.distance_metres)
    .slice(0, 5)
    .map(({ matches, ...candidate }) => candidate);
}

// Saves a new report and counts the logged-in citizen as its first confirmation.
function photoExtension(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return '.jpg';
  }
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return '.png';
  }
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return '.webp';
  }
  return null;
}

function writeReportPhoto(file) {
  const extension = photoExtension(file.buffer);
  if (!extension) {
    const error = new Error('Use a JPEG, PNG, or WebP photo.');
    error.status = 400;
    throw error;
  }
  const directory = path.join(__dirname, 'uploads');
  fs.mkdirSync(directory, { recursive: true });
  const filename = crypto.randomBytes(16).toString('hex') + extension;
  fs.writeFileSync(path.join(directory, filename), file.buffer);
  return { photoUrl: '/uploads/' + filename, filename };
}

function removeReportPhoto(filename) {
  if (!filename) {
    return;
  }
  fs.rmSync(path.join(__dirname, 'uploads', filename), { force: true });
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
});

function uploadReportPhoto(req, res, next) {
  upload.single('photo')(req, res, (err) => {
    if (!err) {
      return next();
    }
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'Use a photo of 2 MB or smaller.' });
    }
    return res.status(400).json({ error: 'Use a JPEG, PNG, or WebP photo.' });
  });
}

async function createCitizenReport(client, fields) {
  const filedAt = new Date();
  const initialPriorityScore = calculatePriorityScore({
    severity: fields.severity,
    submission_timestamp: filedAt,
    confirmation_count: 1,
    location_score: 0.35,
  });
  let savedPhoto = null;
  if (fields.photo) {
    savedPhoto = writeReportPhoto(fields.photo);
  }
  try {
    const inserted = await client.query(
      `INSERT INTO reports (
        category, severity, description, lat, long, device_lat, device_long,
        device_accuracy, priority_score, user_id, photo_url,
        submission_timestamp, location_score, location_status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *`,
      [
        fields.category, fields.severity, fields.description, fields.lat, fields.long,
        fields.device_lat, fields.device_long, fields.device_accuracy,
        initialPriorityScore, fields.userId, savedPhoto ? savedPhoto.photoUrl : null,
        wallClockTimestamp(filedAt), 0.35, 'pending'
      ]
    );
    await client.query(
      `INSERT INTO report_confirmations (report_id, user_id) VALUES ($1, $2)`,
      [inserted.rows[0].id, fields.userId]
    );
    await recordInitialStatus(client, {
      reportId: inserted.rows[0].id,
      userId: fields.userId,
      changedAt: wallClockTimestamp(filedAt),
    });
    return inserted.rows[0];
  } catch (err) {
    if (savedPhoto) {
      removeReportPhoto(savedPhoto.filename);
    }
    throw err;
  }
}

// The citizen said this is a different problem. Keep their new report, and record which open reports were nearby.
async function createSeparateReport(client, fields, userId, candidateIds) {
  const stillMatching = [];
  const orderedIds = [...candidateIds].sort((a, b) => a - b);
  for (const candidateId of orderedIds) {
    const locked = await client.query(
      "SELECT * FROM reports WHERE id = $1 FOR UPDATE",
      [candidateId]
    );
    if (isSameOpenProblem(locked.rows[0], fields)) {
      stillMatching.push(locked.rows[0].id);
    }
  }

  const newReport = await createCitizenReport(client, { ...fields, userId });
  for (const matchedId of stillMatching) {
    await client.query(
      `INSERT INTO report_overrides (report_id, matched_report_id, user_id)
       VALUES ($1, $2, $3)`,
      [newReport.id, matchedId, userId]
    );
  }
  return { report: newReport, overrideCount: stillMatching.length };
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
      report: reportForClient(matched),
      isDuplicate: true,
      alreadyConfirmed: true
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
  console.log(`Nearby report ${matched.id} confirmed by user ${userId}. Priority score updated.`);
  return {
    message: "Report confirmed successfully!",
    report: reportForClient(updatedReport.rows[0]),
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

// The report is already saved. Overpass does not delay the response.
function scheduleLocationLookup(reportId) {
  setImmediate(() => {
    lookupReport(db, reportId).catch((err) => {
      console.error('Location lookup failed for report ' + reportId + ':', err.message);
    });
  });
}

const reportCategories = ["Pothole", "Waterlogging", "Damaged Road Sign", "Street Light Out", "Other"];
const reportSeverities = ["Low", "Medium", "High"];
const maxDescriptionLength = 1000;

function readCoordinate(value, minimum, maximum) {
  if (typeof value === "string" && value.trim() !== "") {
    value = Number(value);
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum) {
    return null;
  }
  return value;
}

function readOptionalCoordinate(value, minimum, maximum) {
  if (value === undefined || value === null || value === "") {
    return { missing: true };
  }
  const coordinate = readCoordinate(value, minimum, maximum);
  if (coordinate === null) {
    return { invalid: true };
  }
  return { missing: false, value: coordinate };
}

// Keeps stored reports inside the choices the citizen form already offers.
function normalizeReportBody(body) {
  if (!reportCategories.includes(body.category)) {
    return { error: "Choose a problem category from the list." };
  }
  if (!reportSeverities.includes(body.severity)) {
    return { error: "Choose Low, Medium, or High severity." };
  }

  const lat = readCoordinate(body.lat, -90, 90);
  const long = readCoordinate(body.long, -180, 180);
  if (lat === null || long === null) {
    return { error: "The problem pin needs a valid latitude and longitude." };
  }

  const deviceLat = readOptionalCoordinate(body.device_lat, -90, 90);
  const deviceLong = readOptionalCoordinate(body.device_long, -180, 180);
  if (deviceLat.invalid || deviceLong.invalid || deviceLat.missing !== deviceLong.missing) {
    return { error: "The phone GPS reading needs a valid latitude and longitude." };
  }

  const accuracyMissing = body.device_accuracy === undefined || body.device_accuracy === null || body.device_accuracy === "";
  let deviceAccuracy = null;
  if (!accuracyMissing) {
    const accuracyNumber = typeof body.device_accuracy === "string" ? Number(body.device_accuracy) : body.device_accuracy;
    if (typeof accuracyNumber !== "number" || !Number.isFinite(accuracyNumber) || accuracyNumber < 0 || accuracyNumber > 100000) {
      return { error: "The phone GPS accuracy is not valid." };
    }
    deviceAccuracy = Math.round(accuracyNumber);
    if (deviceLat.missing) {
      return { error: "The phone GPS reading needs a valid latitude and longitude." };
    }
  } else if (!deviceLat.missing) {
    return { error: "The phone GPS accuracy is not valid." };
  }

  let description = "";
  if (body.description !== undefined && body.description !== null && body.description !== "") {
    if (typeof body.description !== "string") {
      return { error: "Description must be text." };
    }
    description = body.description.trim();
    if (description.length > maxDescriptionLength) {
      return { error: "Keep the description to 1000 characters or fewer." };
    }
  }

  let reportId = null;
  if (body.decision === "same") {
    reportId = Number(body.report_id);
    if (!Number.isInteger(reportId) || reportId < 1) {
      return { error: "Choose the nearby report you are confirming." };
    }
  }

  return {
    decision: body.decision,
    reportId,
    fields: {
      category: body.category,
      severity: body.severity,
      description,
      lat,
      long,
      device_lat: deviceLat.missing ? null : deviceLat.value,
      device_long: deviceLong.missing ? null : deviceLong.value,
      device_accuracy: deviceAccuracy,
    },
  };
}

// --- POST endpoint to submit or confirm a report with smart deduplication & priority scoring ---
app.post("/api/reports", uploadReportPhoto, async (req, res) => {
  if (!req.session.userId) {
    return res.status(401).json({ error: "You are not logged in." });
  }

  const parsed = normalizeReportBody(req.body || {});
  if (parsed.error) {
    return res.status(400).json({ error: parsed.error });
  }

  const { decision, reportId, fields } = parsed;
  const userId = req.session.userId;
  const fieldsForCreate = { ...fields, photo: req.file || null, userId };

  try {
    if (decision === "same") {
      const result = await withReportTransaction((client) => confirmCitizenReport(client, fields, userId, reportId));
      return res.json(result);
    }

    if (decision === "new") {
      const nearby = await findCandidateReports(fields);
      const created = await withReportTransaction((client) =>
        createSeparateReport(client, fieldsForCreate, userId, nearby.map((candidate) => candidate.id))
      );
      console.log("New report created with priority score:", created.report.priority_score);
      scheduleLocationLookup(created.report.id);
      return res.json({
        message: "New report submitted successfully!",
        report: reportForClient(created.report),
        isDuplicate: false,
        alreadyConfirmed: false,
        overrideCount: created.overrideCount
      });
    }

    if (decision !== undefined) {
      return res.status(400).json({ error: "Choose whether this is the same problem or a different one." });
    }

    const candidates = await findCandidateReports(fields);
    if (candidates.length > 0) {
      return res.json({ needsDecision: true, candidates });
    }

    const newReport = await withReportTransaction((client) => createCitizenReport(client, fieldsForCreate));
    console.log("New unique report created with priority score:", newReport.priority_score);
    scheduleLocationLookup(newReport.id);
    return res.json({
      message: "New report submitted successfully!",
      report: reportForClient(newReport),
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

// Confirms an existing open report from the map. The phone reading must be near the stored pin.
app.post('/api/reports/:id/confirm', async (req, res) => {
  if (!req.session.userId) {
    return res.status(401).json({ error: 'You are not logged in.' });
  }
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    return res.status(404).json({ error: 'Report not found' });
  }

  const body = req.body || {};
  const deviceLat = readCoordinate(body.device_lat, -90, 90);
  const deviceLong = readCoordinate(body.device_long, -180, 180);
  const accuracyNumber = typeof body.device_accuracy === 'string'
    ? Number(body.device_accuracy)
    : body.device_accuracy;
  if (deviceLat === null || deviceLong === null
    || typeof accuracyNumber !== 'number' || !Number.isFinite(accuracyNumber)
    || accuracyNumber < 0 || accuracyNumber > 100000) {
    return res.status(400).json({ error: 'Phone location is required to confirm a report.' });
  }

  try {
    const result = await withReportTransaction((client) => confirmReportAtPhone(client, {
      reportId: id,
      userId: req.session.userId,
      device: {
        lat: deviceLat,
        long: deviceLong,
        accuracy: Math.round(accuracyNumber),
      },
    }));
    return res.json(result);
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error(err.message);
    return res.status(500).json({ error: 'Server Error' });
  }
});

const reportStatuses = ['Pending', 'In Progress', 'Resolved'];

// Citizens see their own timeline. Administrators see every report and the stored name.
app.get('/api/reports/:id/status-history', async (req, res) => {
  if (!req.session.userId) {
    return res.status(401).json({ error: 'You are not logged in.' });
  }
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    return res.status(404).json({ error: 'Report not found' });
  }

  try {
    const user = await db.query(
      'SELECT role FROM users WHERE id = $1',
      [req.session.userId]
    );
    if (user.rows.length === 0) {
      return res.status(401).json({ error: 'You are not logged in.' });
    }
    const result = await readStatusHistory(db, {
      reportId: id,
      viewerUserId: req.session.userId,
      isAdmin: user.rows[0].role === 'admin',
    });
    if (result.error) {
      return res.status(result.error.status).json({ error: result.error.message });
    }
    return res.json(result.history);
  } catch (err) {
    console.error(err.message);
    return res.status(500).json({ error: 'Server Error' });
  }
});


// --- PUT endpoint to update a report's status. Administrators only. ---
app.put("/api/reports/:id/status", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const { status } = req.body;

  if (!Number.isInteger(id) || id < 1) {
    return res.status(404).json({ error: "Report not found" });
  }
  if (!reportStatuses.includes(status)) {
    return res.status(400).json({ error: "Choose Pending, In Progress, or Resolved." });
  }

  try {
    const report = await withReportTransaction(async (client) => {
      const outcome = await updateReportStatus(client, {
        reportId: id,
        nextStatus: status,
        actorId: req.session.userId,
      });
      if (outcome.changed && outcome.previousStatus === 'Resolved' && status !== 'Resolved') {
        const refreshedCount = await recalculateReportScore(client, id);
        if (refreshedCount !== 1) {
          const error = new Error('The priority score could not be refreshed.');
          error.status = 500;
          throw error;
        }
      }
      const refreshed = await client.query(
        `SELECT ${publicReportColumns} FROM reports WHERE id = $1`,
        [id]
      );
      return refreshed.rows[0];
    });

    res.json({
      message: "Status updated successfully!",
      report
    });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error(err.message);
    res.status(500).json({ error: "Server Error" });
  }
});

const cron = require('node-cron');

// Midnight in the server's local time. Resolved reports keep the score they already have.
cron.schedule('0 0 * * *', async () => {
  console.log('Running nightly priority score recalculation for open reports...');
  try {
    const updated = await recalculateOpenReportScores(db);
    console.log(`Successfully updated priority scores for ${updated} reports.`);
  } catch (err) {
    console.error('Error during nightly cron job score update:', err.message);
  }
});

// Once a day, after the age refresh. A restart does not call Overpass.
cron.schedule('10 0 * * *', async () => {
  console.log('Retrying due location lookups...');
  try {
    const checked = await retryDueLocationLookups(db);
    console.log(`Location lookup retry checked ${checked} open reports.`);
  } catch (err) {
    console.error('Error during location lookup retry:', err.message);
  }
});

// Adds location columns. Resolved reports receive neutral location fields and keep their score.
async function ensureLocationColumns() {
  await db.query(`ALTER TABLE reports ADD COLUMN IF NOT EXISTS location_score DOUBLE PRECISION DEFAULT 0.35`);
  await db.query(`ALTER TABLE reports ADD COLUMN IF NOT EXISTS location_status VARCHAR(20) DEFAULT 'pending'`);
  await db.query(`ALTER TABLE reports ADD COLUMN IF NOT EXISTS location_resolved_at TIMESTAMP`);
  await db.query(`ALTER TABLE reports ADD COLUMN IF NOT EXISTS location_attempt_count INTEGER DEFAULT 0`);
  await db.query(`ALTER TABLE reports ADD COLUMN IF NOT EXISTS location_next_retry_at TIMESTAMP`);
  await db.query(`ALTER TABLE reports ADD COLUMN IF NOT EXISTS location_claim_id TEXT`);
  await db.query(`ALTER TABLE reports ADD COLUMN IF NOT EXISTS road_class VARCHAR(32)`);
  await db.query(`ALTER TABLE reports ADD COLUMN IF NOT EXISTS road_osm_id BIGINT`);
  await db.query(`ALTER TABLE reports ADD COLUMN IF NOT EXISTS road_distance_m INTEGER`);
  await db.query(`ALTER TABLE reports ADD COLUMN IF NOT EXISTS road_match VARCHAR(20)`);
  await db.query(`ALTER TABLE reports ADD COLUMN IF NOT EXISTS hospital_distance_m INTEGER`);
  await db.query(`ALTER TABLE reports ADD COLUMN IF NOT EXISTS school_distance_m INTEGER`);
  await db.query(`UPDATE reports SET location_status = 'pending' WHERE location_status IS NULL`);
  await db.query(`UPDATE reports SET location_attempt_count = 0 WHERE location_attempt_count IS NULL`);
  await db.query(`ALTER TABLE reports ALTER COLUMN location_status SET DEFAULT 'pending'`);
  await db.query(`ALTER TABLE reports ALTER COLUMN location_status SET NOT NULL`);
  await db.query(`ALTER TABLE reports ALTER COLUMN location_attempt_count SET DEFAULT 0`);
  await db.query(`ALTER TABLE reports ALTER COLUMN location_attempt_count SET NOT NULL`);
  await db.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'reports_location_status_check'
      ) THEN
        ALTER TABLE reports
          ADD CONSTRAINT reports_location_status_check
          CHECK (location_status IN ('pending', 'in_progress', 'unavailable', 'resolved', 'not_requested'));
      END IF;
    END $$
  `);
  await db.query(`
    UPDATE reports
    SET location_score = 0.35,
        location_status = 'not_requested',
        location_attempt_count = 0,
        location_next_retry_at = NULL,
        location_claim_id = NULL
    WHERE status = 'Resolved'
      AND location_status = 'pending'
      AND location_attempt_count = 0
      AND location_claim_id IS NULL
      AND location_resolved_at IS NULL
  `);
}

// Adds the role column on databases created before admin accounts existed.
async function ensureUserRoleColumn() {
  await db.query(
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS role VARCHAR(20) NOT NULL DEFAULT 'citizen'`
  );
  await db.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'users_role_check'
      ) THEN
        ALTER TABLE users
          ADD CONSTRAINT users_role_check CHECK (role IN ('citizen', 'admin'));
      END IF;
    END $$
  `);
}

async function ensureReportValueChecks() {
  await db.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'reports_severity_check'
      ) THEN
        ALTER TABLE reports
          ADD CONSTRAINT reports_severity_check
          CHECK (severity IN ('Low', 'Medium', 'High'));
      END IF;
    END $$
  `);
  await db.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'reports_status_check'
      ) THEN
        ALTER TABLE reports
          ADD CONSTRAINT reports_status_check
          CHECK (status IN ('Pending', 'In Progress', 'Resolved'));
      END IF;
    END $$
  `);

  await db.query(`
    UPDATE reports
    SET category = 'Damaged Road Sign'
    WHERE category = 'Damaged Road'
  `);

  const outdated = await db.query(
    `SELECT id, category FROM reports
     WHERE category IS NULL
        OR category NOT IN ('Pothole', 'Waterlogging', 'Damaged Road Sign', 'Street Light Out', 'Other')
     ORDER BY id`
  );
  if (outdated.rows.length > 0) {
    console.warn(
      'Category check was not added. These reports still use a category the form no longer offers: '
      + outdated.rows.map((row) => '#' + row.id + ' ' + row.category).join(', ')
    );
    return;
  }

  await db.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'reports_category_check'
      ) THEN
        ALTER TABLE reports
          ADD CONSTRAINT reports_category_check
          CHECK (category IN ('Pothole', 'Waterlogging', 'Damaged Road Sign', 'Street Light Out', 'Other'));
      END IF;
    END $$
  `);
}

async function ensureReportOverrides() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS report_overrides (
      id SERIAL PRIMARY KEY,
      report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE RESTRICT,
      matched_report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE RESTRICT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

ensureUserRoleColumn()
  .then(() => ensureReportOverrides())
  .then(() => ensureReportValueChecks())
  .then(() => ensureLocationColumns())
  .then(() => ensureStatusHistory(db))
  .then(() => recalculateOpenReportScores(db))
  .then((updated) => {
    console.log(`Refreshed priority scores for ${updated} open reports.`);
    app.listen(PORT, () => {
      console.log(`Server is running on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Could not start the server:', err.message);
    process.exit(1);
  });