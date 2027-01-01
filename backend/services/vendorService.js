const pool = require('../config/db');

/**
 * Fetch the highest-priority active vendor (lowest priority number first).
 */
async function getActivePrimaryVendor() {
  const [rows] = await pool.execute(
    `SELECT id, name, api_url, status_check_url, api_key, priority
     FROM vendors
     WHERE is_active = 1
     ORDER BY priority ASC, id ASC
     LIMIT 1`
  );
  return rows.length > 0 ? rows[0] : null;
}

/**
 * Resolve the active vendor for an operator from operator_switches
 * (primary_vendor_id -> backup_vendor_id -> highest-priority active vendor).
 */
async function getVendorForOperator(operatorCode) {
  const normalized = String(operatorCode || '').trim().toUpperCase();
  if (normalized) {
    const [switchRows] = await pool.execute(
      `SELECT primary_vendor_id, backup_vendor_id
       FROM operator_switches
       WHERE operator_code = ?
       LIMIT 1`,
      [normalized]
    );

    if (switchRows.length > 0) {
      const candidateIds = [
        switchRows[0].primary_vendor_id,
        switchRows[0].backup_vendor_id,
      ].filter((id) => id !== null && id !== undefined);

      for (const vendorId of candidateIds) {
        const [vendorRows] = await pool.execute(
          `SELECT id, name, api_url, status_check_url, api_key, priority
           FROM vendors
           WHERE id = ? AND is_active = 1
           LIMIT 1`,
          [vendorId]
        );
        if (vendorRows.length > 0) {
          return vendorRows[0];
        }
      }
    }
  }

  return getActivePrimaryVendor();
}

/**
 * If a vendor URL is configured as a bare origin (e.g. http://127.0.0.1:5001),
 * append the default endpoint path; otherwise use the URL as configured.
 */
function resolveVendorUrl(rawUrl, defaultPath) {
  try {
    const parsed = new URL(rawUrl);
    if (!parsed.pathname || parsed.pathname === '/') {
      parsed.pathname = defaultPath;
      return parsed.toString();
    }
    return rawUrl;
  } catch (_) {
    return rawUrl;
  }
}

let demoVendorInitPromise = null;
let vendorSchemaInitPromise = null;

const DEMO_VENDOR_DEFAULT_MARGINS = {
  JIO: 2.5,
  AIRTEL: 2.0,
  VI: 3.0,
  BSNL: 4.0,
};

const DEFAULT_VENDOR_OPCODES = [
  { operator_code: 'JIO', vendor_opcode: 'JIO' },
  { operator_code: 'AIRTEL', vendor_opcode: 'AIRTEL' },
  { operator_code: 'VI', vendor_opcode: 'VI' },
  { operator_code: 'BSNL', vendor_opcode: 'BSNL' },
  { operator_code: 'BSNL_SPECIAL', vendor_opcode: 'BSNL_STV' },
  { operator_code: 'TATASKY', vendor_opcode: 'TATASKY' },
  { operator_code: 'DISHTV', vendor_opcode: 'DISHTV' },
  { operator_code: 'D2H', vendor_opcode: 'D2H' },
  { operator_code: 'AIRTEL_DTH', vendor_opcode: 'AIRTEL_DTH' },
  { operator_code: 'SUN_DIRECT', vendor_opcode: 'SUN_DIRECT' },
];

