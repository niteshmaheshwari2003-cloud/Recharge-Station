const pool = require('../config/db');

let userSchemaReadyPromise = null;

const DEFAULT_PACKAGES = [
  { name: 'Standard', description: 'Default standard commission slab' },
  { name: 'Retailer Basic', description: 'Retailer onboarding margin package' },
  { name: 'Silver Margin', description: 'Mid-tier retailer margin scheme' },
  { name: 'Gold Margin', description: 'High-volume partner commission package' },
  { name: 'Platinum Distributor', description: 'Distributor master slab' },
  { name: 'VIP B2B API', description: 'API Partner high-throughput scheme' },
];

function round2(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

const VALID_GST_MODES = new Set(['P2P', 'P2A', 'WITHOUT_GST']);

function normalizeUserGstMode(value, fallback = 'P2P') {
  if (value === undefined || value === null || String(value).trim() === '') {
    return fallback;
  }
  const upper = String(value).trim().toUpperCase().replace(/\s+/g, '_');
  if (upper === 'NO_GST' || upper === 'WITHOUTGST') return 'WITHOUT_GST';
  return VALID_GST_MODES.has(upper) ? upper : null;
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
      if (!existingUserCols.has('firm_name')) {
        userAlters.push('ADD COLUMN firm_name VARCHAR(150) NULL AFTER company_name');
      }
      if (!existingUserCols.has('gst_number')) {
        userAlters.push('ADD COLUMN gst_number VARCHAR(32) NULL AFTER firm_name');
      }
      if (!existingUserCols.has('gst_type_id')) {
        userAlters.push("ADD COLUMN gst_type_id VARCHAR(32) NULL DEFAULT 'ALL' AFTER gst_number");
      }
      if (!existingUserCols.has('gst_mode')) {
        userAlters.push("ADD COLUMN gst_mode VARCHAR(32) NOT NULL DEFAULT 'P2P' AFTER gst_type_id");
      }
      if (!existingUserCols.has('state_id')) {
        userAlters.push('ADD COLUMN state_id VARCHAR(64) NULL AFTER gst_type_id');
      }
      if (!existingUserCols.has('address')) {
        userAlters.push('ADD COLUMN address VARCHAR(500) NULL AFTER state_id');
      }
      if (!existingUserCols.has('pincode')) {
        userAlters.push('ADD COLUMN pincode VARCHAR(16) NULL AFTER address');
      }
      if (!existingUserCols.has('package_id')) {
        userAlters.push('ADD COLUMN package_id BIGINT UNSIGNED NULL AFTER role_id');
      }
      if (!existingUserCols.has('package_plan')) {
        userAlters.push("ADD COLUMN package_plan VARCHAR(100) NULL DEFAULT 'Standard' AFTER role");
      }
      if (!existingUserCols.has('block_amount')) {
        userAlters.push('ADD COLUMN block_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER wallet_balance');
      }
      if (!existingUserCols.has('block_amt')) {
        userAlters.push('ADD COLUMN block_amt DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER block_amount');
      }
      if (!existingUserCols.has('credit_limit')) {
        userAlters.push('ADD COLUMN credit_limit DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER block_amount');
      }
      if (!existingUserCols.has('status')) {
        userAlters.push("ADD COLUMN status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE' AFTER is_active");
      }
      if (!existingUserCols.has('is_locked')) {
        userAlters.push('ADD COLUMN is_locked TINYINT(1) NOT NULL DEFAULT 0 AFTER is_active');
      }
      if (!existingUserCols.has('is_status_check')) {
        userAlters.push('ADD COLUMN is_status_check TINYINT(1) NOT NULL DEFAULT 0 AFTER is_locked');
      }
      if (!existingUserCols.has('is_logout')) {
        userAlters.push('ADD COLUMN is_logout TINYINT(1) NOT NULL DEFAULT 0 AFTER is_status_check');
      }
      if (!existingUserCols.has('can_use_new_recharge')) {
        userAlters.push('ADD COLUMN can_use_new_recharge TINYINT(1) NOT NULL DEFAULT 0 AFTER is_logout');
      }
      const apiKeyCol = userCols.find((c) => String(c.Field).toLowerCase() === 'api_key');
      if (apiKeyCol && String(apiKeyCol.Null || '').toUpperCase() === 'NO') {
        userAlters.push('MODIFY COLUMN api_key VARCHAR(128) NULL DEFAULT NULL');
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
      if (!existingUserCols.has('vendor_id')) {
        userAlters.push('ADD COLUMN vendor_id BIGINT UNSIGNED NULL AFTER assigned_vendor_id');
      }
      if (!existingUserCols.has('h_key')) {
        userAlters.push('ADD COLUMN h_key VARCHAR(128) NULL AFTER api_key');
      }
      if (!existingUserCols.has('h_pass')) {
        userAlters.push('ADD COLUMN h_pass VARCHAR(128) NULL AFTER h_key');
      }
      if (!existingUserCols.has('recharge_callback_url')) {
        userAlters.push('ADD COLUMN recharge_callback_url VARCHAR(512) NULL AFTER h_pass');
      }
      if (!existingUserCols.has('complaint_callback_url')) {
        userAlters.push('ADD COLUMN complaint_callback_url VARCHAR(512) NULL AFTER recharge_callback_url');
      }

      if (userAlters.length > 0) {
        await pool.execute(`ALTER TABLE users ${userAlters.join(', ')}`);
      }

      await pool.execute(`
        CREATE TABLE IF NOT EXISTS packages (
          id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
          name VARCHAR(100) NOT NULL UNIQUE,
          description VARCHAR(255) NULL,
          is_active TINYINT(1) NOT NULL DEFAULT 1,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      for (const pkg of DEFAULT_PACKAGES) {
        await pool.execute(
          'INSERT IGNORE INTO packages (name, description, is_active) VALUES (?, ?, 1)',
          [pkg.name, pkg.description]
        );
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

      const [txnCols] = await pool.execute('SHOW COLUMNS FROM transactions');
      const existingTxnCols = new Set(txnCols.map((c) => String(c.Field).toLowerCase()));
      if (!existingTxnCols.has('gst_mode')) {
        await pool.execute(
          'ALTER TABLE transactions ADD COLUMN gst_mode VARCHAR(32) NULL DEFAULT NULL AFTER circle'
        );
      }
    } catch (err) {
      userSchemaReadyPromise = null;
      console.warn('[UserConfig] ensureUserConfigSchema warning:', err.message);
    }
  })();

  return userSchemaReadyPromise;
}

function formatAdminUserRecord(row) {
  const effectiveBlockAmt = round2(
    Number(row.block_amt || 0) !== 0 ? row.block_amt : row.block_amount || 0
  );
  const effectiveVendorId =
    row.vendor_id || row.assigned_vendor_id
      ? Number(row.vendor_id || row.assigned_vendor_id)
      : null;
  const effectiveHKey = row.u_h_key || row.h_key || '';
  const effectiveHPass = row.u_h_pass || row.h_pass || '';
  const effectiveRechargeCb = row.recharge_callback_url || row.callback_url || '';
  const effectiveComplaintCb =
    row.u_complaint_callback_url || row.complaint_callback_url || '';

  return {
    id: row.id,
    name: row.name,
    email: row.email || '',
    phone: row.phone || '',
    contact_no: row.phone || '',
    username: row.username || '',
    company_name: row.company_name || '',
    firm_name: row.firm_name || '',
    gst_number: row.gst_number || '',
    gst_type_id: row.gst_type_id || 'ALL',
    gst_mode: normalizeUserGstMode(row.gst_mode, 'P2P') || 'P2P',
    state_id: row.state_id || '',
    address: row.address || '',
    pincode: row.pincode || '',
    role: row.role || 'RETAILER',
    role_id: row.role_id ? Number(row.role_id) : null,
    role_name: row.role_name || row.role || 'RETAILER',
    package_id: row.package_id ? Number(row.package_id) : null,
    package_plan: row.package_name || row.package_plan || 'Standard',
    block_amount: effectiveBlockAmt,
    block_amt: effectiveBlockAmt,
    credit_limit: round2(row.credit_limit),
    status: row.status || (row.is_active ? 'ACTIVE' : 'PAUSED'),
    is_active: Boolean(row.is_active),
    kyc_status: String(row.kyc_status || 'PENDING').toUpperCase(),
    kyc_rejection_reason: row.kyc_rejection_reason || null,
    is_deleted: Boolean(row.is_deleted),
    deleted_at: row.deleted_at || null,
    is_locked: Boolean(row.is_locked),
    is_status_check: Boolean(row.is_status_check),
    is_logout: Boolean(row.is_logout),
    can_use_new_recharge:
      row.can_use_new_recharge !== undefined ? Boolean(row.can_use_new_recharge) : false,
    assigned_vendor_id: effectiveVendorId,
    vendor_id: effectiveVendorId,
    two_factor_enabled: Boolean(row.two_factor_enabled),
    email_otp_enabled: Boolean(row.email_otp_enabled),
    wallet_balance: round2(row.wallet_balance),
    api_key: row.cred_api_key || row.api_key || null,
    h_key: effectiveHKey,
    h_pass: effectiveHPass,
    allowed_ips: row.allowed_ips || row.whitelisted_ips || '',
    is_api_enabled: Boolean(row.is_api_enabled),
    callback_url: effectiveRechargeCb,
    recharge_callback_url: effectiveRechargeCb,
    complaint_callback_url: effectiveComplaintCb,
    dmt_callback_url: row.dmt_callback_url || '',
    last_used_at: row.last_used_at || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

module.exports = {
  VALID_GST_MODES,
  normalizeUserGstMode,
  ensureUserConfigSchema,
  normalizeUserRole,
  formatAdminUserRecord,
};
