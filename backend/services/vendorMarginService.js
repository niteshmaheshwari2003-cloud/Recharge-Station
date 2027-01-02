const pool = require('../config/db');
const { connection } = require('../config/queue');
const {
  PLATFORM_SPREAD_PERCENT,
  parseFloatMargin,
  calculateUserMargin,
  ensureOperatorStocksSetup,
  normalizeOperator,
  normalizeCircleUpper,
  expandCircleAliases,
} = require('./stockService');
const { emitStockUpdated, emitMarginUpdated, emitAdminNavCounts } = require('./socketService');

const LIVE_OP_STATS_TTL_SECONDS = 8;
const ROLE_SPREAD_TTL_SECONDS = 60;
const LIVE_OP_CACHE_PREFIX = 'live_op_stats:';

let marginSchemaPromise = null;

function normalizeRuleCircleId(value) {
  if (value === undefined || value === null) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  const upper = trimmed.toUpperCase();
  if (upper === '0' || upper === 'ALL' || upper === 'ALL CIRCLES' || upper === 'ALL_CIRCLES') {
    return null;
  }
  return trimmed.slice(0, 80);
}

function ruleCircleMatchesQuery(ruleCircleId, requestedCircleId) {
  const normRule = normalizeRuleCircleId(ruleCircleId);
  if (!normRule) return true; // NULL / 0 / ALL = All Circles fallback always matches
  const normReq = normalizeRuleCircleId(requestedCircleId);
  if (!normReq) return true; // Dashboard / unspecified circle aggregates all matching active rules
  const aliases = expandCircleAliases(normReq).map((a) => normalizeCircleUpper(a));
  return aliases.includes(normalizeCircleUpper(normRule));
}

function isExactOrAliasCircleRule(ruleCircleId, requestedCircleId) {
  const normRule = normalizeRuleCircleId(ruleCircleId);
  const normReq = normalizeRuleCircleId(requestedCircleId);
  if (!normRule || !normReq) return false;
  const aliases = expandCircleAliases(normReq).map((a) => normalizeCircleUpper(a));
  return aliases.includes(normalizeCircleUpper(normRule));
}

function getCanonicalCircleCacheKey(circleId) {
  const norm = normalizeRuleCircleId(circleId);
  if (!norm) return 'all';
  const aliases = expandCircleAliases(norm).map((a) => normalizeCircleUpper(a));
  return aliases.slice().sort()[0] || normalizeCircleUpper(norm);
}

async function safeRedisGet(key) {
  try {
    if (!connection || connection.status !== 'ready') return null;
    return await connection.get(key);
  } catch {
    return null;
  }
}

async function safeRedisSetEx(key, ttlSeconds, value) {
  try {
    if (!connection || connection.status !== 'ready') return false;
    await connection.set(key, value, 'EX', ttlSeconds);
    return true;
  } catch {
    return false;
  }
}

/**
 * Invalidate Redis live operator margin/stock caches (including circle-keyed entries).
 * Gracefully no-ops if Redis is offline.
 */
async function invalidateLiveOpStatsCache(operatorIds = null) {
  try {
    if (!connection || connection.status !== 'ready') return;
    if (operatorIds) {
      const list = Array.isArray(operatorIds) ? operatorIds : [operatorIds];
      const ops = Array.from(
        new Set(list.map((op) => normalizeOperator(op)).filter(Boolean))
      );
      for (const op of ops) {
        const patternKeys = await connection
          .keys(`${LIVE_OP_CACHE_PREFIX}${op}*`)
          .catch(() => []);
        const keysToDel = Array.from(
          new Set([`${LIVE_OP_CACHE_PREFIX}${op}`, `${LIVE_OP_CACHE_PREFIX}${op}:all`, ...patternKeys])
        );
        if (keysToDel.length > 0) {
          await connection.del(...keysToDel);
        }
      }
      return;
    }
    const keys = await connection.keys(`${LIVE_OP_CACHE_PREFIX}*`).catch(() => []);
    if (Array.isArray(keys) && keys.length > 0) {
      await connection.del(...keys);
    }
  } catch (err) {
    console.warn('[VendorMargin] Redis cache invalidation warning:', err.message);
  }
}

