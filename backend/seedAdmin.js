const crypto = require('crypto');
const path = require('path');
const bcrypt = require('bcryptjs');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });

const pool = require('./config/db');

async function seedAdmin() {
  const name = 'System Admin';
  const email = (process.env.ADMIN_EMAIL || 'admin@example.com').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || 'Admin@123';
  const passwordHash = await bcrypt.hash(password, 10);

  const [existing] = await pool.execute(
    'SELECT id FROM users WHERE email = ? LIMIT 1',
    [email]
  );

  if (existing.length > 0) {
    await pool.execute(
      "UPDATE users SET password_hash = ?, role = 'ADMIN', is_active = 1 WHERE id = ?",
      [passwordHash, existing[0].id]
    );
    console.log(`Updated existing admin user (${email}, id=${existing[0].id})`);
  } else {
    const apiKey = `admin_${crypto.randomBytes(24).toString('hex')}`;
    const [result] = await pool.execute(
      `INSERT INTO users (name, email, password_hash, role, is_active, wallet_balance, api_key)
       VALUES (?, ?, ?, 'ADMIN', 1, 0.00, ?)`,
      [name, email, passwordHash, apiKey]
    );
    console.log(`Seeded admin user (${email}, id=${result.insertId})`);
  }

  await pool.end();
}

seedAdmin().catch((err) => {
  console.error('Failed to seed admin:', err);
  process.exit(1);
});
