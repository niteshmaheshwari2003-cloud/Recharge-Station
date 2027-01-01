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

const DEMO_VENDOR_DEFAULT_MARGINS = {
  JIO: 2.5,
  AIRTEL: 2.0,
  VI: 3.0,
  BSNL: 4.0,
};

/**
 * Idempotently ensure a "Demo Live Vendor" row exists in `vendors`
 * pointing to `/api/v1/demo-vendor/recharge` with realistic operator margins.
 * Preserves existing admin edits/active toggle once created.
 */
async function ensureDemoLiveVendor() {
  if (demoVendorInitPromise) return demoVendorInitPromise;

  demoVendorInitPromise = (async () => {
    try {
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
             vendor_code, name, api_url, status_check_url, balance_check_url,
             priority, is_active, remark, vendor_balance, balance_inr, v_bal_inr, low_bal_alert
           )
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, 50000.00, 50000.00, 50000.00, 1000.00)`,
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
  getActivePrimaryVendor,
  getVendorForOperator,
  resolveVendorUrl,
  ensureDemoLiveVendor,
};
