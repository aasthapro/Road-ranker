const express = require('express');
const bcrypt = require('bcryptjs');
const { OAuth2Client } = require('google-auth-library');
const db = require('./db');
const {
  tooManyLoginAttempts,
  recordFailedLogin,
  clearFailedLoginsForEmail,
} = require('./utils/loginAttempts');
const { dummyPasswordHash } = require('./utils/dummyPasswordHash');
const {
  signInWithGoogle,
  hashUnusablePassword,
  googleClientIdPayload,
  readGoogleClientId,
} = require('./utils/googleAccount');

const router = express.Router();

function cleanEmail(value) {
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim().toLowerCase();
}

function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function publicUser(user) {
  return {
    id: user.id,
    full_name: user.full_name,
    email: user.email,
    role: user.role,
  };
}

// Register stores a new citizen. It does not log them in or grant admin access.
router.post('/register', async (req, res) => {
  const fullName = typeof req.body.full_name === 'string' ? req.body.full_name.trim() : '';
  const email = cleanEmail(req.body.email);
  const password = req.body.password;

  if (!fullName || fullName.length > 100) {
    return res.status(400).json({ error: 'Enter your name, up to 100 characters.' });
  }
  if (!isEmail(email)) {
    return res.status(400).json({ error: 'Enter a valid email address.' });
  }
  if (typeof password !== 'string' || password.length < 8 || password.length > 72) {
    return res.status(400).json({ error: 'Use a password between 8 and 72 characters.' });
  }

  try {
    const passwordHash = await bcrypt.hash(password, 10);
    const result = await db.query(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, full_name, email, role`,
      [fullName, email, passwordHash, 'citizen']
    );
    return res.status(201).json({
      message: 'Account created. You can log in now.',
      user: result.rows[0],
    });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(400).json({ error: 'An account could not be created with those details.' });
    }
    console.error(err.message);
    return res.status(500).json({ error: 'Server Error' });
  }
});

// Login checks the password and starts a session for this browser.
// The limit uses the direct client address. A proxy forwarding header is not trusted.
function clientAddress(req) {
  const remote = req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : '';
  return remote.replace(/^::ffff:/, '');
}

router.post('/login', async (req, res) => {
  const email = cleanEmail(req.body.email);
  const password = req.body.password;
  const invalid = { error: 'Email or password is not valid.' };
  const limited = { error: 'Too many login attempts. Try again later.' };
  const ip = clientAddress(req);
  const emailKey = isEmail(email) ? email : '';

  if (tooManyLoginAttempts(ip, emailKey)) {
    return res.status(429).json(limited);
  }

  if (!isEmail(email) || typeof password !== 'string') {
    recordFailedLogin(ip, '');
    return res.status(401).json(invalid);
  }

  try {
    const result = await db.query(
      'SELECT id, full_name, email, role, password_hash FROM users WHERE email = $1',
      [email]
    );
    const user = result.rows[0];
    const passwordMatches = await bcrypt.compare(password, user ? user.password_hash : dummyPasswordHash);
    if (!user || !passwordMatches) {
      recordFailedLogin(ip, email);
      return res.status(401).json(invalid);
    }

    clearFailedLoginsForEmail(email);
    return establishSession(req, res, user);
  } catch (err) {
    console.error(err.message);
    return res.status(500).json({ error: 'Server Error' });
  }
});

// The browser asks for the public client id. A secret is not used for this check.
router.get('/google/client-id', (req, res) => {
  return res.json(googleClientIdPayload(process.env.GOOGLE_CLIENT_ID));
});

// Google sign-in checks the ID token, then uses the same session as password login.
// New accounts are citizens. An existing account keeps its role and password.
router.post('/google', (req, res) => {
  return signInWithGoogle(req, res, {
    clientId: readGoogleClientId(process.env.GOOGLE_CLIENT_ID),
    verifyIdToken: verifyGoogleIdToken,
    query: (text, params) => db.query(text, params),
    tooManyLoginAttempts,
    recordFailedLogin,
    clearFailedLoginsForEmail,
    clientAddress,
    establishSession,
    hashPassword: hashUnusablePassword,
  });
});

router.post('/logout', (req, res) => {
  req.session.destroy((err) => {
    if (err) {
      return res.status(500).json({ error: 'Server Error' });
    }
    res.clearCookie('roadranker.sid');
    return res.json({ message: 'Logged out.' });
  });
});

// Returns the logged-in citizen. The password hash is never included.
router.get('/me', async (req, res) => {
  if (!req.session.userId) {
    return res.status(401).json({ error: 'You are not logged in.' });
  }

  try {
    const result = await db.query(
      'SELECT id, full_name, email, role FROM users WHERE id = $1',
      [req.session.userId]
    );
    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'You are not logged in.' });
    }
    return res.json(result.rows[0]);
  } catch (err) {
    console.error(err.message);
    return res.status(500).json({ error: 'Server Error' });
  }
});

// Status changes read the role from the database on each request.
async function requireAdmin(req, res, next) {
  if (!req.session.userId) {
    return res.status(401).json({ error: 'You are not logged in.' });
  }

  try {
    const result = await db.query(
      'SELECT role FROM users WHERE id = $1',
      [req.session.userId]
    );
    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'You are not logged in.' });
    }
    if (result.rows[0].role !== 'admin') {
      return res.status(403).json({ error: 'Admin access is required.' });
    }
    return next();
  } catch (err) {
    console.error(err.message);
    return res.status(500).json({ error: 'Server Error' });
  }
}

let cachedGoogleClient = null;
let cachedGoogleClientId = '';

async function verifyGoogleIdToken(credential, clientId) {
  if (!cachedGoogleClient || cachedGoogleClientId !== clientId) {
    cachedGoogleClient = new OAuth2Client(clientId);
    cachedGoogleClientId = clientId;
  }
  const ticket = await cachedGoogleClient.verifyIdToken({
    idToken: credential,
    audience: clientId,
  });
  const payload = ticket.getPayload();
  if (!payload) {
    throw new Error('Missing Google token payload');
  }
  return payload;
}

function establishSession(req, res, user) {
  req.session.regenerate((regenErr) => {
    if (regenErr) {
      return res.status(500).json({ error: 'Server Error' });
    }
    req.session.userId = user.id;
    req.session.save((saveErr) => {
      if (saveErr) {
        return res.status(500).json({ error: 'Server Error' });
      }
      return res.json(publicUser(user));
    });
  });
}

module.exports = router;
module.exports.requireAdmin = requireAdmin;