async function ensureVendorConfigSchema() {
  if (vendorSchemaInitPromise) return vendorSchemaInitPromise;

  vendorSchemaInitPromise = (async () => {
    try {
      const [cols] = await pool.execute('SHOW COLUMNS FROM vendors');
      const existing = new Set(cols.map((c) => String(c.Field).toLowerCase()));

      const alterParts = [];
      if (!existing.has('vendor_type')) {
        alterParts.push("ADD COLUMN vendor_type ENUM('WebApi', 'Demo') NOT NULL DEFAULT 'WebApi' AFTER name");
      }
      if (!existing.has('login_id')) {
        alterParts.push('ADD COLUMN login_id VARCHAR(150) NULL AFTER vendor_type');
      }
      if (!existing.has('api_password')) {
        alterParts.push('ADD COLUMN api_password VARCHAR(255) NULL AFTER login_id');
      }
      if (!existing.has('api_token')) {
        alterParts.push('ADD COLUMN api_token VARCHAR(255) NULL AFTER api_password');
      }
      if (!existing.has('min_amount')) {
        alterParts.push('ADD COLUMN min_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00 AFTER api_token');
      }
      if (!existing.has('recharge_method')) {
        alterParts.push("ADD COLUMN recharge_method ENUM('GET', 'POST') NOT NULL DEFAULT 'POST' AFTER api_url");
      }
      if (!existing.has('recharge_response_type')) {
        alterParts.push("ADD COLUMN recharge_response_type ENUM('JSON', 'XML', 'TEXT') NOT NULL DEFAULT 'JSON' AFTER recharge_method");
      }
      if (!existing.has('recharge_post_params')) {
        alterParts.push('ADD COLUMN recharge_post_params TEXT NULL AFTER recharge_response_type');
      }
      if (!existing.has('status_method')) {
        alterParts.push("ADD COLUMN status_method ENUM('GET', 'POST') NOT NULL DEFAULT 'GET' AFTER status_check_url");
      }
      if (!existing.has('status_response_type')) {
        alterParts.push("ADD COLUMN status_response_type ENUM('JSON', 'XML', 'TEXT') NOT NULL DEFAULT 'JSON' AFTER status_method");
      }
      if (!existing.has('status_post_params')) {
        alterParts.push('ADD COLUMN status_post_params TEXT NULL AFTER status_response_type');
      }
      if (!existing.has('balance_method')) {
        alterParts.push("ADD COLUMN balance_method ENUM('GET', 'POST') NOT NULL DEFAULT 'GET' AFTER balance_check_url");
      }
      if (!existing.has('balance_response_type')) {
        alterParts.push("ADD COLUMN balance_response_type ENUM('JSON', 'XML', 'TEXT') NOT NULL DEFAULT 'JSON' AFTER balance_method");
      }
      if (!existing.has('balance_post_params')) {
        alterParts.push('ADD COLUMN balance_post_params TEXT NULL AFTER balance_response_type');
      }

      if (alterParts.length > 0) {
        await pool.execute(`ALTER TABLE vendors ${alterParts.join(', ')}`);
      }

      await pool.execute(`
        CREATE TABLE IF NOT EXISTS vendor_operator_codes (
          id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
          vendor_id BIGINT UNSIGNED NOT NULL,
          operator_code VARCHAR(50) NOT NULL,
          vendor_opcode VARCHAR(64) NOT NULL,
          is_active TINYINT(1) NOT NULL DEFAULT 1,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uq_voc_vendor_op (vendor_id, operator_code),
          CONSTRAINT fk_voc_vendor FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
    } catch (err) {
      vendorSchemaInitPromise = null;
      console.warn('[VendorService] ensureVendorConfigSchema warning:', err.message);
    }
  })();

  return vendorSchemaInitPromise;
}

async function seedDefaultVendorOpcodes(vendorId) {
  if (!vendorId) return;
  for (const row of DEFAULT_VENDOR_OPCODES) {
    await pool.execute(
      `INSERT IGNORE INTO vendor_operator_codes (vendor_id, operator_code, vendor_opcode, is_active)
       VALUES (?, ?, ?, 1)`,
      [vendorId, row.operator_code, row.vendor_opcode]
    );
  }
}

/**
 * Idempotently ensure a "Demo Live Vendor" row exists in `vendors`
 * pointing to `/api/v1/demo-vendor/recharge` with realistic operator margins.
 * Preserves existing admin edits/active toggle once created.
 */
async function ensureDemoLiveVendor() {
  if (demoVendorInitPromise) return demoVendorInitPromise;

  demoVendorInitPromise = (async () => {
    try {
      await ensureVendorConfigSchema();
      const port = Number(process.env.PORT) || 5000;
      const baseOrigin = `http://127.0.0.1:${port}/api/v1/demo-vendor`;

      const [existing] = await pool.execute(
        `SELECT id
         FROM vendors
         WHERE vendor_code = 'demo-vendor' OR LOWER(name) = 'demo live vendor'
         LIMIT 1`
      );

      let vendorId;
      if (existing.length > 0) {
        vendorId = existing[0].id;
      } else {
        const [ins] = await pool.execute(
          `INSERT INTO vendors (
             vendor_code, name, vendor_type, api_url, recharge_method, recharge_response_type,
             status_check_url, status_method, status_response_type,
             balance_check_url, balance_method, balance_response_type,
             priority, is_active, remark, vendor_balance, balance_inr, v_bal_inr, low_bal_alert
           )
           VALUES (?, ?, 'Demo', ?, 'POST', 'JSON', ?, 'GET', 'JSON', ?, 'GET', 'JSON', ?, 1, ?, 50000.00, 50000.00, 50000.00, 1000.00)`,
          [
            'demo-vendor',
            'Demo Live Vendor',
            `${baseOrigin}/recharge`,
            `${baseOrigin}/status`,
            `${baseOrigin}/balance`,
            5,
            'Built-in sandbox simulator: amt=100/.01 FAIL, amt=252/.02 PENDING+webhook, others SUCCESS',
          ]
        );
        vendorId = ins.insertId;
      }

      const [existingMargins] = await pool.execute(
        'SELECT operator_code FROM vendor_operator_margins WHERE vendor_id = ?',
        [vendorId]
      );
      if (existingMargins.length === 0) {
        for (const [opCode, pct] of Object.entries(DEMO_VENDOR_DEFAULT_MARGINS)) {
          await pool.execute(
            `INSERT IGNORE INTO vendor_operator_margins
             (vendor_id, operator_code, vendor_margin_percent, is_enabled)
             VALUES (?, ?, ?, 1)`,
            [vendorId, opCode, pct]
          );
        }
      }

      await seedDefaultVendorOpcodes(vendorId);
      return vendorId;
    } catch (err) {
      console.warn('[VendorService] ensureDemoLiveVendor skipped:', err.message);
      return null;
    } finally {
      demoVendorInitPromise = null;
    }
  })();

  return demoVendorInitPromise;
}

module.exports = {
  DEFAULT_VENDOR_OPCODES,
  getActivePrimaryVendor,
  getVendorForOperator,
  resolveVendorUrl,
  ensureVendorConfigSchema,
  seedDefaultVendorOpcodes,
  ensureDemoLiveVendor,
};