async function getCachedRoleSpread(userId = null) {
  const uid = Number(userId);
  const key = Number.isInteger(uid) && uid > 0 ? `role_spread:${uid}` : 'role_spread:default';
  const cached = await safeRedisGet(key);
  if (cached !== null && cached !== undefined) {
    const parsed = Number.parseFloat(cached);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  const spread = PLATFORM_SPREAD_PERCENT;
  await safeRedisSetEx(key, ROLE_SPREAD_TTL_SECONDS, String(spread));
  return spread;
}

/**
 * Compute usable vendor balance in INR from vendor balance columns.
 */
function getVendorEffectiveBalance(row) {
  const mainBal = Math.max(
    Number(row.v_bal_inr || 0),
    Number(row.balance_inr || 0),
    Number(row.vendor_balance || 0)
  );
  const credit = Math.max(0, Number(row.credit_bal || 0));
  const minKeep = Math.max(0, Number(row.min_amount || 0));
  return {
    rawBalance: mainBal,
    usableBalance: Number((mainBal + credit - minKeep).toFixed(4)),
  };
}

/**
 * Idempotently ensure live margin tables, precision columns, and spread-protection setting exist.
 */
async function ensureVendorMarginProtectionSchema() {
  if (marginSchemaPromise) return marginSchemaPromise;

  marginSchemaPromise = (async () => {
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS vendor_live_margins (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        vendor_id BIGINT UNSIGNED NOT NULL,
        operator_code VARCHAR(32) NOT NULL,
        circle VARCHAR(80) NOT NULL DEFAULT 'ALL',
        vendor_margin DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
        user_margin DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
        is_enabled TINYINT(1) NOT NULL DEFAULT 1,
        source VARCHAR(50) NOT NULL DEFAULT 'ADMIN_MANUAL',
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uq_vlm_vendor_op_circle (vendor_id, operator_code, circle),
        INDEX idx_vlm_op_circle_margin (operator_code, circle, is_enabled, vendor_margin),
        CONSTRAINT fk_vlm_vendor FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.execute(`
      CREATE TABLE IF NOT EXISTS vendor_margin_logs (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        vendor_id BIGINT UNSIGNED NOT NULL,
        vendor_name VARCHAR(120) NULL,
        operator_code VARCHAR(32) NOT NULL,
        circle VARCHAR(80) NOT NULL DEFAULT 'ALL',
        old_margin DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
        new_margin DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
        user_margin DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
        margin_diff DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
        is_drop TINYINT(1) NOT NULL DEFAULT 0,
        is_acknowledged TINYINT(1) NOT NULL DEFAULT 0,
        source VARCHAR(50) NOT NULL DEFAULT 'ADMIN_MANUAL',
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_vml_drop_ack (is_drop, is_acknowledged, created_at),
        INDEX idx_vml_vendor_op (vendor_id, operator_code, created_at),
        CONSTRAINT fk_vml_vendor FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.execute(
      `INSERT IGNORE INTO system_settings (setting_key, setting_value)
       VALUES ('admin_block_below_spread', '0'),
              ('auto_switch_highest_margin', '1')`
    );

    await pool.execute(`
      CREATE TABLE IF NOT EXISTS user_operator_required_margins (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id BIGINT UNSIGNED NOT NULL,
        operator_code VARCHAR(50) NOT NULL,
        required_margin DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uq_uorm_user_op (user_id, operator_code),
        CONSTRAINT fk_uorm_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.execute(`
      CREATE TABLE IF NOT EXISTS user_required_margins (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id BIGINT UNSIGNED NOT NULL,
        operator_id VARCHAR(50) NOT NULL,
        margin_percent DECIMAL(6, 4) NOT NULL DEFAULT 0.0000,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        fix_margin TINYINT(1) NOT NULL DEFAULT 0,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uq_urm_user_op (user_id, operator_id),
        CONSTRAINT fk_user_req_margin_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    try {
      const [userReqCol] = await pool.execute(
        "SHOW COLUMNS FROM users LIKE 'required_margin'"
      );
      if (userReqCol.length === 0) {
        await pool.execute(
          'ALTER TABLE users ADD COLUMN required_margin DECIMAL(8, 4) NOT NULL DEFAULT 0.0000'
        );
      }
      const [txnRouteCol] = await pool.execute(
        "SHOW COLUMNS FROM transactions LIKE 'routing_decision'"
      );
      if (txnRouteCol.length === 0) {
        await pool.execute(
          'ALTER TABLE transactions ADD COLUMN routing_decision TEXT NULL'
        );
      }
    } catch (err) {
      console.warn('[VendorMargin] ALTER users/transactions warning:', err.message);
    }

    try {
      const [vomCols] = await pool.execute('SHOW COLUMNS FROM vendor_operator_margins');
      const colMap = new Map(vomCols.map((c) => [c.Field, c]));

      if (!colMap.has('operator_id')) {
        await pool.execute(
          "ALTER TABLE vendor_operator_margins ADD COLUMN operator_id VARCHAR(32) NOT NULL DEFAULT '' AFTER vendor_id"
        );
      }
      if (!colMap.has('circle_id')) {
        await pool.execute(
          'ALTER TABLE vendor_operator_margins ADD COLUMN circle_id VARCHAR(80) NULL DEFAULT NULL AFTER operator_code'
        );
      }
      if (!colMap.has('min_amount')) {
        await pool.execute(
          'ALTER TABLE vendor_operator_margins ADD COLUMN min_amount DECIMAL(12, 2) NOT NULL DEFAULT 1.00 AFTER circle_id'
        );
      }
      if (!colMap.has('max_amount')) {
        await pool.execute(
          'ALTER TABLE vendor_operator_margins ADD COLUMN max_amount DECIMAL(12, 2) NOT NULL DEFAULT 100000.00 AFTER min_amount'
        );
      }
      if (!colMap.has('vendor_margin')) {
        await pool.execute(
          'ALTER TABLE vendor_operator_margins ADD COLUMN vendor_margin DECIMAL(6, 4) NOT NULL DEFAULT 0.0000 AFTER max_amount'
        );
      }
      if (!colMap.has('stock_limit')) {
        await pool.execute(
          'ALTER TABLE vendor_operator_margins ADD COLUMN stock_limit DECIMAL(15, 2) NULL DEFAULT NULL AFTER vendor_margin_percent'
        );
      }
      let addedIsActive = false;
      if (!colMap.has('is_active')) {
        await pool.execute(
          'ALTER TABLE vendor_operator_margins ADD COLUMN is_active TINYINT(1) NOT NULL DEFAULT 1 AFTER cooldown_until'
        );
        addedIsActive = true;
      }

      const marginPctCol = colMap.get('vendor_margin_percent');
      if (
        marginPctCol &&
        !String(marginPctCol.Type || '').toLowerCase().includes('(8,4)')
      ) {
        await pool.execute(
          'ALTER TABLE vendor_operator_margins MODIFY COLUMN vendor_margin_percent DECIMAL(8, 4) NOT NULL DEFAULT 0.0000'
        );
      }

      await pool.execute(
        "UPDATE vendor_operator_margins SET operator_id = UPPER(TRIM(operator_code)) WHERE operator_id IS NULL OR TRIM(operator_id) = ''"
      );
      await pool.execute(
        'UPDATE vendor_operator_margins SET vendor_margin = LEAST(99.9999, COALESCE(vendor_margin_percent, 0)) WHERE vendor_margin = 0 AND COALESCE(vendor_margin_percent, 0) > 0'
      );
      if (addedIsActive) {
        await pool.execute(
          'UPDATE vendor_operator_margins SET is_active = COALESCE(is_enabled, 1)'
        );
      }

      const [vomIndexes] = await pool.execute('SHOW INDEX FROM vendor_operator_margins');
      const indexNames = new Set(vomIndexes.map((idx) => idx.Key_name));
      if (!indexNames.has('idx_vom_vendor')) {
        await pool.execute(
          'CREATE INDEX idx_vom_vendor ON vendor_operator_margins (vendor_id)'
        );
      }
      if (!indexNames.has('idx_vom_slab_lookup')) {
        await pool.execute(
          'CREATE INDEX idx_vom_slab_lookup ON vendor_operator_margins (vendor_id, operator_id, circle_id, min_amount, max_amount, is_active)'
        );
      }
      if (indexNames.has('uniq_vendor_operator')) {
        await pool.execute(
          'ALTER TABLE vendor_operator_margins DROP INDEX uniq_vendor_operator'
        );
      }
    } catch (err) {
      console.warn('[VendorMargin] ALTER vendor_operator_margins warning:', err.message);
    }

    // Backfill vendor_live_margins from vendor_operator_margins where missing
    await pool.execute(`
      INSERT IGNORE INTO vendor_live_margins
        (vendor_id, operator_code, circle, vendor_margin, user_margin, is_enabled, source)
      SELECT vom.vendor_id,
             UPPER(TRIM(vom.operator_code)),
             'ALL',
             COALESCE(vom.vendor_margin_percent, 0),
             GREATEST(0, ROUND(COALESCE(vom.vendor_margin_percent, 0) - 1, 4)),
             vom.is_enabled,
             'BACKFILL'
      FROM vendor_operator_margins vom
    `);
  })().catch((err) => {
    marginSchemaPromise = null;
    throw err;
  });

  return marginSchemaPromise;
}

async function getBlockBelowSpreadSetting(executor = pool) {
  await ensureVendorMarginProtectionSchema();
  const [rows] = await executor.execute(
    "SELECT setting_value FROM system_settings WHERE setting_key = 'admin_block_below_spread' LIMIT 1"
  );
  if (rows.length === 0) return false;
  const val = String(rows[0].setting_value || '').trim().toLowerCase();
  return val === '1' || val === 'true';
}

async function setBlockBelowSpreadSetting(enabled) {
  await ensureVendorMarginProtectionSchema();
  const nextVal = enabled ? '1' : '0';
  await pool.execute(
    `INSERT INTO system_settings (setting_key, setting_value)
     VALUES ('admin_block_below_spread', ?)
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
    [nextVal]
  );
  return enabled;
}

async function getAutoSwitchHighestMarginSetting(executor = pool) {
  await ensureVendorMarginProtectionSchema();
  const [rows] = await executor.execute(
    "SELECT setting_value FROM system_settings WHERE setting_key = 'auto_switch_highest_margin' LIMIT 1"
  );
  if (rows.length === 0) return true;
  const val = String(rows[0].setting_value || '').trim().toLowerCase();
  return val !== '0' && val !== 'false';
}

async function setAutoSwitchHighestMarginSetting(enabled) {
  await ensureVendorMarginProtectionSchema();
  const nextVal = enabled ? '1' : '0';
  await pool.execute(
    `INSERT INTO system_settings (setting_key, setting_value)
     VALUES ('auto_switch_highest_margin', ?)
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
    [nextVal]
  );
  return enabled;
}

async function getUnacknowledgedMarginDropCount(executor = pool) {
  await ensureVendorMarginProtectionSchema();
  const [rows] = await executor.execute(
    'SELECT COUNT(*) AS cnt FROM vendor_margin_logs WHERE is_drop = 1 AND is_acknowledged = 0'
  );
  return Number(rows[0]?.cnt || 0);
}

/**
 * Sync matching active rows in operator_stocks to the highest active enabled vendor live margin
 * so User Panel Live Stock immediately displays user_margin = MAX(0, vendor_margin - 1).
 */
async function syncLiveStockFromVendorMargins({ operatorCode, circle = 'ALL' }) {
  await ensureOperatorStocksSetup();
  await ensureVendorMarginProtectionSchema();

  const op = normalizeOperator(operatorCode);
  const rawCircle = String(circle || 'ALL').trim() || 'ALL';
  const circleUpper = normalizeCircleUpper(rawCircle);
  if (!op) return;

  const { candidates } = await getHighestMarginHealthyVendors({
    operator: op,
    circle: rawCircle,
    amount: 0,
  });
  if (candidates.length === 0) return;
  const bestMargin = Number(
    parseFloatMargin(candidates[0]?.vendor_margin ?? 0).toFixed(4)
  );

  if (circleUpper === 'ALL') {
    await pool.execute(
      `UPDATE operator_stocks
       SET margin_percent = ?
       WHERE UPPER(TRIM(operator)) = ?
         AND status = 'ACTIVE'
         AND UPPER(TRIM(circle)) = 'ALL'`,
      [bestMargin, op]
    );
  } else {
    const aliases = expandCircleAliases(rawCircle);
    const placeholders = aliases.map(() => '?').join(', ');
    await pool.execute(
      `UPDATE operator_stocks
       SET margin_percent = ?
       WHERE UPPER(TRIM(operator)) = ?
         AND status = 'ACTIVE'
         AND UPPER(TRIM(circle)) IN (${placeholders})`,
      [bestMargin, op, ...aliases]
    );
  }
}

function formatVendorMarginRuleRow(row, overrideCircle = undefined) {
  const vm = Number(
    parseFloatMargin(row.vendor_margin ?? row.vendor_margin_percent ?? 0).toFixed(4)
  );
  const um = calculateUserMargin(vm);
  const normCircle =
    overrideCircle !== undefined
      ? normalizeRuleCircleId(overrideCircle)
      : normalizeRuleCircleId(row.circle_id ?? row.circle);
  const activeFlag = Boolean(
    row.is_active !== undefined ? row.is_active : row.is_enabled
  );
  const isCoolingDown = Boolean(row.cooldown_until && new Date(row.cooldown_until) > new Date());
  const op = normalizeOperator(row.operator_id || row.operator_code);
  return {
    id: Number(row.id),
    vendor_id: Number(row.vendor_id),
    vendor_name: row.vendor_name || '',
    vendor_priority: Number(row.vendor_priority || 1),
    vendor_is_active: Boolean(row.vendor_is_active),
    operator_id: op,
    operator_code: op,
    circle_id: normCircle,
    circle: normCircle || 'ALL',
    min_amount: Number(Number.parseFloat(row.min_amount ?? 1).toFixed(2)),
    max_amount: Number(Number.parseFloat(row.max_amount ?? 100000).toFixed(2)),
    vendor_margin: vm,
    vendor_margin_percent: vm,
    user_margin: um,
    stock_limit:
      row.stock_limit !== null && row.stock_limit !== undefined && row.stock_limit !== ''
        ? Number(Number.parseFloat(row.stock_limit).toFixed(2))
        : null,
    is_below_spread: vm < PLATFORM_SPREAD_PERCENT,
    balance_inr: Number(row.balance_inr || 0),
    v_bal_inr: Number(row.v_bal_inr || 0),
    consecutive_failures: Number(row.consecutive_failures || 0),
    cooldown_until: row.cooldown_until || null,
    is_cooling_down: isCoolingDown,
    is_active: activeFlag,
    is_enabled: activeFlag,
    updated_at: row.updated_at || null,
  };
}

async function listVendorMarginRules({ operatorId = null, vendorId = null } = {}) {
  await ensureVendorMarginProtectionSchema();
  const filters = ['COALESCE(v.is_deleted, 0) = 0'];
  const params = [];
  if (operatorId) {
    filters.push("UPPER(TRIM(COALESCE(NULLIF(vom.operator_id, ''), vom.operator_code))) = ?");
    params.push(normalizeOperator(operatorId));
  }
  if (vendorId && Number.isInteger(Number(vendorId))) {
    filters.push('vom.vendor_id = ?');
    params.push(Number(vendorId));
  }

  const [rows] = await pool.execute(
    `SELECT vom.*, v.name AS vendor_name, v.priority AS vendor_priority, v.is_active AS vendor_is_active,
            v.balance_inr, v.v_bal_inr
     FROM vendor_operator_margins vom
     JOIN vendors v ON v.id = vom.vendor_id
     WHERE ${filters.join(' AND ')}
     ORDER BY COALESCE(NULLIF(vom.operator_id, ''), vom.operator_code) ASC,
              CASE WHEN vom.circle_id IS NULL THEN 0 ELSE 1 END,
              vom.circle_id ASC,
              vom.min_amount ASC,
              COALESCE(vom.vendor_margin, vom.vendor_margin_percent) DESC,
              v.priority ASC,
              vom.id ASC`,
    params
  );

  return rows.map((row) => formatVendorMarginRuleRow(row));
}

async function createVendorMarginRule({
  vendorId,
  operatorId,
  operatorCode,
  circleId = null,
  circle = null,
  minAmount = 1,
  maxAmount = 100000,
  vendorMargin = 0,
  stockLimit = null,
  isActive = true,
  source = 'ADMIN_MANUAL',
}) {
  await ensureVendorMarginProtectionSchema();

  const vid = Number(vendorId);
  const op = normalizeOperator(operatorId || operatorCode);
  if (!Number.isInteger(vid) || vid <= 0 || !op) {
    throw new Error('Valid vendor_id and operator_id are required');
  }

  const [vendorRows] = await pool.execute(
    'SELECT id, name, priority, is_active, balance_inr, v_bal_inr FROM vendors WHERE id = ? AND COALESCE(is_deleted, 0) = 0 LIMIT 1',
    [vid]
  );
  if (vendorRows.length === 0) {
    return null;
  }
  const vendor = vendorRows[0];

  const cleanCircleId = normalizeRuleCircleId(circleId !== undefined ? circleId : circle);
  const minAmt =
    minAmount !== undefined && minAmount !== null && String(minAmount).trim() !== ''
      ? Number.parseFloat(minAmount)
      : 1;
  const maxAmt =
    maxAmount !== undefined && maxAmount !== null && String(maxAmount).trim() !== ''
      ? Number.parseFloat(maxAmount)
      : 100000;
  if (!Number.isFinite(minAmt) || minAmt < 0) {
    throw new Error('min_amount must be a valid non-negative number');
  }
  if (!Number.isFinite(maxAmt) || maxAmt < minAmt) {
    throw new Error('max_amount must be >= min_amount');
  }

  const parsedMargin = Number.parseFloat(vendorMargin ?? 0);
  if (!Number.isFinite(parsedMargin) || parsedMargin < 0 || parsedMargin > 100) {
    throw new Error('vendor_margin must be between 0 and 100');
  }
  const cleanMargin = Number(parsedMargin.toFixed(4));
  const cleanUserMargin = calculateUserMargin(cleanMargin);

  let cleanStockLimit = null;
  if (stockLimit !== undefined && stockLimit !== null && String(stockLimit).trim() !== '') {
    const parsedStock = Number.parseFloat(stockLimit);
    if (!Number.isFinite(parsedStock) || parsedStock < 0) {
      throw new Error('stock_limit must be >= 0');
    }
    cleanStockLimit = Number(parsedStock.toFixed(2));
  }

  const activeInt = isActive === false || isActive === 0 || isActive === '0' ? 0 : 1;

  const [ins] = await pool.execute(
    `INSERT INTO vendor_operator_margins
       (vendor_id, operator_id, operator_code, circle_id, min_amount, max_amount, vendor_margin, vendor_margin_percent, stock_limit, is_active, is_enabled)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      vid,
      op,
      op,
      cleanCircleId,
      Number(minAmt.toFixed(2)),
      Number(maxAmt.toFixed(2)),
      cleanMargin,
      cleanMargin,
      cleanStockLimit,
      activeInt,
      activeInt,
    ]
  );

  await pool.execute(
    `INSERT INTO vendor_live_margins
       (vendor_id, operator_code, circle, vendor_margin, user_margin, is_enabled, source)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       vendor_margin = VALUES(vendor_margin),
       user_margin = VALUES(user_margin),
       is_enabled = VALUES(is_enabled),
       source = VALUES(source)`,
    [vid, op, cleanCircleId ? normalizeCircleUpper(cleanCircleId) : 'ALL', cleanMargin, cleanUserMargin, activeInt, source]
  );

  await invalidateLiveOpStatsCache(op);
  await syncLiveStockFromVendorMargins({ operatorCode: op, circle: cleanCircleId || 'ALL' }).catch(() => {});

  emitMarginUpdated({
    source,
    vendor_id: vid,
    vendor_name: vendor.name,
    operator_code: op,
    circle: cleanCircleId || 'ALL',
    vendor_margin_percent: cleanMargin,
    user_margin: cleanUserMargin,
    is_enabled: Boolean(activeInt),
  }).catch(() => {});
  emitStockUpdated({
    action: 'vendor_margin_rule_created',
    operator: op,
    circle: cleanCircleId || 'ALL',
    vendor_id: vid,
  }).catch(() => {});

  const [createdRows] = await pool.execute(
    `SELECT vom.*, v.name AS vendor_name, v.priority AS vendor_priority, v.is_active AS vendor_is_active,
            v.balance_inr, v.v_bal_inr
     FROM vendor_operator_margins vom
     JOIN vendors v ON v.id = vom.vendor_id
     WHERE vom.id = ?
     LIMIT 1`,
    [ins.insertId]
  );
  return createdRows.length > 0 ? formatVendorMarginRuleRow(createdRows[0]) : null;
}

async function updateVendorMarginRule(ruleId, payload = {}) {
  await ensureVendorMarginProtectionSchema();
  const rid = Number(ruleId);
  if (!Number.isInteger(rid) || rid <= 0) {
    throw new Error('Valid margin rule ID is required');
  }

  const [existingRows] = await pool.execute(
    `SELECT vom.*, v.name AS vendor_name, v.priority AS vendor_priority, v.is_active AS vendor_is_active,
            v.balance_inr, v.v_bal_inr
     FROM vendor_operator_margins vom
     JOIN vendors v ON v.id = vom.vendor_id
     WHERE vom.id = ?
     LIMIT 1`,
    [rid]
  );
  if (existingRows.length === 0) {
    return null;
  }
  const current = existingRows[0];
  const oldOp = normalizeOperator(current.operator_id || current.operator_code);
  const nextVendorId =
    payload.vendorId !== undefined && payload.vendorId !== null && payload.vendorId !== ''
      ? Number(payload.vendorId)
      : Number(current.vendor_id);
  const nextOp =
    payload.operatorId !== undefined || payload.operatorCode !== undefined
      ? normalizeOperator(payload.operatorId || payload.operatorCode || oldOp)
      : oldOp;

  const nextCircleId =
    payload.circleId !== undefined || payload.circle !== undefined
      ? normalizeRuleCircleId(payload.circleId !== undefined ? payload.circleId : payload.circle)
      : normalizeRuleCircleId(current.circle_id);

  const nextMinAmount =
    payload.minAmount !== undefined && payload.minAmount !== null && String(payload.minAmount).trim() !== ''
      ? Number.parseFloat(payload.minAmount)
      : Number(current.min_amount ?? 1);
  const nextMaxAmount =
    payload.maxAmount !== undefined && payload.maxAmount !== null && String(payload.maxAmount).trim() !== ''
      ? Number.parseFloat(payload.maxAmount)
      : Number(current.max_amount ?? 100000);

  if (!Number.isFinite(nextMinAmount) || nextMinAmount < 0) {
    throw new Error('min_amount must be a valid non-negative number');
  }
  if (!Number.isFinite(nextMaxAmount) || nextMaxAmount < nextMinAmount) {
    throw new Error('max_amount must be >= min_amount');
  }

  const oldMargin = Number(
    parseFloatMargin(current.vendor_margin ?? current.vendor_margin_percent ?? 0).toFixed(4)
  );
  const rawMargin = payload.vendorMargin;
  const nextMargin =
    rawMargin !== undefined && rawMargin !== null && String(rawMargin).trim() !== ''
      ? Number(Number.parseFloat(rawMargin).toFixed(4))
      : oldMargin;

  if (!Number.isFinite(nextMargin) || nextMargin < 0 || nextMargin > 100) {
    throw new Error('vendor_margin must be between 0 and 100');
  }

  let nextStockLimit =
    current.stock_limit !== null && current.stock_limit !== undefined
      ? Number(Number.parseFloat(current.stock_limit).toFixed(2))
      : null;
  if (payload.stockLimit !== undefined) {
    if (payload.stockLimit === null || String(payload.stockLimit).trim() === '') {
      nextStockLimit = null;
    } else {
      const parsedStock = Number.parseFloat(payload.stockLimit);
      if (!Number.isFinite(parsedStock) || parsedStock < 0) {
        throw new Error('stock_limit must be >= 0');
      }
      nextStockLimit = Number(parsedStock.toFixed(2));
    }
  }

  const currentActive = Boolean(
    current.is_active !== undefined ? current.is_active : current.is_enabled
  );
  const nextActive =
    payload.isActive !== undefined ? Boolean(payload.isActive) : currentActive;
  const activeInt = nextActive ? 1 : 0;
  const nextUserMargin = calculateUserMargin(nextMargin);
  const source = payload.source || 'ADMIN_MANUAL';

  await pool.execute(
    `UPDATE vendor_operator_margins
     SET vendor_id = ?, operator_id = ?, operator_code = ?, circle_id = ?,
         min_amount = ?, max_amount = ?, vendor_margin = ?, vendor_margin_percent = ?,
         stock_limit = ?, is_active = ?, is_enabled = ?
     WHERE id = ?`,
    [
      nextVendorId,
      nextOp,
      nextOp,
      nextCircleId,
      Number(nextMinAmount.toFixed(2)),
      Number(nextMaxAmount.toFixed(2)),
      nextMargin,
      nextMargin,
      nextStockLimit,
      activeInt,
      activeInt,
      rid,
    ]
  );

  await pool.execute(
    `INSERT INTO vendor_live_margins
       (vendor_id, operator_code, circle, vendor_margin, user_margin, is_enabled, source)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       vendor_margin = VALUES(vendor_margin),
       user_margin = VALUES(user_margin),
       is_enabled = VALUES(is_enabled),
       source = VALUES(source)`,
    [
      nextVendorId,
      nextOp,
      nextCircleId ? normalizeCircleUpper(nextCircleId) : 'ALL',
      nextMargin,
      nextUserMargin,
      activeInt,
      source,
    ]
  );

  let logEntry = null;
  const marginDiff = Number((nextMargin - oldMargin).toFixed(4));
  const isDrop = marginDiff < -0.0001;
  if (Math.abs(marginDiff) >= 0.0001) {
    const [ins] = await pool.execute(
      `INSERT INTO vendor_margin_logs
         (vendor_id, vendor_name, operator_code, circle, old_margin, new_margin, user_margin, margin_diff, is_drop, is_acknowledged, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      [
        nextVendorId,
        current.vendor_name || '',
        nextOp,
        nextCircleId || 'ALL',
        oldMargin,
        nextMargin,
        nextUserMargin,
        marginDiff,
        isDrop ? 1 : 0,
        source,
      ]
    );
    logEntry = {
      id: ins.insertId,
      vendor_id: nextVendorId,
      vendor_name: current.vendor_name || '',
      operator_code: nextOp,
      circle: nextCircleId || 'ALL',
      old_margin: oldMargin,
      new_margin: nextMargin,
      user_margin: nextUserMargin,
      margin_diff: marginDiff,
      is_drop: isDrop,
      is_acknowledged: false,
      source,
    };
  }

  await invalidateLiveOpStatsCache(oldOp !== nextOp ? [oldOp, nextOp] : [nextOp]);
  await syncLiveStockFromVendorMargins({ operatorCode: nextOp, circle: nextCircleId || 'ALL' }).catch(() => {});

  emitMarginUpdated({
    source,
    vendor_id: nextVendorId,
    vendor_name: current.vendor_name || '',
    operator_code: nextOp,
    circle: nextCircleId || 'ALL',
    old_margin: oldMargin,
    vendor_margin_percent: nextMargin,
    user_margin: nextUserMargin,
    is_drop: isDrop,
    is_enabled: nextActive,
  }).catch(() => {});
  emitStockUpdated({
    action: 'vendor_margin_rule_updated',
    operator: nextOp,
    circle: nextCircleId || 'ALL',
    vendor_id: nextVendorId,
    user_margin: nextUserMargin,
  }).catch(() => {});
  if (isDrop) {
    emitAdminNavCounts().catch(() => {});
  }

  const [updatedRows] = await pool.execute(
    `SELECT vom.*, v.name AS vendor_name, v.priority AS vendor_priority, v.is_active AS vendor_is_active,
            v.balance_inr, v.v_bal_inr
     FROM vendor_operator_margins vom
     JOIN vendors v ON v.id = vom.vendor_id
     WHERE vom.id = ?
     LIMIT 1`,
    [rid]
  );

  return {
    vendor_margin: updatedRows.length > 0 ? formatVendorMarginRuleRow(updatedRows[0]) : null,
    log: logEntry,
    is_drop: isDrop,
  };
}

async function deleteVendorMarginRule(ruleId) {
  await ensureVendorMarginProtectionSchema();
  const rid = Number(ruleId);
  if (!Number.isInteger(rid) || rid <= 0) {
    return null;
  }
  const [rows] = await pool.execute(
    'SELECT id, vendor_id, COALESCE(NULLIF(operator_id, ""), operator_code) AS op, circle_id FROM vendor_operator_margins WHERE id = ? LIMIT 1',
    [rid]
  );
  if (rows.length === 0) return null;
  const target = rows[0];
  await pool.execute('DELETE FROM vendor_operator_margins WHERE id = ?', [rid]);
  const op = normalizeOperator(target.op);
  await invalidateLiveOpStatsCache(op);
  emitMarginUpdated({
    action: 'vendor_margin_rule_deleted',
    operator_code: op,
    vendor_id: Number(target.vendor_id),
  }).catch(() => {});
  emitStockUpdated({
    action: 'vendor_margin_rule_deleted',
    operator: op,
    vendor_id: Number(target.vendor_id),
  }).catch(() => {});
  return { id: rid, operator_id: op, vendor_id: Number(target.vendor_id) };
}

/**
 * Update a vendor's live margin (admin manual edit or vendor API sync), recalculate user_margin,
 * log the margin change / drop alert, sync Live Stock, and emit Socket.io updates.
 * Supports optional ruleId to update a specific slab directly.
 */
async function updateVendorLiveMargin({
  ruleId = null,
  vendorId,
  operatorCode,
  circle = 'ALL',
  minAmount,
  maxAmount,
  vendorMargin,
  stockLimit,
  isEnabled,
  source = 'ADMIN_MANUAL',
  syncStock = true,
}) {
  await ensureVendorMarginProtectionSchema();

  if (ruleId && Number.isInteger(Number(ruleId)) && Number(ruleId) > 0) {
    return updateVendorMarginRule(Number(ruleId), {
      vendorId,
      operatorId: operatorCode,
      circleId: circle,
      minAmount,
      maxAmount,
      vendorMargin,
      stockLimit,
      isActive: isEnabled,
      source,
    });
  }

  const vid = Number(vendorId);
  const op = normalizeOperator(operatorCode);
  const normCircle = normalizeRuleCircleId(circle);
  const circleUpper = normCircle ? normalizeCircleUpper(normCircle) : 'ALL';

  if (!Number.isInteger(vid) || vid <= 0 || !op) {
    throw new Error('Valid vendorId and operatorCode are required');
  }

  const [vendorRows] = await pool.execute(
    'SELECT id, name, priority, is_active, balance_inr, v_bal_inr FROM vendors WHERE id = ? LIMIT 1',
    [vid]
  );
  if (vendorRows.length === 0) {
    return null;
  }
  const vendor = vendorRows[0];

  const [prevVomRows] = await pool.execute(
    `SELECT *
     FROM vendor_operator_margins
     WHERE vendor_id = ?
       AND UPPER(TRIM(COALESCE(NULLIF(operator_id, ''), operator_code))) = ?
       AND (
         (? IS NULL AND circle_id IS NULL)
         OR (? IS NOT NULL AND UPPER(TRIM(COALESCE(circle_id, ''))) = ?)
       )
     ORDER BY id ASC
     LIMIT 1`,
    [vid, op, normCircle, normCircle, circleUpper]
  );

  // Fallback to default/first slab for that vendor+operator when updating legacy All-Circles view
  let existingSlab = prevVomRows[0] || null;
  if (!existingSlab && !normCircle) {
    const [anyVomRows] = await pool.execute(
      `SELECT *
       FROM vendor_operator_margins
       WHERE vendor_id = ?
         AND UPPER(TRIM(COALESCE(NULLIF(operator_id, ''), operator_code))) = ?
       ORDER BY CASE WHEN circle_id IS NULL THEN 0 ELSE 1 END, id ASC
       LIMIT 1`,
      [vid, op]
    );
    existingSlab = anyVomRows[0] || null;
  }

  if (existingSlab) {
    return updateVendorMarginRule(existingSlab.id, {
      vendorId: vid,
      operatorId: op,
      circleId: normCircle !== null ? normCircle : normalizeRuleCircleId(existingSlab.circle_id),
      minAmount,
      maxAmount,
      vendorMargin,
      stockLimit,
      isActive: isEnabled,
      source,
    });
  }

  const created = await createVendorMarginRule({
    vendorId: vid,
    operatorId: op,
    circleId: normCircle,
    minAmount: minAmount ?? 1,
    maxAmount: maxAmount ?? 100000,
    vendorMargin: vendorMargin ?? 0,
    stockLimit: stockLimit ?? null,
    isActive: isEnabled !== undefined ? Boolean(isEnabled) : true,
    source,
  });

  if (!syncStock) {
    // Still emit done inside createVendorMarginRule
  }

  return {
    vendor_margin: created,
    log: null,
    is_drop: false,
  };
}

/**
 * Batch sync margins returned by a vendor API response.
 */
async function syncVendorMarginsFromApi({ vendorId, margins = [], source = 'VENDOR_API_SYNC' }) {
  const results = [];
  for (const item of margins) {
    if (!item || !item.operator_code) continue;
    const marginVal = item.vendor_margin ?? item.vendor_margin_percent ?? item.margin;
    if (marginVal === undefined || marginVal === null || marginVal === '') continue;
    const updated = await updateVendorLiveMargin({
      vendorId,
      operatorCode: item.operator_code,
      circle: item.circle || 'ALL',
      vendorMargin: marginVal,
      isEnabled: item.is_enabled,
      source,
    });
    if (updated) results.push(updated);
  }
  return results;
}

/**
 * Fetch all active, healthy, enabled vendor margin rules matching (operator, circle, amount)
 * and sufficient balance/stock_limit, sorted strictly by HIGHEST vendor_margin DESC,
 * circle specificity DESC, then vendor priority ASC, id ASC.
 */
async function getHighestMarginHealthyVendors({
  operator,
  circle = 'ALL',
  amount = 0,
  excludeVendorIds = [],
  executor = pool,
}) {
  await ensureVendorMarginProtectionSchema();

  const op = normalizeOperator(operator);
  const rawCircle = normalizeRuleCircleId(circle);
  const cleanAmount = Number(Number.parseFloat(amount || 0).toFixed(4));
  const excludedSet = new Set(
    (excludeVendorIds || [])
      .filter((id) => id !== null && id !== undefined)
      .map((id) => Number(id))
  );

  // Query active non-deleted vendors paired with matching vendor_operator_margins rules (multi-slab)
  const [vomRows] = await executor.execute(
    `SELECT v.*,
            vom.id AS rule_id,
            COALESCE(NULLIF(vom.operator_id, ''), vom.operator_code) AS rule_operator_id,
            vom.circle_id AS rule_circle_id,
            vom.min_amount AS rule_min_amount,
            vom.max_amount AS rule_max_amount,
            COALESCE(vom.vendor_margin, vom.vendor_margin_percent, 0) AS rule_vendor_margin,
            vom.stock_limit AS rule_stock_limit,
            COALESCE(vom.is_active, vom.is_enabled, 1) AS rule_is_active,
            vom.cooldown_until AS rule_cooldown_until
     FROM vendor_operator_margins vom
     JOIN vendors v ON v.id = vom.vendor_id
     WHERE UPPER(TRIM(COALESCE(NULLIF(vom.operator_id, ''), vom.operator_code))) = ?
       AND v.is_active = 1
       AND COALESCE(v.is_deleted, 0) = 0
     ORDER BY v.priority ASC, v.id ASC, vom.id ASC`,
    [op]
  );

  // Also load active vendors that have no vendor_operator_margins row for this operator yet (vendor_live_margins fallback)
  const vendorsWithVomRows = new Set(vomRows.map((r) => Number(r.id)));
  const [fallbackVendorRows] = await executor.execute(
    `SELECT v.*,
            vlm.vendor_margin AS fallback_live_margin,
            vlm.circle AS fallback_circle,
            vlm.is_enabled AS fallback_is_enabled
     FROM vendors v
     LEFT JOIN vendor_live_margins vlm
       ON vlm.vendor_id = v.id
      AND UPPER(TRIM(vlm.operator_code)) = ?
     WHERE v.is_active = 1
       AND COALESCE(v.is_deleted, 0) = 0
     ORDER BY v.priority ASC, v.id ASC`,
    [op]
  );

  const syntheticFallbackRows = [];
  for (const row of fallbackVendorRows) {
    if (vendorsWithVomRows.has(Number(row.id))) continue;
    syntheticFallbackRows.push({
      ...row,
      rule_id: null,
      rule_operator_id: op,
      rule_circle_id: normalizeRuleCircleId(row.fallback_circle),
      rule_min_amount: 1,
      rule_max_amount: 100000,
      rule_vendor_margin: row.fallback_live_margin ?? 0,
      rule_stock_limit: null,
      rule_is_active: row.fallback_is_enabled ?? 1,
      rule_cooldown_until: null,
    });
  }

  const allRuleRows = [...vomRows, ...syntheticFallbackRows];
  const now = new Date();

  const healthyCircleRules = allRuleRows.filter((row) => {
    if (excludedSet.has(Number(row.id))) return false;
    if (Number(row.rule_is_active) === 0) return false;
    if (row.rule_cooldown_until && new Date(row.rule_cooldown_until) > now) return false;
    if (String(row.vendor_type || '').toLowerCase() === 'defaultfailed') return false;
    if (!ruleCircleMatchesQuery(row.rule_circle_id, rawCircle)) return false;
    return true;
  });

  if (healthyCircleRules.length === 0) {
    return {
      candidates: [],
      matchedRules: [],
      insufficientBalance: false,
      outOfAmountRange: false,
      allVendorsBelowSpread: false,
    };
  }

  const amountMatchedRules =
    cleanAmount > 0
      ? healthyCircleRules.filter((row) => {
          const minAmt = Number(Number.parseFloat(row.rule_min_amount ?? 1).toFixed(2));
          const maxAmt = Number(Number.parseFloat(row.rule_max_amount ?? 100000).toFixed(2));
          return cleanAmount >= minAmt && cleanAmount <= maxAmt;
        })
      : healthyCircleRules;

  if (cleanAmount > 0 && amountMatchedRules.length === 0) {
    return {
      candidates: [],
      matchedRules: [],
      insufficientBalance: false,
      outOfAmountRange: true,
      allVendorsBelowSpread: false,
    };
  }

  const hasAnyVendorBalanceTracking = amountMatchedRules.some((row) => {
    const bal = getVendorEffectiveBalance(row);
    const hasCap = row.rule_stock_limit !== null && row.rule_stock_limit !== undefined;
    return bal.rawBalance > 0 || Number(row.credit_bal || 0) > 0 || hasCap;
  });

  const fundedRules = amountMatchedRules.filter((row) => {
    const { rawBalance, usableBalance } = getVendorEffectiveBalance(row);
    const hasConfiguredBalance = rawBalance > 0 || Number(row.credit_bal || 0) > 0;
    const hasCap = row.rule_stock_limit !== null && row.rule_stock_limit !== undefined;
    const stockLimit = hasCap ? Math.max(0, Number.parseFloat(row.rule_stock_limit)) : null;

    if (cleanAmount <= 0) {
      return true;
    }
    if (stockLimit !== null) {
      const effectiveRuleStock = hasConfiguredBalance
        ? Math.min(usableBalance, stockLimit)
        : stockLimit;
      return effectiveRuleStock >= cleanAmount;
    }
    if (hasConfiguredBalance) {
      return usableBalance >= cleanAmount;
    }
    return !hasAnyVendorBalanceTracking;
  });

  const normalizedRules = fundedRules
    .map((row) => {
      const vm = Number(parseFloatMargin(row.rule_vendor_margin).toFixed(4));
      const { rawBalance, usableBalance } = getVendorEffectiveBalance(row);
      const hasConfiguredBalance = rawBalance > 0 || Number(row.credit_bal || 0) > 0;
      const hasCap = row.rule_stock_limit !== null && row.rule_stock_limit !== undefined;
      const stockLimit = hasCap ? Number(Math.max(0, Number.parseFloat(row.rule_stock_limit)).toFixed(2)) : null;
      const ruleUsableStock =
        stockLimit !== null
          ? Number((hasConfiguredBalance ? Math.min(usableBalance, stockLimit) : stockLimit).toFixed(2))
          : Number(Math.max(0, usableBalance).toFixed(2));
      const normRuleCircle = normalizeRuleCircleId(row.rule_circle_id);
      const isCircleSpecific = isExactOrAliasCircleRule(normRuleCircle, rawCircle);

      return {
        ...row,
        id: Number(row.id),
        rule_id: row.rule_id ? Number(row.rule_id) : null,
        priority: Number(row.priority || 1),
        circle_id: normRuleCircle,
        min_amount: Number(Number.parseFloat(row.rule_min_amount ?? 1).toFixed(2)),
        max_amount: Number(Number.parseFloat(row.rule_max_amount ?? 100000).toFixed(2)),
        vendor_margin: vm,
        vendor_margin_percent: vm,
        user_margin: calculateUserMargin(vm),
        stock_limit: stockLimit,
        usable_balance: usableBalance,
        has_configured_bal: hasConfiguredBalance,
        rule_usable_stock: ruleUsableStock,
        is_circle_specific: isCircleSpecific,
      };
    })
    .sort((a, b) => {
      if (b.vendor_margin !== a.vendor_margin) return b.vendor_margin - a.vendor_margin;
      if (b.is_circle_specific !== a.is_circle_specific) return b.is_circle_specific ? 1 : -1;
      if (a.priority !== b.priority) return a.priority - b.priority;
      if (a.id !== b.id) return a.id - b.id;
      return (a.rule_id || 0) - (b.rule_id || 0);
    });

  // Deduplicate by vendor_id while preserving highest-margin matching rule per vendor
  const candidates = [];
  const seenVendorIds = new Set();
  for (const rule of normalizedRules) {
    if (seenVendorIds.has(rule.id)) continue;
    seenVendorIds.add(rule.id);
    candidates.push(rule);
  }

  return {
    candidates,
    matchedRules: normalizedRules,
    insufficientBalance: amountMatchedRules.length > 0 && normalizedRules.length === 0,
    outOfAmountRange: false,
    allVendorsBelowSpread:
      candidates.length > 0 && candidates.every((v) => v.vendor_margin < PLATFORM_SPREAD_PERCENT),
  };
}

/**
 * Resolve effective user required_margin (API parameter override > per-operator > user default 0).
 */
async function getEffectiveUserRequiredMargin({
  userId,
  operatorCode,
  overrideMinMargin = null,
  executor = pool,
}) {
  await ensureVendorMarginProtectionSchema();

  if (
    overrideMinMargin !== undefined &&
    overrideMinMargin !== null &&
    String(overrideMinMargin).trim() !== ''
  ) {
    const parsedOverride = Number.parseFloat(overrideMinMargin);
    if (!Number.isFinite(parsedOverride) || parsedOverride < 0 || parsedOverride > 100) {
      throw new Error('min_margin / req_margin must be a valid number between 0 and 100');
    }
    return {
      effectiveRequiredMargin: Number(parsedOverride.toFixed(4)),
      source: 'REQUEST_PARAM',
    };
  }

  const uid = Number(userId);
  const op = normalizeOperator(operatorCode);
  if (Number.isInteger(uid) && uid > 0 && op) {
    const [opRows] = await executor.execute(
      `SELECT required_margin
       FROM user_operator_required_margins
       WHERE user_id = ? AND UPPER(TRIM(operator_code)) = ?
       LIMIT 1`,
      [uid, op]
    );
    if (opRows.length > 0) {
      return {
        effectiveRequiredMargin: Number(parseFloatMargin(opRows[0].required_margin).toFixed(4)),
        source: 'OPERATOR_SETTING',
      };
    }
  }

  if (Number.isInteger(uid) && uid > 0) {
    const [uRows] = await executor.execute(
      'SELECT required_margin FROM users WHERE id = ? LIMIT 1',
      [uid]
    );
    if (uRows.length > 0) {
      return {
        effectiveRequiredMargin: Number(parseFloatMargin(uRows[0].required_margin).toFixed(4)),
        source: 'USER_DEFAULT',
      };
    }
  }

  return { effectiveRequiredMargin: 0, source: 'DEFAULT' };
}

const STANDARD_OPERATORS = [
  'JIO',
  'AIRTEL',
  'VI',
  'BSNL',
  'TATASKY',
  'DISHTV',
  'D2H',
  'AIRTEL_DTH',
  'SUN_DIRECT',
];

async function getHighestActiveVendorMargin(
  operatorId,
  amount = 0,
  executor = pool,
  circleId = null
) {
  const stats = await getUserLiveOperatorStats({
    userId: null,
    operatorId,
    circleId,
    amount,
    executor,
  });
  return {
    highest_vendor_margin: stats.highest_vendor_margin,
    available_stock: stats.available_stock,
    admin_status: stats.admin_status,
    best_vendor: stats.best_vendor,
  };
}

/**
 * SINGLE SOURCE OF TRUTH for a user's live operator margin, available stock, and admin status.
 * Matches Operator + Circle (exact/alias or All Circles NULL fallback) + Amount-Range + Stock Cap rules.
 * Uses Redis cache (`live_op_stats:${op}:${circleKey}`, 8s TTL) with graceful MySQL fallback.
 * Platform spread (`role_spread = 1.0%`) is subtracted ONCE here — never anywhere else on top.
 */
async function getUserLiveOperatorStats({
  userId = null,
  operatorId,
  circleId = null,
  amount = 0,
  executor = pool,
  bypassCache = false,
}) {
  await ensureVendorMarginProtectionSchema();
  await ensureOperatorStocksSetup();

  const op = normalizeOperator(operatorId);
  const normCircleId = normalizeRuleCircleId(circleId);
  const circleCacheKey = getCanonicalCircleCacheKey(normCircleId);

  if (!op) {
    return {
      operator_id: '',
      operator_name: '',
      circle_id: normCircleId,
      role_spread: PLATFORM_SPREAD_PERCENT,
      highest_vendor_margin: 0,
      available_margin: 0,
      available_stock: 0,
      admin_status: 'Down',
      is_enabled: false,
      min_amount: 10,
      max_amount: 5000,
      best_vendor: null,
      insufficient_vendor_balance: false,
      out_of_amount_range: false,
      from_cache: false,
    };
  }

  const numericAmount = Number(amount || 0);
  const roleSpread = await getCachedRoleSpread(userId);
  const cacheKey = `${LIVE_OP_CACHE_PREFIX}${op}:${circleCacheKey}`;

  // Use Redis cache when reading from default pool (skip inside active uncommitted write TX or bypassCache)
  let baseData = null;
  let fromCache = false;
  if (!bypassCache && executor === pool) {
    const cachedRaw = await safeRedisGet(cacheKey);
    if (cachedRaw) {
      try {
        const parsed = JSON.parse(cachedRaw);
        if (parsed && parsed.operator_id === op && Array.isArray(parsed.circle_vendor_margins)) {
          baseData = parsed;
          fromCache = true;
        }
      } catch {
        baseData = null;
      }
    }
  }

  if (!baseData) {
    let stockWhereSql = "UPPER(TRIM(operator)) = ? AND status = 'ACTIVE'";
    const stockParams = [op];
    if (normCircleId) {
      const aliases = expandCircleAliases(normCircleId);
      const placeholders = aliases.map(() => '?').join(', ');
      stockWhereSql += ` AND UPPER(TRIM(circle)) IN (${placeholders}, 'ALL')`;
      stockParams.push(...aliases);
    }

    const [vendorRes, [switchRows], [stockAggRows], [stockCircleRows], [vlmCircleRows]] = await Promise.all([
      getHighestMarginHealthyVendors({
        operator: op,
        circle: normCircleId || 'ALL',
        amount: 0,
        executor,
      }),
      executor
        .execute(
          'SELECT is_enabled FROM operator_switches WHERE UPPER(TRIM(operator_code)) = ? LIMIT 1',
          [op]
        )
        .catch(() => [[]]),
      executor
        .execute(
          `SELECT COALESCE(SUM(GREATEST(available_stock, 0)), 0) AS total_stock,
                  COALESCE(MAX(margin_percent), 0) AS max_stock_margin,
                  MIN(min_amount) AS min_amount,
                  MAX(max_amount) AS max_amount
           FROM operator_stocks
           WHERE ${stockWhereSql}`,
          stockParams
        )
        .catch(() => [[]]),
      executor
        .execute(
          `SELECT UPPER(TRIM(circle)) AS circle_key,
                  COALESCE(MAX(margin_percent), 0) AS max_margin
           FROM operator_stocks
           WHERE ${stockWhereSql}
           GROUP BY UPPER(TRIM(circle))`,
          stockParams
        )
        .catch(() => [[]]),
      executor
        .execute(
          `SELECT UPPER(TRIM(vlm.circle)) AS circle_key,
                  COALESCE(MAX(vlm.vendor_margin), 0) AS max_margin
           FROM vendor_live_margins vlm
           JOIN vendors v ON v.id = vlm.vendor_id
           WHERE UPPER(TRIM(vlm.operator_code)) = ?
             AND v.is_active = 1
             AND COALESCE(v.is_deleted, 0) = 0
             AND vlm.is_enabled = 1
           GROUP BY UPPER(TRIM(vlm.circle))`,
          [op]
        )
        .catch(() => [[]]),
    ]);

    const serializedRules = (vendorRes.matchedRules || []).map((r) => ({
      rule_id: r.rule_id || null,
      id: r.id,
      name: r.name,
      priority: r.priority,
      circle_id: r.circle_id || null,
      min_amount: Number(r.min_amount ?? 1),
      max_amount: Number(r.max_amount ?? 100000),
      vendor_margin: parseFloatMargin(r.vendor_margin),
      stock_limit: r.stock_limit !== null && r.stock_limit !== undefined ? Number(r.stock_limit) : null,
      usable_balance: Number(r.usable_balance || 0),
      rule_usable_stock: Number(r.rule_usable_stock || 0),
      has_configured_bal: Boolean(r.has_configured_bal),
      is_circle_specific: Boolean(r.is_circle_specific),
    }));

    const hasExplicitStockLimit = serializedRules.some((r) => r.stock_limit !== null);
    let explicitRuleStockTotal = 0;
    const unCappedVendorBals = new Map();
    for (const r of serializedRules) {
      if (r.stock_limit !== null) {
        explicitRuleStockTotal += Math.max(0, Number(r.rule_usable_stock || 0));
      } else if (!unCappedVendorBals.has(r.id)) {
        unCappedVendorBals.set(r.id, Math.max(0, Number(r.usable_balance || 0)));
      }
    }
    const distinctVendorBalance = Array.from(unCappedVendorBals.values()).reduce(
      (sum, val) => sum + val,
      0
    );

    const stockAgg = stockAggRows[0] || {};
    const totalOpStock = Number(Number(stockAgg.total_stock || 0).toFixed(2));
    const maxStockMargin = parseFloatMargin(stockAgg.max_stock_margin || 0);
    const totalVendorBalance = Number((explicitRuleStockTotal + distinctVendorBalance).toFixed(2));
    const availableStock = hasExplicitStockLimit
      ? totalVendorBalance
      : totalOpStock > 0
      ? totalOpStock
      : totalVendorBalance;

    const maxAnyVendorMargin = serializedRules.reduce(
      (max, r) => Math.max(max, parseFloatMargin(r.vendor_margin)),
      0
    );

    const ruleMinAmount =
      serializedRules.length > 0
        ? serializedRules.reduce((m, r) => Math.min(m, Number(r.min_amount ?? 1)), Infinity)
        : null;
    const ruleMaxAmount =
      serializedRules.length > 0
        ? serializedRules.reduce((m, r) => Math.max(m, Number(r.max_amount ?? 100000)), 0)
        : null;

    const isEnabled = switchRows.length > 0 ? Boolean(switchRows[0].is_enabled) : true;

    const vomByCircle = new Map();
    for (const r of serializedRules) {
      const cKey = r.circle_id ? normalizeCircleUpper(r.circle_id) : 'ALL';
      const prevMax = vomByCircle.has(cKey) ? vomByCircle.get(cKey) : 0;
      vomByCircle.set(cKey, Math.max(prevMax, parseFloatMargin(r.vendor_margin)));
    }

    const vlmByCircle = new Map();
    for (const vRow of vlmCircleRows || []) {
      const cKey = String(vRow.circle_key || 'ALL').trim().toUpperCase() || 'ALL';
      const marginVal = parseFloatMargin(vRow.max_margin);
      if (marginVal > 0) {
        vlmByCircle.set(cKey, marginVal);
      }
    }

    const stockByCircle = new Map();
    for (const sRow of stockCircleRows || []) {
      const cKey = String(sRow.circle_key || 'ALL').trim().toUpperCase() || 'ALL';
      const marginVal = parseFloatMargin(sRow.max_margin);
      if (marginVal > 0) {
        stockByCircle.set(cKey, marginVal);
      }
    }

    const vomCircleValues = Array.from(vomByCircle.values());
    const vomHasDistinctCircles =
      vomByCircle.size > 1 &&
      Math.max(...vomCircleValues) - Math.min(...vomCircleValues) > 0.0001;

    const vlmCircleValues = Array.from(vlmByCircle.values());
    const vlmHasDistinctCircles =
      vlmByCircle.size > 1 &&
      Math.max(...vlmCircleValues) - Math.min(...vlmCircleValues) > 0.0001;

    const stockCircleValues = Array.from(stockByCircle.values());
    const stockHasDistinctCircles =
      stockByCircle.size > 1 &&
      Math.max(...stockCircleValues) - Math.min(...stockCircleValues) > 0.0001;

    const rawCircleMarginPool = vomHasDistinctCircles
      ? vomCircleValues
      : vlmHasDistinctCircles
      ? vlmCircleValues
      : stockHasDistinctCircles
      ? stockCircleValues
      : vomCircleValues.length > 0
      ? vomCircleValues
      : vlmCircleValues.length > 0
      ? vlmCircleValues
      : stockCircleValues;

    baseData = {
      operator_id: op,
      operator_name: OPERATOR_DISPLAY_NAMES[op] || op,
      circle_id: normCircleId,
      rules: serializedRules,
      candidates: serializedRules,
      circle_vendor_margins: rawCircleMarginPool,
      max_any_vendor_margin: maxAnyVendorMargin,
      max_stock_margin: maxStockMargin,
      available_stock: availableStock,
      admin_status: isEnabled ? 'Active' : 'Down',
      is_enabled: isEnabled,
      min_amount:
        ruleMinAmount !== null && Number.isFinite(ruleMinAmount)
          ? Number(ruleMinAmount)
          : stockAgg.min_amount !== null && stockAgg.min_amount !== undefined
          ? Number(stockAgg.min_amount)
          : 10,
      max_amount:
        ruleMaxAmount !== null && ruleMaxAmount > 0
          ? Number(ruleMaxAmount)
          : stockAgg.max_amount !== null && stockAgg.max_amount !== undefined
          ? Number(stockAgg.max_amount)
          : 5000,
    };

    if (!bypassCache && executor === pool) {
      await safeRedisSetEx(cacheKey, LIVE_OP_STATS_TTL_SECONDS, JSON.stringify(baseData));
    }
  }

  const allRules = Array.isArray(baseData.rules) ? baseData.rules : baseData.candidates || [];
  const amountMatchedRules =
    numericAmount > 0
      ? allRules.filter((r) => {
          const minA = Number(r.min_amount ?? 1);
          const maxA = Number(r.max_amount ?? 100000);
          return numericAmount >= minA && numericAmount <= maxA;
        })
      : allRules;

  const hasAnyBalTracking = amountMatchedRules.some(
    (r) => r.has_configured_bal || r.stock_limit !== null
  );
  const fundedRulesForAmount =
    numericAmount > 0
      ? amountMatchedRules.filter((r) => {
          if (r.stock_limit !== null && r.stock_limit !== undefined) {
            return Number(r.rule_usable_stock || 0) >= numericAmount;
          }
          if (r.has_configured_bal) {
            return Number(r.usable_balance || 0) >= numericAmount;
          }
          return !hasAnyBalTracking;
        })
      : amountMatchedRules;

  const bestVendor = fundedRulesForAmount[0] || null;
  const maxFundedVendorMargin = fundedRulesForAmount.reduce(
    (max, v) => Math.max(max, parseFloatMargin(v.vendor_margin)),
    0
  );

  // When an explicit amount is given and amount-matched rules exist, strictly use their highest margin
  const highestActiveVendorMargin =
    numericAmount > 0 && amountMatchedRules.length > 0
      ? Number(maxFundedVendorMargin.toFixed(4))
      : maxFundedVendorMargin > 0
      ? Number(maxFundedVendorMargin.toFixed(4))
      : Number(parseFloatMargin(baseData.max_any_vendor_margin || baseData.max_stock_margin || 0).toFixed(4));

  const availableMargin = Math.max(
    0,
    Number((highestActiveVendorMargin - roleSpread).toFixed(4))
  );

  const circleUserMargins = (
    Array.isArray(baseData.circle_vendor_margins) && baseData.circle_vendor_margins.length > 0
      ? baseData.circle_vendor_margins
      : [highestActiveVendorMargin]
  ).map((vm) => Math.max(0, Number((parseFloatMargin(vm) - roleSpread).toFixed(4))));

  const availableMarginMin = Number(
    (circleUserMargins.length > 0 ? Math.min(...circleUserMargins) : availableMargin).toFixed(4)
  );
  const availableMarginMax = Number(
    (
      circleUserMargins.length > 0
        ? Math.max(...circleUserMargins, availableMargin)
        : availableMargin
    ).toFixed(4)
  );

  return {
    operator_id: op,
    operator_name: baseData.operator_name,
    circle_id: normCircleId,
    role_spread: roleSpread,
    highest_vendor_margin: highestActiveVendorMargin,
    available_margin: availableMargin,
    min_available_margin: availableMarginMin,
    max_available_margin: availableMarginMax,
    available_margin_min: availableMarginMin,
    available_margin_max: availableMarginMax,
    has_circle_margin_range: availableMarginMax - availableMarginMin > 0.0001,
    available_stock: Number(baseData.available_stock || 0),
    admin_status: baseData.admin_status || 'Active',
    is_enabled: Boolean(baseData.is_enabled),
    min_amount: Number(baseData.min_amount ?? 10),
    max_amount: Number(baseData.max_amount ?? 5000),
    best_vendor: bestVendor,
    insufficient_vendor_balance:
      numericAmount > 0 && amountMatchedRules.length > 0 && fundedRulesForAmount.length === 0,
    out_of_amount_range:
      numericAmount > 0 && allRules.length > 0 && amountMatchedRules.length === 0,
    from_cache: fromCache,
  };
}

/**
 * Fetch user's required margin settings + live user_margin (NEVER exposes raw vendor_margin).
 */
async function getUserRequiredMarginProfile(userId) {
  await ensureVendorMarginProtectionSchema();
  await ensureOperatorStocksSetup();

  const uid = Number(userId);
  const [[userRows], [opReqRows], [stockOpRows]] = await Promise.all([
    pool.execute('SELECT required_margin FROM users WHERE id = ? LIMIT 1', [uid]),
    pool.execute(
      `SELECT operator_code, required_margin, updated_at
       FROM user_operator_required_margins
       WHERE user_id = ?`,
      [uid]
    ),
    pool.execute(
      "SELECT DISTINCT UPPER(TRIM(operator)) AS operator_code FROM operator_stocks WHERE status = 'ACTIVE'"
    ),
  ]);

  const defaultRequiredMargin = Number(
    parseFloatMargin(userRows[0]?.required_margin || 0).toFixed(4)
  );
  const savedByOp = new Map(
    opReqRows.map((r) => [normalizeOperator(r.operator_code), r])
  );

  const allOps = Array.from(
    new Set([
      ...STANDARD_OPERATORS,
      ...savedByOp.keys(),
      ...stockOpRows.map((r) => normalizeOperator(r.operator_code)),
    ])
  );

  const statsList = await Promise.all(
    allOps.map((op) => getUserLiveOperatorStats({ userId: uid, operatorId: op }))
  );

  const operators = allOps.map((op, idx) => {
    const saved = savedByOp.get(op);
    const liveStats = statsList[idx];
    return {
      operator_code: op,
      required_margin: saved
        ? Number(parseFloatMargin(saved.required_margin).toFixed(4))
        : null,
      effective_required_margin: saved
        ? Number(parseFloatMargin(saved.required_margin).toFixed(4))
        : defaultRequiredMargin,
      live_user_margin: liveStats.available_margin,
      available_stock: liveStats.available_stock,
      admin_status: liveStats.admin_status,
      updated_at: saved?.updated_at || null,
    };
  });

  return {
    default_required_margin: defaultRequiredMargin,
    operators,
  };
}

async function updateUserRequiredMarginProfile({
  userId,
  defaultRequiredMargin,
  operators = [],
}) {
  await ensureVendorMarginProtectionSchema();
  const uid = Number(userId);

  if (
    defaultRequiredMargin !== undefined &&
    defaultRequiredMargin !== null &&
    String(defaultRequiredMargin).trim() !== ''
  ) {
    const parsedDef = Number.parseFloat(defaultRequiredMargin);
    if (!Number.isFinite(parsedDef) || parsedDef < 0 || parsedDef > 100) {
      throw new Error('default_required_margin must be between 0 and 100');
    }
    await pool.execute('UPDATE users SET required_margin = ? WHERE id = ?', [
      Number(parsedDef.toFixed(4)),
      uid,
    ]);
  }

  if (Array.isArray(operators)) {
    for (const item of operators) {
      const op = normalizeOperator(item?.operator_code);
      if (!op) continue;
      if (
        item.required_margin === null ||
        item.required_margin === undefined ||
        String(item.required_margin).trim() === ''
      ) {
        await pool.execute(
          'DELETE FROM user_operator_required_margins WHERE user_id = ? AND operator_code = ?',
          [uid, op]
        );
        continue;
      }
      const parsedOp = Number.parseFloat(item.required_margin);
      if (!Number.isFinite(parsedOp) || parsedOp < 0 || parsedOp > 100) {
        throw new Error(`required_margin for ${op} must be between 0 and 100`);
      }
      await pool.execute(
        `INSERT INTO user_operator_required_margins (user_id, operator_code, required_margin)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE required_margin = VALUES(required_margin)`,
        [uid, op, Number(parsedOp.toFixed(4))]
      );
    }
  }

  return getUserRequiredMarginProfile(uid);
}

const OPERATOR_DISPLAY_NAMES = {
  JIO: 'Reliance Jio',
  AIRTEL: 'Airtel',
  VI: 'Vi',
  BSNL: 'BSNL',
  BSNL_TT: 'BSNL Talktime',
  BSNL_STV: 'BSNL Special',
  TATASKY: 'Tata Play',
  DISHTV: 'DishTV',
  D2H: 'Videocon d2h',
  AIRTEL_DTH: 'Airtel Digital TV',
  SUN_DIRECT: 'Sun Direct',
};

/**
 * Evaluate effective required margin using exact priority:
 * Priority 1: `min_margin` / `req_margin` from incoming API request
 * Priority 2: Active rule (`is_active = 1`) from `user_required_margins` for `(user_id, operator_id)`
 * Priority 3: User's global default `required_margin` (default `0`)
 */
async function evaluateUserRequiredMarginRule({
  userId,
  operatorCode,
  overrideMinMargin = null,
  executor = pool,
}) {
  await ensureVendorMarginProtectionSchema();

  let parsedOverride = null;
  if (
    overrideMinMargin !== undefined &&
    overrideMinMargin !== null &&
    String(overrideMinMargin).trim() !== ''
  ) {
    const val = Number.parseFloat(overrideMinMargin);
    if (!Number.isFinite(val) || val < 0 || val > 100) {
      throw new Error('min_margin / req_margin must be a valid number between 0 and 100');
    }
    parsedOverride = Number(val.toFixed(4));
  }

  const uid = Number(userId);
  const op = normalizeOperator(operatorCode);

  let activeRule = null;
  if (Number.isInteger(uid) && uid > 0 && op) {
    const [urmRows] = await executor.execute(
      `SELECT id, operator_id, margin_percent, is_active, fix_margin
       FROM user_required_margins
       WHERE user_id = ? AND UPPER(TRIM(operator_id)) = ?
       LIMIT 1`,
      [uid, op]
    );
    if (urmRows.length > 0 && Number(urmRows[0].is_active) === 1) {
      activeRule = {
        ruleId: Number(urmRows[0].id),
        marginPercent: Number(parseFloatMargin(urmRows[0].margin_percent).toFixed(4)),
        fixMargin: Boolean(urmRows[0].fix_margin),
      };
    }
  }

  // Priority 1: Explicit request min_margin / req_margin
  if (parsedOverride !== null) {
    return {
      effectiveRequiredMargin: parsedOverride,
      foundActiveRule: Boolean(activeRule),
      ruleId: activeRule?.ruleId || null,
      requiredMargin: parsedOverride,
      fixMargin: Boolean(activeRule?.fixMargin),
      fixMarginPercent: activeRule ? activeRule.marginPercent : parsedOverride,
      source: 'REQUEST_PARAM',
    };
  }

  // Priority 2: Active operator rule in user_required_margins
  if (activeRule) {
    return {
      effectiveRequiredMargin: activeRule.marginPercent,
      foundActiveRule: true,
      ruleId: activeRule.ruleId,
      requiredMargin: activeRule.marginPercent,
      fixMargin: activeRule.fixMargin,
      fixMarginPercent: activeRule.marginPercent,
      source: 'USER_REQUIRED_MARGINS',
    };
  }

  // Priority 3: Legacy per-operator fallback or user's global default required_margin (0)
  const fallback = await getEffectiveUserRequiredMargin({
    userId: uid,
    operatorCode: op,
    overrideMinMargin: null,
    executor,
  });

  return {
    effectiveRequiredMargin: fallback.effectiveRequiredMargin,
    foundActiveRule: false,
    ruleId: null,
    requiredMargin: fallback.effectiveRequiredMargin,
    fixMargin: false,
    fixMarginPercent: fallback.effectiveRequiredMargin,
    source: fallback.source,
  };
}

/**
 * List operator-wise rules in `user_required_margins` joined with live operator status, stock,
 * and available user margin via shared getUserLiveOperatorStats (never exposes raw vendor_margin).
 */
async function listUserRequiredMargins(userId) {
  await ensureVendorMarginProtectionSchema();
  await ensureOperatorStocksSetup();

  const uid = Number(userId);
  const [[ruleRows], [switchRows], [stockOpRows]] = await Promise.all([
    pool.execute(
      `SELECT id, user_id, operator_id, margin_percent, is_active, fix_margin, updated_at
       FROM user_required_margins
       WHERE user_id = ?
       ORDER BY updated_at DESC, id DESC`,
      [uid]
    ),
    pool.execute('SELECT operator_code FROM operator_switches'),
    pool.execute(
      "SELECT DISTINCT UPPER(TRIM(operator)) AS operator_code FROM operator_stocks WHERE status = 'ACTIVE'"
    ),
  ]);

  const ruleOpSet = new Set(ruleRows.map((r) => normalizeOperator(r.operator_id)));
  const allOps = Array.from(
    new Set([
      ...STANDARD_OPERATORS,
      ...switchRows.map((r) => normalizeOperator(r.operator_code)),
      ...stockOpRows.map((r) => normalizeOperator(r.operator_code)),
      ...Array.from(ruleOpSet),
    ])
  ).filter(Boolean);

  const statsList = await Promise.all(
    allOps.map((op) => getUserLiveOperatorStats({ userId: uid, operatorId: op }))
  );
  const statsByOp = new Map(statsList.map((st) => [st.operator_id, st]));

  const operators = allOps.map((op) => {
    const live = statsByOp.get(op);
    return {
      operator_id: live.operator_id,
      operator_name: live.operator_name,
      admin_status: live.admin_status,
      available_stock: live.available_stock,
      available_margin: live.available_margin,
      min_available_margin: live.min_available_margin,
      max_available_margin: live.max_available_margin,
      available_margin_min: live.available_margin_min,
      available_margin_max: live.available_margin_max,
      has_circle_margin_range: live.has_circle_margin_range,
      has_rule: ruleOpSet.has(op),
    };
  });

  const rules = ruleRows.map((r) => {
    const op = normalizeOperator(r.operator_id);
    const live = statsByOp.get(op);
    return {
      id: Number(r.id),
      user_id: Number(r.user_id),
      operator_id: live.operator_id,
      operator_name: live.operator_name,
      margin_percent: Number(parseFloatMargin(r.margin_percent).toFixed(4)),
      is_active: Boolean(r.is_active),
      fix_margin: Boolean(r.fix_margin),
      admin_status: live.admin_status,
      available_stock: live.available_stock,
      available_margin: live.available_margin,
      min_available_margin: live.min_available_margin,
      max_available_margin: live.max_available_margin,
      available_margin_min: live.available_margin_min,
      available_margin_max: live.available_margin_max,
      has_circle_margin_range: live.has_circle_margin_range,
      updated_at: r.updated_at,
    };
  });

  const legacyProfile = await getUserRequiredMarginProfile(uid);

  return {
    rules,
    operators,
    default_required_margin: legacyProfile.default_required_margin,
  };
}

async function createUserRequiredMargin({
  userId,
  operatorId,
  marginPercent,
  isActive = true,
  fixMargin = false,
}) {
  await ensureVendorMarginProtectionSchema();
  const uid = Number(userId);
  const op = normalizeOperator(operatorId).slice(0, 50);
  if (!op) {
    throw new Error('Operator is required');
  }
  const parsedMargin = Number.parseFloat(marginPercent);
  if (!Number.isFinite(parsedMargin) || parsedMargin < 0 || parsedMargin > 100) {
    throw new Error('margin_percent must be between 0 and 100');
  }

  await pool.execute(
    `INSERT INTO user_required_margins (user_id, operator_id, margin_percent, is_active, fix_margin)
     VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       margin_percent = VALUES(margin_percent),
       is_active = VALUES(is_active),
       fix_margin = VALUES(fix_margin)`,
    [uid, op, Number(parsedMargin.toFixed(4)), isActive ? 1 : 0, fixMargin ? 1 : 0]
  );

  const list = await listUserRequiredMargins(uid);
  const rule = list.rules.find((r) => r.operator_id === op) || null;
  return { rule, ...list };
}

async function updateUserRequiredMargin({
  userId,
  ruleId,
  operatorId,
  marginPercent,
  isActive,
  fixMargin,
}) {
  await ensureVendorMarginProtectionSchema();
  const uid = Number(userId);
  const rid = Number(ruleId);
  if (!Number.isInteger(rid) || rid <= 0) {
    return null;
  }

  const [existingRows] = await pool.execute(
    'SELECT * FROM user_required_margins WHERE id = ? AND user_id = ? LIMIT 1',
    [rid, uid]
  );
  if (existingRows.length === 0) {
    return null;
  }
  const current = existingRows[0];

  const nextOp =
    operatorId !== undefined && String(operatorId).trim() !== ''
      ? normalizeOperator(operatorId).slice(0, 50)
      : current.operator_id;

  let nextMargin = Number(parseFloatMargin(current.margin_percent).toFixed(4));
  if (marginPercent !== undefined && marginPercent !== null && String(marginPercent).trim() !== '') {
    const parsed = Number.parseFloat(marginPercent);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      throw new Error('margin_percent must be between 0 and 100');
    }
    nextMargin = Number(parsed.toFixed(4));
  }

  const nextActive =
    isActive !== undefined ? Boolean(isActive) : Boolean(current.is_active);
  const nextFix =
    fixMargin !== undefined ? Boolean(fixMargin) : Boolean(current.fix_margin);

  await pool.execute(
    `UPDATE user_required_margins
     SET operator_id = ?, margin_percent = ?, is_active = ?, fix_margin = ?
     WHERE id = ? AND user_id = ?`,
    [nextOp, nextMargin, nextActive ? 1 : 0, nextFix ? 1 : 0, rid, uid]
  );

  const list = await listUserRequiredMargins(uid);
  const rule = list.rules.find((r) => r.id === rid) || null;
  return { rule, ...list };
}

async function deleteUserRequiredMargin({ userId, ruleId }) {
  await ensureVendorMarginProtectionSchema();
  const uid = Number(userId);
  const rid = Number(ruleId);
  if (!Number.isInteger(rid) || rid <= 0) {
    return false;
  }
  const [res] = await pool.execute(
    'DELETE FROM user_required_margins WHERE id = ? AND user_id = ?',
    [rid, uid]
  );
  return res.affectedRows > 0;
}

module.exports = {
  normalizeRuleCircleId,
  ruleCircleMatchesQuery,
  formatVendorMarginRuleRow,
  listVendorMarginRules,
  createVendorMarginRule,
  updateVendorMarginRule,
  deleteVendorMarginRule,
  getVendorEffectiveBalance,
  ensureVendorMarginProtectionSchema,
  getBlockBelowSpreadSetting,
  setBlockBelowSpreadSetting,
  getAutoSwitchHighestMarginSetting,
  setAutoSwitchHighestMarginSetting,
  getUnacknowledgedMarginDropCount,
  syncLiveStockFromVendorMargins,
  updateVendorLiveMargin,
  syncVendorMarginsFromApi,
  getHighestMarginHealthyVendors,
  getHighestActiveVendorMargin,
  invalidateLiveOpStatsCache,
  getUserLiveOperatorStats,
  getEffectiveUserRequiredMargin,
  evaluateUserRequiredMarginRule,
  getUserRequiredMarginProfile,
  updateUserRequiredMarginProfile,
  listUserRequiredMargins,
  createUserRequiredMargin,
  updateUserRequiredMargin,
  deleteUserRequiredMargin,
};
