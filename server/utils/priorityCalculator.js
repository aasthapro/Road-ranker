// utils/priorityCalculator.js

function calculatePriorityScore(report) {
  // 1. Severity Mapping
  const severityMap = { 'Low': 0.2, 'Medium': 0.6, 'High': 1.0 };

  // 2. Age Calculation (Days)
  const now = new Date();
  const createdAt = new Date(report.created_at);
  const diffTime = now - createdAt;
  const ageInDays = Math.max(0, Math.floor(diffTime / (1000 * 60 * 60 * 24)));
  const MAX_AGE_DAYS = 30; 
  const normalizedAge = Math.min(1.0, ageInDays / MAX_AGE_DAYS);

  // 3. Confirmations (Logarithmic Scaling)
  const rawConfirmations = report.confirmation_count || 0;
  const logConf = Math.log10(1 + rawConfirmations);
  const MAX_LOG_CONF = Math.log10(1 + 100); // Max cap at 100 confirmations
  const normalizedConfirmations = Math.min(1.0, logConf / MAX_LOG_CONF);

  // 4. Weights
  const wS = 0.4; // 40% Severity
  const wA = 0.3; // 30% Age
  const wC = 0.3; // 30% Confirmations

  // 5. Final Weighted Sum Calculation
  const severityScore = severityMap[report.severity] || 0.2;
  const finalScore = (wS * severityScore) + (wA * normalizedAge) + (wC * normalizedConfirmations);

  return parseFloat(finalScore.toFixed(3));
}

module.exports = calculatePriorityScore;