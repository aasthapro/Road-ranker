const express = require('express');
const cors = require('cors');
const db = require('./db'); // Connects to your PostgreSQL pool

// 1. Import your priority calculation module
const calculatePriorityScore = require('./utils/priorityCalculator');

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());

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

// --- POST endpoint to submit or confirm a report with smart deduplication & priority scoring ---
app.post("/api/reports", async (req, res) => {
  const { category, severity, description, lat, long, device_lat, device_long, device_accuracy } = req.body;
  
  try {
    // Check if a similar report in the same category exists nearby (~15 meters) within 24 hours
    const proximityThreshold = 0.00015; 
    
    const existingReport = await db.query(
      `SELECT * FROM reports 
       WHERE category = $1 
       AND ABS(lat - $2) < ${proximityThreshold} 
       AND ABS(long - $3) < ${proximityThreshold}
       AND submission_timestamp > NOW() - INTERVAL '24 hours'
       LIMIT 1`,
      [category, lat, long]
    );

    if (existingReport.rows.length > 0) {
      // 2. If duplicate/nearby report exists, increment confirmation_count AND recalculate priority score!
      const reportId = existingReport.rows[0].id;
      const currentConfirmations = existingReport.rows[0].confirmation_count + 1;
      
      // Calculate updated priority score using the updated confirmation count
      const updatedScore = calculatePriorityScore({
        severity: existingReport.rows[0].severity,
        created_at: existingReport.rows[0].submission_timestamp,
        confirmation_count: currentConfirmations
      });

      const updatedReport = await db.query(
        `UPDATE reports 
         SET confirmation_count = $1, priority_score = $2 
         WHERE id = $3 
         RETURNING *`,
        [currentConfirmations, updatedScore, reportId]
      );
      
      console.log(`Duplicate nearby report found! Incremented confirmation count and updated priority score for report ID ${reportId}`);
      return res.json({
        message: "Report confirmed/upvoted successfully!",
        report: updatedReport.rows[0],
        isDuplicate: true
      });
    } else {
      // 3. Otherwise, calculate initial priority score for the brand new report
      const tempReport = {
        severity: severity,
        created_at: new Date(),
        confirmation_count: 1
      };
      const initialPriorityScore = calculatePriorityScore(tempReport);

      // Insert brand new report row including the priority score
      const newReport = await db.query(
        `INSERT INTO reports (category, severity, description, lat, long, device_lat, device_long, device_accuracy, priority_score) 
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
        [category, severity, description, lat, long, device_lat, device_long, device_accuracy, initialPriorityScore]
      );
      
      console.log("New unique report created with priority score:", initialPriorityScore);
      return res.json({
        message: "New report submitted successfully!",
        report: newReport.rows[0],
        isDuplicate: false
      });
    }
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