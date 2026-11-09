const test = require('node:test');
const assert = require('node:assert/strict');
const { requireAllowedOrigin, rejectedOrigin } = require('./originCheck');

const allowedOrigin = 'http://localhost:3000';

function run(method, origin) {
  const headers = {};
  if (origin !== undefined) {
    headers.origin = origin;
  }
  const req = { method, headers };
  let statusCode;
  let body;
  let nextCalled = false;
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(payload) {
      body = payload;
      return this;
    },
  };
  requireAllowedOrigin(allowedOrigin)(req, res, () => {
    nextCalled = true;
  });
  return { statusCode, body, nextCalled };
}

test('a matching Origin is allowed on state-changing requests', () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const result = run(method, allowedOrigin);
    assert.equal(result.nextCalled, true, method);
    assert.equal(result.statusCode, undefined, method);
  }
});

test('a different Origin is rejected', () => {
  const result = run('POST', 'https://evil.example');
  assert.equal(result.nextCalled, false);
  assert.equal(result.statusCode, 403);
  assert.deepEqual(result.body, rejectedOrigin);
});

test('Origin null is rejected', () => {
  const result = run('PUT', 'null');
  assert.equal(result.nextCalled, false);
  assert.equal(result.statusCode, 403);
  assert.deepEqual(result.body, rejectedOrigin);
});

test('a missing Origin is rejected on state-changing requests', () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const result = run(method, undefined);
    assert.equal(result.nextCalled, false, method);
    assert.equal(result.statusCode, 403, method);
    assert.deepEqual(result.body, rejectedOrigin, method);
  }
});

test('GET, HEAD, and OPTIONS pass through without an Origin', () => {
  for (const method of ['GET', 'HEAD', 'OPTIONS']) {
    const result = run(method, undefined);
    assert.equal(result.nextCalled, true, method);
    assert.equal(result.statusCode, undefined, method);
  }
});
