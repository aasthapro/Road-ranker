const crypto = require('crypto');
const bcrypt = require('bcryptjs');

// A real cost-10 hash of a random password. It is never a user and never sent to the client.
const dummyPasswordHash = bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), 10);

module.exports = { dummyPasswordHash };
