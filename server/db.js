const { Pool } = require('pg');

// Read from server/.env. The password is not stored in this file.
// Start the server with "npm start" so Node loads that file.
const requiredSettings = ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'];
const missingSettings = requiredSettings.filter((name) => !process.env[name]);

if (missingSettings.length > 0) {
  console.error('Missing database settings: ' + missingSettings.join(', ') + '.');
  console.error('From the server folder, start the app with: npm start');
  process.exit(1);
}

const pool = new Pool({
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT),
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
  database: process.env.PGDATABASE,
});

pool.on('connect', () => {
  console.log('Connected to PostgreSQL Database');
});

module.exports = pool;
