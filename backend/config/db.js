const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'recharge_exchange',
  waitForConnections: true,
  connectionLimit: 60,
  queueLimit: 0,
  decimalNumbers: true,
});

module.exports = pool;
