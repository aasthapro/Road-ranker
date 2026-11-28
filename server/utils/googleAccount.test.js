const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const attempts = require('./loginAttempts');
const {
  insertGoogleUser,
  updateGoogleSub,
  readGoogleClientId,
  googleClientIdPayload,
  normalizeGoogleProfile,
  hashUnusablePassword,
  resolveGoogleAccount,
  signInWithGoogle,
} = require('./googleAccount');

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function createStore(seed = []) {
  const users = seed.map((user) => ({ ...user }));
  let nextId = users.reduce((max, user) => Math.max(max, user.id), 0) + 1;
  const calls = [];

  async function query(sql, params) {
    calls.push({ sql, params });
    if (sql.includes('WHERE google_sub = $1')) {
      return { rows: users.filter((user) => user.google_sub === params[0]).map(copyUser) };
    }
    if (sql.includes('WHERE email = $1')) {
      return { rows: users.filter((user) => user.email === params[0]).map(copyUser) };
    }
    if (sql.includes('WHERE id = $1')) {
      return { rows: users.filter((user) => user.id === params[0]).map(copyUser) };
    }
    if (sql.startsWith('UPDATE users')) {
      const user = users.find((row) => row.id === params[1] && row.google_sub == null);
      if (!user) {
        return { rows: [] };
      }
      user.google_sub = params[0];
      return { rows: [publicRow(user)] };
    }
    if (sql.startsWith('INSERT INTO users')) {
      const [fullName, email, passwordHash, sub] = params;
      if (users.some((user) => user.email === email || user.google_sub === sub)) {
        const err = new Error('duplicate');
        err.code = '23505';
        throw err;
      }
      const user = {
        id: nextId,
        full_name: fullName,
        email,
        password_hash: passwordHash,
        role: 'citizen',
        google_sub: sub,
      };
      nextId += 1;
      users.push(user);
      return { rows: [publicRow(user)] };
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  }

  return { users, calls, query };
}

function copyUser(user) {
  return { ...user };
}

function publicRow(user) {
  return {
    id: user.id,
    full_name: user.full_name,
    email: user.email,
    role: user.role,
  };
}

test('the client id stays empty unless it looks like a Google client id', () => {
  assert.equal(readGoogleClientId(''), '');
  assert.equal(readGoogleClientId('  '), '');
  assert.equal(readGoogleClientId('has spaces'), '');
  assert.equal(readGoogleClientId('bad id!'), '');
  assert.equal(
    readGoogleClientId(' 123-abc.apps.googleusercontent.com '),
    '123-abc.apps.googleusercontent.com'
  );
  assert.deepEqual(googleClientIdPayload(''), { clientId: null });
  assert.deepEqual(googleClientIdPayload('123.apps.googleusercontent.com'), {
    clientId: '123.apps.googleusercontent.com',
  });
});

test('a Google profile must have a verified email and a Google account id', () => {
  assert.equal(normalizeGoogleProfile(null).ok, false);
  assert.equal(normalizeGoogleProfile({
    sub: 'sub-1',
    email: 'ada@example.com',
    email_verified: false,
  }).reason, 'unverified');
  assert.equal(normalizeGoogleProfile({
    sub: 'sub-1',
    email: 'ada@example.com',
    email_verified: 'true',
  }).reason, 'unverified');
  assert.equal(normalizeGoogleProfile({
    sub: '',
    email: 'ada@example.com',
    email_verified: true,
  }).reason, 'invalid');

  const normalized = normalizeGoogleProfile({
    sub: ' sub-1 ',
    email: ' Ada@Example.com ',
    email_verified: true,
    name: `  ${'N'.repeat(120)} `,
    role: 'admin',
  });
  assert.equal(normalized.ok, true);
  assert.equal(normalized.profile.sub, 'sub-1');
  assert.equal(normalized.profile.email, 'ada@example.com');
  assert.equal(normalized.profile.fullName.length, 100);
  assert.equal(Object.hasOwn(normalized.profile, 'role'), false);
});

test('a missing Google name falls back to the mailbox name', () => {
  const normalized = normalizeGoogleProfile({
    sub: 'sub-1',
    email: 'road.citizen@example.com',
    email_verified: true,
    name: '   ',
  });
  assert.equal(normalized.profile.fullName, 'road.citizen');
});

test('the stored Google password hash cannot be used to log in', async () => {
  const hash = await hashUnusablePassword();
  assert.equal(await bcrypt.compare('password', hash), false);
  assert.equal(await bcrypt.compare('', hash), false);
});

test('a new Google account is a citizen and keeps no chosen password', async () => {
  const store = createStore();
  const result = await resolveGoogleAccount(store.query, {
    sub: 'google-1',
    email: 'ada@example.com',
    fullName: 'Ada Lovelace',
  }, async () => 'unusable-hash');

  assert.equal(result.status, 'user');
  assert.deepEqual(result.user, {
    id: 1,
    full_name: 'Ada Lovelace',
    email: 'ada@example.com',
    role: 'citizen',
  });
  assert.equal(store.users[0].password_hash, 'unusable-hash');
  assert.equal(store.users[0].google_sub, 'google-1');
  assert.equal(store.calls.find((call) => call.sql.startsWith('INSERT')).sql, insertGoogleUser);
  assert.equal(insertGoogleUser.includes("'citizen'"), true);
  assert.equal(insertGoogleUser.includes('admin'), false);
});

test('an existing email signs in and keeps its role and password', async () => {
  const store = createStore([{
    id: 7,
    full_name: 'Existing Admin',
    email: 'admin@example.com',
    password_hash: 'real-password-hash',
    role: 'admin',
    google_sub: null,
  }]);
  const result = await resolveGoogleAccount(store.query, {
    sub: 'google-admin',
    email: 'admin@example.com',
    fullName: 'Different Name',
  }, async () => {
    throw new Error('hash should not be created');
  });

  assert.equal(result.status, 'user');
  assert.equal(result.user.role, 'admin');
  assert.equal(result.user.full_name, 'Existing Admin');
  assert.equal(store.users[0].password_hash, 'real-password-hash');
  assert.equal(store.users[0].google_sub, 'google-admin');
  assert.equal(store.calls.find((call) => call.sql.startsWith('UPDATE')).sql, updateGoogleSub);
  assert.equal(store.calls.some((call) => call.sql.startsWith('INSERT')), false);
});

test('the same Google account signs in without a second user', async () => {
  const store = createStore([{
    id: 4,
    full_name: 'Ada Lovelace',
    email: 'ada@example.com',
    password_hash: 'unusable-hash',
    role: 'citizen',
    google_sub: 'google-1',
  }]);
  const result = await resolveGoogleAccount(store.query, {
    sub: 'google-1',
    email: 'new-address@example.com',
    fullName: 'Someone Else',
  }, async () => 'other-hash');

  assert.equal(result.user.id, 4);
  assert.equal(result.user.email, 'ada@example.com');
  assert.equal(store.users.length, 1);
  assert.equal(store.users[0].password_hash, 'unusable-hash');
});

test('a Google account already linked to another email is rejected', async () => {
  const store = createStore([{
    id: 4,
    full_name: 'Ada Lovelace',
    email: 'ada@example.com',
    password_hash: 'real-password-hash',
    role: 'citizen',
    google_sub: 'other-google',
  }]);
  const result = await resolveGoogleAccount(store.query, {
    sub: 'google-1',
    email: 'ada@example.com',
    fullName: 'Ada Lovelace',
  });
  assert.equal(result.status, 'conflict');
  assert.equal(store.users[0].google_sub, 'other-google');
  assert.equal(store.users[0].password_hash, 'real-password-hash');
});

test('a simultaneous insert signs in the account that won the race', async () => {
  const store = createStore();
  const original = store.query;
  let inserts = 0;
  store.query = async (sql, params) => {
    if (sql.startsWith('INSERT INTO users')) {
      inserts += 1;
      await original(sql, params);
      const err = new Error('duplicate');
      err.code = '23505';
      throw err;
    }
    return original(sql, params);
  };

  const result = await resolveGoogleAccount(store.query, {
    sub: 'google-1',
    email: 'ada@example.com',
    fullName: 'Ada Lovelace',
  }, async () => 'unusable-hash');

  assert.equal(inserts, 1);
  assert.equal(result.status, 'user');
  assert.equal(result.user.email, 'ada@example.com');
  assert.equal(store.users.length, 1);
});

function googleDeps(overrides) {
  return {
    clientId: '123.apps.googleusercontent.com',
    verifyIdToken: async () => ({
      sub: 'google-1',
      email: 'ada@example.com',
      email_verified: true,
      name: 'Ada Lovelace',
      role: 'admin',
    }),
    query: createStore().query,
    tooManyLoginAttempts: () => false,
    recordFailedLogin: () => {},
    clearFailedLoginsForEmail: () => {},
    clientAddress: () => '127.0.0.1',
    establishSession: (req, res, user) => {
      res.json(user);
    },
    hashPassword: async () => 'unusable-hash',
    ...overrides,
  };
}

test('google sign-in starts the existing session for a new citizen', async () => {
  let signedIn = null;
  const res = mockRes();
  await signInWithGoogle(
    { body: { credential: 'header.payload.sig', role: 'admin' }, socket: {} },
    res,
    googleDeps({
      establishSession: (req, response, user) => {
        signedIn = user;
        response.json(user);
      },
    })
  );
  assert.equal(res.statusCode, 200);
  assert.equal(signedIn.role, 'citizen');
  assert.equal(signedIn.email, 'ada@example.com');
  assert.equal(Object.hasOwn(signedIn, 'password_hash'), false);
});

test('an invalid Google credential is rejected before a session starts', async () => {
  const failures = [];
  let sessionStarted = false;
  const res = mockRes();
  await signInWithGoogle(
    { body: { credential: 'not-a-token' } },
    res,
    googleDeps({
      verifyIdToken: async () => {
        throw new Error('invalid token eyJhbGciOiJub25lIn0.payload');
      },
      recordFailedLogin: (ip, email) => failures.push([ip, email]),
      clientAddress: () => '10.4.0.1',
      establishSession: () => {
        sessionStarted = true;
      },
    })
  );
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error, 'Google sign-in could not be verified.');
  assert.deepEqual(failures, [['10.4.0.1', '']]);
  assert.equal(sessionStarted, false);
});

