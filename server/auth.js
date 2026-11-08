const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('./db');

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

// Emails listed in server/.env. Compared after trimming and lowercasing.
function designatedAdminEmails() {
  return String(process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((value) => cleanEmail(value))
    .filter(Boolean);
}

function roleForEmail(email) {
  return designatedAdminEmails().includes(email) ? 'admin' : 'citizen';
}

function publicUser(user) {
  return {
    id: user.id,
    full_name: user.full_name,
    email: user.email,
    role: user.role,
  };
}

// Register stores a new citizen. It does not log them in.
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
      [fullName, email, passwordHash, roleForEmail(email)]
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
router.post('/login', async (req, res) => {
  const email = cleanEmail(req.body.email);
  const password = req.body.password;
  const invalid = { error: 'Email or password is not valid.' };

  if (!isEmail(email) || typeof password !== 'string') {
    return res.status(401).json(invalid);
  }

  try {
    const result = await db.query(
      'SELECT id, full_name, email, role, password_hash FROM users WHERE email = $1',
      [email]
    );
    const user = result.rows[0];
    const passwordMatches = user ? await bcrypt.compare(password, user.password_hash) : false;
    if (!user || !passwordMatches) {
      return res.status(401).json(invalid);
    }

    if (roleForEmail(email) === 'admin' && user.role !== 'admin') {
      await db.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [user.id]);
      user.role = 'admin';
    }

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
  } catch (err) {
    console.error(err.message);
    return res.status(500).json({ error: 'Server Error' });
  }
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

module.exports = router;
module.exports.requireAdmin = requireAdmin;
