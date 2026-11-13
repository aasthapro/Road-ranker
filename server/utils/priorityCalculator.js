// utils/priorityCalculator.js

const WEIGHTS = {
  severity: 0.36,
  age: 0.28,
  confirmations: 0.24,
  location: 0.12,
};

const NEUTRAL_LOCATION_SCORE = 0.35;

function wallClockTimestamp(date) {
  const pad = (value, width = 2) => String(value).padStart(width, '0');
  return date.getFullYear()
    + '-' + pad(date.getMonth() + 1)
    + '-' + pad(date.getDate())
    + ' ' + pad(date.getHours())
    + ':' + pad(date.getMinutes())
    + ':' + pad(date.getSeconds())
    + '.' + pad(date.getMilliseconds(), 3);
}

function locationScore(value) {
  if (value === null || value === undefined || value === '') {
    return NEUTRAL_LOCATION_SCORE;
  }
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return NEUTRAL_LOCATION_SCORE;
  }
  return Math.min(1, Math.max(0, number));
}

function calculatePriorityScore(report) {
  const severityMap = { 'Low': 0.2, 'Medium': 0.6, 'High': 1.0 };

  const now = new Date();
  const filedAt = new Date(report.submission_timestamp);
  const diffTime = now - filedAt;
  const ageInDays = Math.max(0, Math.floor(diffTime / (1000 * 60 * 60 * 24)));
  const MAX_AGE_DAYS = 30;
  const normalizedAge = Math.min(1.0, ageInDays / MAX_AGE_DAYS);

  const rawConfirmations = report.confirmation_count || 0;
  const logConf = Math.log10(1 + rawConfirmations);
  const MAX_LOG_CONF = Math.log10(1 + 100);
  const normalizedConfirmations = Math.min(1.0, logConf / MAX_LOG_CONF);

  const severityScore = severityMap[report.severity] || 0.2;
  const normalizedLocation = locationScore(report.location_score);
  const finalScore = (WEIGHTS.severity * severityScore)
    + (WEIGHTS.age * normalizedAge)
    + (WEIGHTS.confirmations * normalizedConfirmations)
    + (WEIGHTS.location * normalizedLocation);

  return parseFloat(finalScore.toFixed(3));
}

module.exports = calculatePriorityScore;
module.exports.WEIGHTS = WEIGHTS;
module.exports.NEUTRAL_LOCATION_SCORE = NEUTRAL_LOCATION_SCORE;
module.exports.wallClockTimestamp = wallClockTimestamp;
