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

module.exports = {
  getActivePrimaryVendor,
  getVendorForOperator,
  resolveVendorUrl,
};
