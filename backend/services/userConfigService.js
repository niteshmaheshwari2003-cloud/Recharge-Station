const pool = require('../config/db');

let userSchemaReadyPromise = null;

function round2(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function normalizeUserRole(role, fallback = 'RETAILER') {
  const upper = String(role || fallback).trim().toUpperCase().replace(/[^A-Z]/g, '');
  if (upper === 'ADMIN') return 'ADMIN';
  if (upper === 'DISTRIBUTOR') return 'DISTRIBUTOR';
  if (upper === 'APIUSER') return 'APIUSER';
  if (upper === 'RETAILER' || upper === 'PARTNER' || upper === 'USER') return 'RETAILER';
  return fallback;
}

async function ensureUserConfigSchema() {
  if (userSchemaReadyPromise) return userSchemaReadyPromise;

  userSchemaReadyPromise = (async () => {
    try {
      const [userCols] = await pool.execute('SHOW COLUMNS FROM users');
      const existingUserCols = new Set(userCols.map((c) => String(c.Field).toLowerCase()));

      const userAlters = [];
      const roleCol = userCols.find((c) => String(c.Field).toLowerCase() === 'role');
      const roleType = String(roleCol?.Type || '').toLowerCase();
      if (roleType.startsWith('enum')) {
        userAlters.push("MODIFY COLUMN role VARCHAR(64) NOT NULL DEFAULT 'RETAILER'");
      }
      if (!existingUserCols.has('role_id')) {
        userAlters.push('ADD COLUMN role_id BIGINT UNSIGNED NULL AFTER role');
      }

      if (!existingUserCols.has('username')) {
        userAlters.push('ADD COLUMN username VARCHAR(100) NULL AFTER email');
      }
      if (!existingUserCols.has('package_plan')) {
        userAlters.push("ADD COLUMN package_plan VARCHAR(100) NULL DEFAULT 'Standard' AFTER role");
      }
      if (!existingUserCols.has('block_amount')) {
        userAlters.push('ADD COLUMN block_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER wallet_balance');
      }
      if (!existingUserCols.has('credit_limit')) {
        userAlters.push('ADD COLUMN credit_limit DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER block_amount');
      }
      if (!existingUserCols.has('is_locked')) {
        userAlters.push('ADD COLUMN is_locked TINYINT(1) NOT NULL DEFAULT 0 AFTER is_active');
      }
      if (!existingUserCols.has('is_deleted')) {
        userAlters.push('ADD COLUMN is_deleted TINYINT(1) NOT NULL DEFAULT 0 AFTER is_locked');
      }
      if (!existingUserCols.has('deleted_at')) {
        userAlters.push('ADD COLUMN deleted_at DATETIME NULL AFTER is_deleted');
      }
      if (!existingUserCols.has('assigned_vendor_id')) {
        userAlters.push('ADD COLUMN assigned_vendor_id BIGINT UNSIGNED NULL AFTER is_locked');
      }

      if (userAlters.length > 0) {
        await pool.execute(`ALTER TABLE users ${userAlters.join(', ')}`);
      }

      const [credCols] = await pool.execute('SHOW COLUMNS FROM api_credentials');
      const existingCredCols = new Set(credCols.map((c) => String(c.Field).toLowerCase()));

      const credAlters = [];
      if (!existingCredCols.has('h_key')) {
        credAlters.push('ADD COLUMN h_key VARCHAR(128) NULL AFTER api_key');
      }
      if (!existingCredCols.has('h_pass')) {
        credAlters.push('ADD COLUMN h_pass VARCHAR(128) NULL AFTER h_key');
      }
      if (!existingCredCols.has('allowed_ips')) {
        credAlters.push('ADD COLUMN allowed_ips TEXT NULL AFTER whitelisted_ips');
      }
      if (!existingCredCols.has('complaint_callback_url')) {
        credAlters.push('ADD COLUMN complaint_callback_url VARCHAR(512) NULL AFTER callback_url');
      }
      if (!existingCredCols.has('dmt_callback_url')) {
        credAlters.push('ADD COLUMN dmt_callback_url VARCHAR(512) NULL AFTER complaint_callback_url');
      }

      if (credAlters.length > 0) {
        await pool.execute(`ALTER TABLE api_credentials ${credAlters.join(', ')}`);
      }
    } catch (err) {
      userSchemaReadyPromise = null;
      console.warn('[UserConfig] ensureUserConfigSchema warning:', err.message);
    }
  })();

  return userSchemaReadyPromise;
}

function formatAdminUserRecord(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email || '',
    phone: row.phone || '',
    username: row.username || '',
    role: row.role || 'RETAILER',
    role_id: row.role_id ? Number(row.role_id) : null,
    role_name: row.role_name || row.role || 'RETAILER',
    package_plan: row.package_plan || 'Standard',
    block_amount: round2(row.block_amount),
    credit_limit: round2(row.credit_limit),
    is_active: Boolean(row.is_active),
    is_deleted: Boolean(row.is_deleted),
    deleted_at: row.deleted_at || null,
    is_locked: Boolean(row.is_locked),
    assigned_vendor_id: row.assigned_vendor_id ? Number(row.assigned_vendor_id) : null,
    two_factor_enabled: Boolean(row.two_factor_enabled),
    email_otp_enabled: Boolean(row.email_otp_enabled),
    wallet_balance: round2(row.wallet_balance),
    api_key: row.cred_api_key || row.api_key || '',
    h_key: row.h_key || '',
    h_pass: row.h_pass || '',
    allowed_ips: row.allowed_ips || row.whitelisted_ips || '',
    is_api_enabled: Boolean(row.is_api_enabled),
    callback_url: row.callback_url || '',
    complaint_callback_url: row.complaint_callback_url || '',
    dmt_callback_url: row.dmt_callback_url || '',
    last_used_at: row.last_used_at || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

module.exports = {
  ensureUserConfigSchema,
  normalizeUserRole,
  formatAdminUserRecord,
};
