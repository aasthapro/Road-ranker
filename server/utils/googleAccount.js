const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const credentialLimit = 10000;

const selectBySub = `SELECT id, full_name, email, role, google_sub
     FROM users
     WHERE google_sub = $1`;

const selectByEmail = `SELECT id, full_name, email, role, google_sub
     FROM users
     WHERE email = $1`;

const selectById = `SELECT id, full_name, email, role, google_sub
     FROM users
     WHERE id = $1`;

const updateGoogleSub = `UPDATE users
     SET google_sub = $1
     WHERE id = $2 AND google_sub IS NULL
     RETURNING id, full_name, email, role`;

const insertGoogleUser = `INSERT INTO users (full_name, email, password_hash, role, google_sub)
     VALUES ($1, $2, $3, 'citizen', $4)
     RETURNING id, full_name, email, role`;

function readGoogleClientId(value) {
  if (typeof value !== 'string') {
    return '';
  }
  const clientId = value.trim();
  if (!clientId || clientId.length > 200 || !/^[A-Za-z0-9._-]+$/.test(clientId)) {
    return '';
  }
  return clientId;
}

function googleClientIdPayload(value) {
  const clientId = readGoogleClientId(value);
  return { clientId: clientId || null };
}

function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function googleDisplayName(name, email) {
  if (typeof name === 'string') {
    const trimmed = name.trim();
    if (trimmed) {
      return trimmed.slice(0, 100);
    }
  }
  const local = email.split('@')[0].trim();
  return local ? local.slice(0, 100) : 'Citizen';
}

function normalizeGoogleProfile(payload) {
  if (!payload || typeof payload !== 'object') {
    return { ok: false, reason: 'invalid' };
  }
  if (payload.email_verified !== true) {
    return { ok: false, reason: 'unverified' };
  }
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  if (!isEmail(email) || email.length > 255 || !sub || sub.length > 255) {
    return { ok: false, reason: 'invalid' };
  }
  return {
    ok: true,
    profile: {
      sub,
      email,
      fullName: googleDisplayName(payload.name, email),
    },
  };
}

function publicFields(user) {
  return {
    id: user.id,
    full_name: user.full_name,
    email: user.email,
    role: user.role,
  };
}

// Random secret, hashed once and discarded. Password login cannot succeed.
async function hashUnusablePassword() {
  const secret = crypto.randomBytes(32).toString('base64');
  return bcrypt.hash(secret, 10);
}

async function linkExisting(query, existing, sub) {
  if (existing.google_sub && existing.google_sub !== sub) {
    return { status: 'conflict' };
  }
  if (existing.google_sub === sub) {
    return { status: 'user', user: publicFields(existing) };
  }
  const updated = await query(updateGoogleSub, [sub, existing.id]);
  if (updated.rows[0]) {
    return { status: 'user', user: publicFields(updated.rows[0]) };
  }
  const again = await query(selectById, [existing.id]);
  const row = again.rows[0];
  if (row && row.google_sub === sub) {
    return { status: 'user', user: publicFields(row) };
  }
  return { status: 'conflict' };
}

async function resolveGoogleAccount(query, profile, hashPassword = hashUnusablePassword) {
  const bySub = await query(selectBySub, [profile.sub]);
  if (bySub.rows[0]) {
    return { status: 'user', user: publicFields(bySub.rows[0]) };
  }

  const byEmail = await query(selectByEmail, [profile.email]);
  if (byEmail.rows[0]) {
    return linkExisting(query, byEmail.rows[0], profile.sub);
  }

  try {
    const passwordHash = await hashPassword();
    const inserted = await query(insertGoogleUser, [
      profile.fullName,
      profile.email,
      passwordHash,
      profile.sub,
    ]);
    return { status: 'user', user: publicFields(inserted.rows[0]) };
  } catch (err) {
    if (err.code !== '23505') {
      throw err;
    }
  }

  const retrySub = await query(selectBySub, [profile.sub]);
  if (retrySub.rows[0]) {
    if (retrySub.rows[0].email !== profile.email) {
      return { status: 'conflict' };
    }
    return { status: 'user', user: publicFields(retrySub.rows[0]) };
  }

  const retryEmail = await query(selectByEmail, [profile.email]);
  if (!retryEmail.rows[0]) {
    throw new Error('Account could not be created.');
  }
  return linkExisting(query, retryEmail.rows[0], profile.sub);
}

function credentialFrom(body) {
  if (!body || typeof body.credential !== 'string') {
    return '';
  }
  const credential = body.credential.trim();
  if (!credential || credential.length > credentialLimit) {
    return '';
  }
  return credential;
}

async function signInWithGoogle(req, res, deps) {
  const ip = deps.clientAddress(req);
  if (deps.tooManyLoginAttempts(ip, '')) {
    return res.status(429).json({ error: 'Too many login attempts. Try again later.' });
  }
  if (!deps.clientId) {
    return res.status(503).json({ error: 'Google sign-in is not available.' });
  }

  const credential = credentialFrom(req.body);
  if (!credential) {
    deps.recordFailedLogin(ip, '');
    return res.status(401).json({ error: 'Google sign-in could not be verified.' });
  }

  let payload;
  try {
    payload = await deps.verifyIdToken(credential, deps.clientId);
  } catch (err) {
    deps.recordFailedLogin(ip, '');
    return res.status(401).json({ error: 'Google sign-in could not be verified.' });
  }

  const normalized = normalizeGoogleProfile(payload);
  if (!normalized.ok) {
    deps.recordFailedLogin(ip, '');
    const error = normalized.reason === 'unverified'
      ? 'That Google account has not verified its email address.'
      : 'Google sign-in could not be verified.';
    return res.status(401).json({ error });
  }

  try {
    const result = await resolveGoogleAccount(
      deps.query,
      normalized.profile,
      deps.hashPassword
    );
    if (result.status === 'conflict') {
      return res.status(409).json({
        error: 'This Google account is already linked to a different email.',
      });
    }
    deps.clearFailedLoginsForEmail(normalized.profile.email);
    return deps.establishSession(req, res, result.user);
  } catch (err) {
    console.error(err.message);
    return res.status(500).json({ error: 'Server Error' });
  }
}

module.exports = {
  credentialLimit,
  selectBySub,
  selectByEmail,
  selectById,
  updateGoogleSub,
  insertGoogleUser,
  readGoogleClientId,
  googleClientIdPayload,
  normalizeGoogleProfile,
  hashUnusablePassword,
  resolveGoogleAccount,
  signInWithGoogle,
};
