const pool = require('../config/db');

let settingsSchemaPromise = null;

async function ensureSystemSettingsTable() {
  if (settingsSchemaPromise) return settingsSchemaPromise;

  settingsSchemaPromise = (async () => {
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS system_settings (
        setting_key VARCHAR(64) NOT NULL PRIMARY KEY,
        setting_value VARCHAR(255) NOT NULL,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.execute(
      `INSERT IGNORE INTO system_settings (setting_key, setting_value)
       VALUES ('auto_wallet_load_enabled', '0')`
    );
  })().catch((err) => {
    settingsSchemaPromise = null;
    throw err;
  });

  return settingsSchemaPromise;
}

function parseBoolSetting(val, defaultVal = false) {
  if (val === undefined || val === null) return defaultVal;
  if (typeof val === 'boolean') return val;
  const s = String(val).trim().toLowerCase();
  if (s === '1' || s === 'true' || s === 'on' || s === 'yes') return true;
  if (s === '0' || s === 'false' || s === 'off' || s === 'no') return false;
  return defaultVal;
}

async function getAutoWalletLoadEnabled(executor = pool) {
  await ensureSystemSettingsTable();
  const [rows] = await executor.execute(
    "SELECT setting_value FROM system_settings WHERE setting_key = 'auto_wallet_load_enabled' LIMIT 1"
  );
  if (rows.length === 0) return false;
  return parseBoolSetting(rows[0].setting_value, false);
}

async function setAutoWalletLoadEnabled(enabled) {
  await ensureSystemSettingsTable();
  const flag = parseBoolSetting(enabled, false);
  await pool.execute(
    `INSERT INTO system_settings (setting_key, setting_value)
     VALUES ('auto_wallet_load_enabled', ?)
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
    [flag ? '1' : '0']
  );
  return flag;
}

module.exports = {
  ensureSystemSettingsTable,
  parseBoolSetting,
  getAutoWalletLoadEnabled,
  setAutoWalletLoadEnabled,
};
