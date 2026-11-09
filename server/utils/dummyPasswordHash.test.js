const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { dummyPasswordHash } = require('./dummyPasswordHash');

test('the stand-in login hash uses bcrypt cost 10', async () => {
  assert.match(dummyPasswordHash, /^\$2[aby]\$10\$/);
  const matches = await bcrypt.compare('not-the-stand-in-password', dummyPasswordHash);
  assert.equal(matches, false);
});