test('an unverified Google email is rejected', async () => {
  const res = mockRes();
  await signInWithGoogle(
    { body: { credential: 'token' } },
    res,
    googleDeps({
      verifyIdToken: async () => ({
        sub: 'google-1',
        email: 'ada@example.com',
        email_verified: false,
      }),
    })
  );
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error, 'That Google account has not verified its email address.');
});

test('a linked Google account conflict does not start a session', async () => {
  let sessionStarted = false;
  const store = createStore([{
    id: 3,
    full_name: 'Ada',
    email: 'ada@example.com',
    password_hash: 'real-password-hash',
    role: 'citizen',
    google_sub: 'other-google',
  }]);
  const res = mockRes();
  await signInWithGoogle(
    { body: { credential: 'token' } },
    res,
    googleDeps({
      query: store.query,
      establishSession: () => {
        sessionStarted = true;
      },
    })
  );
  assert.equal(res.statusCode, 409);
  assert.equal(sessionStarted, false);
});

test('google sign-in is unavailable when the client id is missing', async () => {
  let verified = false;
  const res = mockRes();
  await signInWithGoogle(
    { body: { credential: 'token' } },
    res,
    googleDeps({
      clientId: '',
      verifyIdToken: async () => {
        verified = true;
        return {};
      },
    })
  );
  assert.equal(res.statusCode, 503);
  assert.equal(verified, false);
});

