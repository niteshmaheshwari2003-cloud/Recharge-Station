const pool = require('../config/db');

/**
 * Fetch the highest-priority active vendor (lowest priority number first).
 */
async function getActivePrimaryVendor() {
  const [rows] = await pool.execute(
    `SELECT id, name, api_url, status_check_url, api_key, priority
     FROM vendors
     WHERE is_active = 1 AND COALESCE(is_deleted, 0) = 0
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
           WHERE id = ? AND is_active = 1 AND COALESCE(is_deleted, 0) = 0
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

const VENDOR_URL_TYPES = [
  'RechargeRequest',
  'BalanceCheck',
  'StatusCheck',
  'CallBack',
  'Validation',
  'ComplainRequest',
  'ComplainStatus',
  'Complaint Callback',
];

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
      const vendorTypeCol = cols.find((c) => String(c.Field).toLowerCase() === 'vendor_type');
      const vtType = String(vendorTypeCol?.Type || '').toLowerCase();
      if (!existing.has('vendor_type')) {
        alterParts.push("ADD COLUMN vendor_type VARCHAR(32) NOT NULL DEFAULT 'WebApi' AFTER name");
      } else if (vtType.startsWith('enum')) {
        alterParts.push("MODIFY COLUMN vendor_type VARCHAR(32) NOT NULL DEFAULT 'WebApi'");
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
      if (!existing.has('check_count')) {
        alterParts.push('ADD COLUMN check_count INT NOT NULL DEFAULT 0 AFTER min_amount');
      }
      if (!existing.has('callback_delay')) {
        alterParts.push('ADD COLUMN callback_delay INT NOT NULL DEFAULT 0 AFTER check_count');
      }
      if (!existing.has('resend_count')) {
        alterParts.push('ADD COLUMN resend_count INT NOT NULL DEFAULT 0 AFTER callback_delay');
      }
      if (!existing.has('req_gap')) {
        alterParts.push('ADD COLUMN req_gap INT NOT NULL DEFAULT 0 AFTER resend_count');
      }
      if (!existing.has('contact_person')) {
        alterParts.push('ADD COLUMN contact_person VARCHAR(150) NULL AFTER req_gap');
      }
      if (!existing.has('contact_no')) {
        alterParts.push('ADD COLUMN contact_no VARCHAR(32) NULL AFTER contact_person');
      }
      if (!existing.has('email_id')) {
        alterParts.push('ADD COLUMN email_id VARCHAR(255) NULL AFTER contact_no');
      }
      if (!existing.has('full_address')) {
        alterParts.push('ADD COLUMN full_address TEXT NULL AFTER email_id');
      }
      if (!existing.has('request_date')) {
        alterParts.push('ADD COLUMN request_date VARCHAR(64) NULL AFTER full_address');
      }
      const rRespCol = cols.find((c) => String(c.Field).toLowerCase() === 'recharge_response_type');
      if (!existing.has('recharge_method')) {
        alterParts.push("ADD COLUMN recharge_method VARCHAR(10) NOT NULL DEFAULT 'POST' AFTER api_url");
      }
      if (!existing.has('recharge_response_type')) {
        alterParts.push("ADD COLUMN recharge_response_type VARCHAR(64) NOT NULL DEFAULT 'JSON' AFTER recharge_method");
      } else if (String(rRespCol?.Type || '').toLowerCase().startsWith('enum')) {
        alterParts.push("MODIFY COLUMN recharge_response_type VARCHAR(64) NOT NULL DEFAULT 'JSON'");
      }
      if (!existing.has('recharge_post_params')) {
        alterParts.push('ADD COLUMN recharge_post_params TEXT NULL AFTER recharge_response_type');
      }
      const sRespCol = cols.find((c) => String(c.Field).toLowerCase() === 'status_response_type');
      if (!existing.has('status_method')) {
        alterParts.push("ADD COLUMN status_method VARCHAR(10) NOT NULL DEFAULT 'GET' AFTER status_check_url");
      }
      if (!existing.has('status_response_type')) {
        alterParts.push("ADD COLUMN status_response_type VARCHAR(64) NOT NULL DEFAULT 'JSON' AFTER status_method");
      } else if (String(sRespCol?.Type || '').toLowerCase().startsWith('enum')) {
        alterParts.push("MODIFY COLUMN status_response_type VARCHAR(64) NOT NULL DEFAULT 'JSON'");
      }
      if (!existing.has('status_post_params')) {
        alterParts.push('ADD COLUMN status_post_params TEXT NULL AFTER status_response_type');
      }
      const bRespCol = cols.find((c) => String(c.Field).toLowerCase() === 'balance_response_type');
      if (!existing.has('balance_method')) {
        alterParts.push("ADD COLUMN balance_method VARCHAR(10) NOT NULL DEFAULT 'GET' AFTER balance_check_url");
      }
      if (!existing.has('balance_response_type')) {
        alterParts.push("ADD COLUMN balance_response_type VARCHAR(64) NOT NULL DEFAULT 'JSON' AFTER balance_method");
      } else if (String(bRespCol?.Type || '').toLowerCase().startsWith('enum')) {
        alterParts.push("MODIFY COLUMN balance_response_type VARCHAR(64) NOT NULL DEFAULT 'JSON'");
      }
      if (!existing.has('balance_post_params')) {
        alterParts.push('ADD COLUMN balance_post_params TEXT NULL AFTER balance_response_type');
      }
      if (!existing.has('is_deleted')) {
        alterParts.push('ADD COLUMN is_deleted TINYINT(1) NOT NULL DEFAULT 0 AFTER is_active');
      }
      if (!existing.has('deleted_at')) {
        alterParts.push('ADD COLUMN deleted_at DATETIME NULL AFTER is_deleted');
      }

      if (alterParts.length > 0) {
        await pool.execute(`ALTER TABLE vendors ${alterParts.join(', ')}`);
      }

      await pool.execute(`
        CREATE TABLE IF NOT EXISTS vendor_urls (
          id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
          vendor_id BIGINT UNSIGNED NOT NULL,
          url_type VARCHAR(64) NOT NULL,
          url TEXT NULL,
          method VARCHAR(10) NOT NULL DEFAULT 'GET',
          response_type VARCHAR(64) NOT NULL DEFAULT 'JSON (application/json)',
          post_parameter TEXT NULL,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uq_vendor_url_type (vendor_id, url_type),
          CONSTRAINT fk_vendor_urls_vendor FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      await pool.execute(`
        CREATE TABLE IF NOT EXISTS vendor_operator_codes (
          id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
          vendor_id BIGINT UNSIGNED NOT NULL,
          operator_code VARCHAR(50) NOT NULL,
          vendor_opcode VARCHAR(64) NOT NULL,
          extra_url VARCHAR(512) NULL,
          extra_data TEXT NULL,
          is_active TINYINT(1) NOT NULL DEFAULT 1,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uq_voc_vendor_op (vendor_id, operator_code),
          CONSTRAINT fk_voc_vendor FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      const [vocCols] = await pool.execute('SHOW COLUMNS FROM vendor_operator_codes');
      const vocExisting = new Set(vocCols.map((c) => String(c.Field).toLowerCase()));
      const vocAlters = [];
      if (!vocExisting.has('extra_url')) vocAlters.push('ADD COLUMN extra_url VARCHAR(512) NULL AFTER vendor_opcode');
      if (!vocExisting.has('extra_data')) vocAlters.push('ADD COLUMN extra_data TEXT NULL AFTER extra_url');
      if (vocAlters.length > 0) {
        await pool.execute(`ALTER TABLE vendor_operator_codes ${vocAlters.join(', ')}`);
      }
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
            `INSERT INTO vendor_operator_margins
             (vendor_id, operator_id, operator_code, circle_id, min_amount, max_amount, vendor_margin, vendor_margin_percent, is_active, is_enabled)
             VALUES (?, ?, ?, NULL, 1.00, 100000.00, ?, ?, 1, 1)`,
            [vendorId, opCode, opCode, pct, pct]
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

function buildDefaultVendorUrls(vendor = {}) {
  const vendorIdPart = vendor?.id ? String(vendor.id) : '<id>';
  const callbackDefault = vendor?.id
    ? `/api/webhooks/vendor/${vendorIdPart}`
    : '/api/webhooks/vendor/<id>';
  const complaintCallbackDefault = vendor?.id
    ? `/api/webhooks/vendor/${vendorIdPart}/complaint`
    : '/api/webhooks/vendor/<id>/complaint';

  return [
    {
      id: 1,
      url_type: 'RechargeRequest',
      url: vendor.api_url || '',
      method: vendor.recharge_method || 'POST',
      response_type: vendor.recharge_response_type || 'JSON (application/json)',
      post_parameter: vendor.recharge_post_params || '',
    },
    {
      id: 2,
      url_type: 'BalanceCheck',
      url: vendor.balance_check_url || '',
      method: vendor.balance_method || 'GET',
      response_type: vendor.balance_response_type || 'JSON (application/json)',
      post_parameter: vendor.balance_post_params || '',
    },
    {
      id: 3,
      url_type: 'StatusCheck',
      url: vendor.status_check_url || '',
      method: vendor.status_method || 'GET',
      response_type: vendor.status_response_type || 'JSON (application/json)',
      post_parameter: vendor.status_post_params || '',
    },
    {
      id: 4,
      url_type: 'CallBack',
      url: callbackDefault,
      method: 'GET',
      response_type: 'JSON (application/json)',
      post_parameter: '',
    },
    {
      id: 5,
      url_type: 'Validation',
      url: '',
      method: 'GET',
      response_type: 'JSON (application/json)',
      post_parameter: '',
    },
    {
      id: 6,
      url_type: 'ComplainRequest',
      url: vendor.complaint_api_url || '',
      method: 'GET',
      response_type: 'JSON (application/json)',
      post_parameter: '',
    },
    {
      id: 7,
      url_type: 'ComplainStatus',
      url: '',
      method: 'GET',
      response_type: 'JSON (application/json)',
      post_parameter: '',
    },
    {
      id: 8,
      url_type: 'Complaint Callback',
      url: complaintCallbackDefault,
      method: 'GET',
      response_type: 'JSON (application/json)',
      post_parameter: '',
    },
  ];
}

function normalizeVendorUrlsPayload(rawUrls, fallbackVendor = {}) {
  const defaults = buildDefaultVendorUrls(fallbackVendor);
  const incomingMap = new Map();

  if (Array.isArray(rawUrls)) {
    for (const item of rawUrls) {
      const key = String(item?.url_type || '').trim();
      if (key) incomingMap.set(key.toLowerCase(), item);
    }
  } else if (rawUrls && typeof rawUrls === 'object') {
    for (const [key, item] of Object.entries(rawUrls)) {
      incomingMap.set(String(key).trim().toLowerCase(), item);
    }
  }

  return defaults.map((def, idx) => {
    const match = incomingMap.get(def.url_type.toLowerCase());
    if (!match) return { ...def, id: idx + 1 };
    const methodUpper = String(match.method || def.method || 'GET').trim().toUpperCase();
    return {
      id: idx + 1,
      url_type: def.url_type,
      url: typeof match.url === 'string' ? match.url.trim() : def.url,
      method: methodUpper === 'POST' ? 'POST' : 'GET',
      response_type:
        typeof match.response_type === 'string' && match.response_type.trim() !== ''
          ? match.response_type.trim().slice(0, 64)
          : def.response_type,
      post_parameter:
        typeof (match.post_parameter ?? match.post_params) === 'string'
          ? String(match.post_parameter ?? match.post_params).trim()
          : def.post_parameter,
    };
  });
}

async function upsertVendorUrlsInTx(conn, vendorId, normalizedUrls) {
  for (const row of normalizedUrls) {
    await conn.execute(
      `INSERT INTO vendor_urls (vendor_id, url_type, url, method, response_type, post_parameter)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         url = VALUES(url),
         method = VALUES(method),
         response_type = VALUES(response_type),
         post_parameter = VALUES(post_parameter)`,
      [
        vendorId,
        row.url_type,
        row.url || null,
        row.method || 'GET',
        row.response_type || 'JSON (application/json)',
        row.post_parameter || null,
      ]
    );
  }
}

async function getVendorUrlsForVendor(vendor, queryable = pool) {
  const defaults = buildDefaultVendorUrls(vendor);
  if (!vendor?.id) return defaults;
  try {
    const [rows] = await queryable.execute(
      'SELECT url_type, url, method, response_type, post_parameter FROM vendor_urls WHERE vendor_id = ?',
      [vendor.id]
    );
    const byType = new Map(rows.map((r) => [String(r.url_type).trim().toLowerCase(), r]));
    return defaults.map((def, idx) => {
      const saved = byType.get(def.url_type.toLowerCase());
      if (!saved) return { ...def, id: idx + 1 };
      return {
        id: idx + 1,
        url_type: def.url_type,
        url: saved.url !== null && saved.url !== undefined ? saved.url : def.url,
        method: saved.method || def.method,
        response_type: saved.response_type || def.response_type,
        post_parameter:
          saved.post_parameter !== null && saved.post_parameter !== undefined
            ? saved.post_parameter
            : def.post_parameter,
      };
    });
  } catch {
    return defaults;
  }
}

async function getVendorUrlRow(vendor, urlType, queryable = pool) {
  const rows = await getVendorUrlsForVendor(vendor, queryable);
  return rows.find((r) => r.url_type.toLowerCase() === String(urlType || '').toLowerCase()) || null;
}

module.exports = {
  VENDOR_URL_TYPES,
  DEFAULT_VENDOR_OPCODES,
  getActivePrimaryVendor,
  getVendorForOperator,
  resolveVendorUrl,
  ensureVendorConfigSchema,
  seedDefaultVendorOpcodes,
  ensureDemoLiveVendor,
  buildDefaultVendorUrls,
  normalizeVendorUrlsPayload,
  upsertVendorUrlsInTx,
  getVendorUrlsForVendor,
  getVendorUrlRow,
};
