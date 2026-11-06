const { Pool } = require('pg');

// Replace 'your_db_password' with your actual PostgreSQL password
const pool = new Pool({
  user: 'postgres',
  host: 'localhost',
  database: 'road_ranker_db',
  password: 'admin123', 
  port: 5432,
});

pool.on('connect', () => {
  console.log('Connected to PostgreSQL Database');
});

module.exports = pool;