test('a flooded address is limited before the token is checked', async () => {
  let verified = false;
  const seen = [];
  const res = mockRes();
  await signInWithGoogle(
    { body: { credential: 'token' } },
    res,
    googleDeps({
      tooManyLoginAttempts: (ip, email) => {
        seen.push([ip, email]);
        return true;
      },
      clientAddress: () => '10.8.0.8',
      verifyIdToken: async () => {
        verified = true;
        return {};
      },
    })
  );
  assert.deepEqual(seen, [['10.8.0.8', '']]);
  assert.equal(res.statusCode, 429);
  assert.equal(verified, false);
});

test('password failures for an email do not block a verified Google sign-in', async () => {
  const email = 'google-limit@example.com';
  const ip = '10.9.8.7';
  const start = 9_000_000;
  for (let index = 0; index < attempts.emailFailureLimit; index += 1) {
    attempts.recordFailedLogin(ip, email, start);
  }
  assert.equal(attempts.tooManyLoginAttempts(ip, email, start), true);

  const store = createStore();
  const res = mockRes();
  await signInWithGoogle(
    { body: { credential: 'token' } },
    res,
    googleDeps({
      verifyIdToken: async () => ({
        sub: 'google-limit',
        email,
        email_verified: true,
        name: 'Limit Tester',
      }),
      query: store.query,
      tooManyLoginAttempts: (checkIp, checkEmail) => (
        attempts.tooManyLoginAttempts(checkIp, checkEmail, start)
      ),
      clearFailedLoginsForEmail: (value) => attempts.clearFailedLoginsForEmail(value),
      clientAddress: () => ip,
    })
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.role, 'citizen');
  assert.equal(attempts.tooManyLoginAttempts(ip, email, start), false);
});

test('a database failure does not start a session', async () => {
  let sessionStarted = false;
  const res = mockRes();
  await signInWithGoogle(
    { body: { credential: 'token' } },
    res,
    googleDeps({
      query: async () => {
        throw new Error('database down');
      },
      establishSession: () => {
        sessionStarted = true;
      },
    })
  );
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.error, 'Server Error');
  assert.equal(sessionStarted, false);
});
