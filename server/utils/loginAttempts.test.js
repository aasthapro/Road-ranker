const test = require('node:test');
const assert = require('node:assert/strict');
const attempts = require('./loginAttempts');

test('failed attempts against one email are limited across IP addresses', () => {
  const email = 'shared-limit@example.com';
  const start = 1_000_000;
  for (let index = 0; index < attempts.emailFailureLimit; index += 1) {
    const ip = index % 2 === 0 ? '10.0.0.1' : '10.0.0.2';
    assert.equal(attempts.tooManyLoginAttempts(ip, email, start), false);
    attempts.recordFailedLogin(ip, email, start);
  }
  assert.equal(attempts.tooManyLoginAttempts('10.0.0.3', email, start), true);
  assert.equal(attempts.tooManyLoginAttempts('10.0.0.3', 'someone-else@example.com', start), false);
});

test('a successful login clears that email without erasing the IP history', () => {
  const email = 'cleared@example.com';
  const ip = '10.1.0.1';
  const start = 2_000_000;
  attempts.recordFailedLogin(ip, email, start);
  attempts.recordFailedLogin(ip, email, start);
  attempts.clearFailedLoginsForEmail(email);
  assert.equal(attempts.tooManyLoginAttempts(ip, email, start), false);
  for (let index = 0; index < attempts.ipFailureLimit; index += 1) {
    attempts.recordFailedLogin(ip, `other-${index}@example.com`, start);
  }
  assert.equal(attempts.tooManyLoginAttempts(ip, 'fresh@example.com', start), true);
});

test('the failure window expires and allows the email again', () => {
  const email = 'expires@example.com';
  const ip = '10.2.0.1';
  const start = 3_000_000;
  for (let index = 0; index < attempts.emailFailureLimit; index += 1) {
    attempts.recordFailedLogin(ip, email, start);
  }
  assert.equal(attempts.tooManyLoginAttempts(ip, email, start), true);
  const later = start + attempts.failureWindowMs;
  assert.equal(attempts.tooManyLoginAttempts(ip, email, later), false);
});
