// Temporary login failures for this API process.
// The address is the direct connection, not a forwarded proxy header.
const emailFailureLimit = 5;
const ipFailureLimit = 20;
const failureWindowMs = 60 * 1000;

const emailFailures = new Map();
const ipFailures = new Map();

function prune(store, key, now) {
  const entry = store.get(key);
  if (!entry) {
    return null;
  }
  if (now - entry.startedAt >= failureWindowMs) {
    store.delete(key);
    return null;
  }
  return entry;
}

function isBlocked(store, key, limit, now) {
  if (!key) {
    return false;
  }
  const entry = prune(store, key, now);
  return Boolean(entry && entry.count >= limit);
}

function bump(store, key, now) {
  if (!key) {
    return;
  }
  const entry = prune(store, key, now);
  if (!entry) {
    store.set(key, { count: 1, startedAt: now });
    return;
  }
  entry.count += 1;
}

function tooManyLoginAttempts(ip, email, now = Date.now()) {
  return isBlocked(ipFailures, ip, ipFailureLimit, now)
    || isBlocked(emailFailures, email, emailFailureLimit, now);
}

function recordFailedLogin(ip, email, now = Date.now()) {
  bump(ipFailures, ip, now);
  bump(emailFailures, email, now);
}

function clearFailedLoginsForEmail(email) {
  if (email) {
    emailFailures.delete(email);
  }
}

module.exports = {
  emailFailureLimit,
  ipFailureLimit,
  failureWindowMs,
  tooManyLoginAttempts,
  recordFailedLogin,
  clearFailedLoginsForEmail,
};
