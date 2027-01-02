const pool = require('../config/db');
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

let marginSchemaPromise = null;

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
      const [vomColRows] = await pool.execute(
        "SHOW COLUMNS FROM vendor_operator_margins LIKE 'vendor_margin_percent'"
      );
      if (
        vomColRows.length > 0 &&
        !String(vomColRows[0].Type || '').toLowerCase().includes('(8,4)')
      ) {
        await pool.execute(
          'ALTER TABLE vendor_operator_margins MODIFY COLUMN vendor_margin_percent DECIMAL(8, 4) NOT NULL DEFAULT 0.0000'
        );
      }
    } catch (err) {
      console.warn('[VendorMargin] ALTER vendor_margin_percent warning:', err.message);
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
    amount: 1,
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

/**
 * Update a vendor's live margin (admin manual edit or vendor API sync), recalculate user_margin,
 * log the margin change / drop alert, sync Live Stock, and emit Socket.io updates.
 */
async function updateVendorLiveMargin({
  vendorId,
  operatorCode,
  circle = 'ALL',
  vendorMargin,
  isEnabled,
  source = 'ADMIN_MANUAL',
  syncStock = true,
}) {
  await ensureVendorMarginProtectionSchema();

  const vid = Number(vendorId);
  const op = normalizeOperator(operatorCode);
  const cleanCircle = String(circle || 'ALL').trim().slice(0, 80) || 'ALL';
  const circleUpper = normalizeCircleUpper(cleanCircle);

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

  const [prevLiveRows] = await pool.execute(
    `SELECT vendor_margin, is_enabled
     FROM vendor_live_margins
     WHERE vendor_id = ? AND UPPER(TRIM(operator_code)) = ? AND UPPER(TRIM(circle)) = ?
     LIMIT 1`,
    [vid, op, circleUpper]
  );
  const [prevVomRows] = await pool.execute(
    `SELECT vendor_margin_percent, is_enabled, consecutive_failures, cooldown_until, updated_at
     FROM vendor_operator_margins
     WHERE vendor_id = ? AND UPPER(TRIM(operator_code)) = ?
     LIMIT 1`,
    [vid, op]
  );

  const hadExistingRecord = prevLiveRows.length > 0 || prevVomRows.length > 0;
  const oldMargin = Number(
    parseFloatMargin(
      prevLiveRows[0]?.vendor_margin ?? prevVomRows[0]?.vendor_margin_percent ?? 0
    ).toFixed(4)
  );

  const parsedNextMargin =
    vendorMargin !== undefined && vendorMargin !== null && vendorMargin !== ''
      ? Number.parseFloat(vendorMargin)
      : oldMargin;

  if (!Number.isFinite(parsedNextMargin) || parsedNextMargin < 0 || parsedNextMargin > 100) {
    throw new Error('vendor_margin_percent must be between 0 and 100');
  }

  const nextMargin = Number(parsedNextMargin.toFixed(4));
  const nextUserMargin = calculateUserMargin(nextMargin);
  const currentEnabled = Boolean(
    prevLiveRows[0]?.is_enabled ?? prevVomRows[0]?.is_enabled ?? true
  );
  const nextEnabled = isEnabled !== undefined ? Boolean(isEnabled) : currentEnabled;

  await pool.execute(
    `INSERT INTO vendor_live_margins
       (vendor_id, operator_code, circle, vendor_margin, user_margin, is_enabled, source)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       vendor_margin = VALUES(vendor_margin),
       user_margin = VALUES(user_margin),
       is_enabled = VALUES(is_enabled),
       source = VALUES(source)`,
    [vid, op, circleUpper, nextMargin, nextUserMargin, nextEnabled ? 1 : 0, source]
  );

  if (circleUpper === 'ALL' || prevVomRows.length === 0) {
    await pool.execute(
      `INSERT INTO vendor_operator_margins
         (vendor_id, operator_code, vendor_margin_percent, is_enabled)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         vendor_margin_percent = VALUES(vendor_margin_percent),
         is_enabled = VALUES(is_enabled)`,
      [vid, op, nextMargin, nextEnabled ? 1 : 0]
    );
  }

  let logEntry = null;
  const marginDiff = Number((nextMargin - oldMargin).toFixed(4));
  const isDrop = marginDiff < -0.0001;

  if (hadExistingRecord && Math.abs(marginDiff) >= 0.0001) {
    const [ins] = await pool.execute(
      `INSERT INTO vendor_margin_logs
         (vendor_id, vendor_name, operator_code, circle, old_margin, new_margin, user_margin, margin_diff, is_drop, is_acknowledged, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        vid,
        vendor.name,
        op,
        circleUpper,
        oldMargin,
        nextMargin,
        nextUserMargin,
        marginDiff,
        isDrop ? 1 : 0,
        0,
        source,
      ]
    );

    logEntry = {
      id: ins.insertId,
      vendor_id: vid,
      vendor_name: vendor.name,
      operator_code: op,
      circle: circleUpper,
      old_margin: oldMargin,
      new_margin: nextMargin,
      user_margin: nextUserMargin,
      margin_diff: marginDiff,
      is_drop: isDrop,
      is_acknowledged: false,
      source,
    };
  }

  if (syncStock) {
    await syncLiveStockFromVendorMargins({ operatorCode: op, circle: circleUpper }).catch((err) => {
      console.warn('[VendorMargin] syncLiveStockFromVendorMargins warning:', err.message);
    });
  }

  const [updatedRows] = await pool.execute(
    `SELECT vom.*, v.name AS vendor_name, v.priority AS vendor_priority, v.is_active AS vendor_is_active,
            v.balance_inr, v.v_bal_inr
     FROM vendor_operator_margins vom
     JOIN vendors v ON v.id = vom.vendor_id
     WHERE vom.vendor_id = ? AND UPPER(TRIM(vom.operator_code)) = ?
     LIMIT 1`,
    [vid, op]
  );

  emitMarginUpdated({
    source,
    vendor_id: vid,
    vendor_name: vendor.name,
    operator_code: op,
    circle: circleUpper,
    old_margin: oldMargin,
    vendor_margin_percent: nextMargin,
    user_margin: nextUserMargin,
    is_drop: isDrop,
    is_enabled: nextEnabled,
  }).catch(() => {});

  emitStockUpdated({
    action: 'vendor_margin_updated',
    operator: op,
    circle: circleUpper,
    vendor_id: vid,
    user_margin: nextUserMargin,
  }).catch(() => {});

  if (isDrop) {
    emitAdminNavCounts().catch(() => {});
  }

  const updatedRow = updatedRows[0];
  const isCoolingDown = Boolean(
    updatedRow?.cooldown_until && new Date(updatedRow.cooldown_until) > new Date()
  );

  return {
    vendor_margin: updatedRow
      ? {
          id: updatedRow.id,
          vendor_id: Number(updatedRow.vendor_id),
          vendor_name: updatedRow.vendor_name,
          vendor_priority: Number(updatedRow.vendor_priority),
          vendor_is_active: Boolean(updatedRow.vendor_is_active),
          operator_code: updatedRow.operator_code,
          circle: circleUpper,
          vendor_margin_percent: nextMargin,
          user_margin: nextUserMargin,
          is_below_spread: nextMargin < PLATFORM_SPREAD_PERCENT,
          balance_inr: Number(updatedRow.balance_inr || 0),
          v_bal_inr: Number(updatedRow.v_bal_inr || 0),
          consecutive_failures: Number(updatedRow.consecutive_failures || 0),
          cooldown_until: updatedRow.cooldown_until,
          is_cooling_down: isCoolingDown,
          is_enabled: nextEnabled,
          updated_at: updatedRow.updated_at,
        }
      : null,
    log: logEntry,
    is_drop: isDrop,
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
 * Fetch all active, healthy, enabled vendors with sufficient balance for (operator, circle, amount),
 * sorted strictly by HIGHEST current vendor_margin DESC, then priority ASC, id ASC.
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
  const rawCircle = String(circle || 'ALL').trim() || 'ALL';
  const circleAliases =
    normalizeCircleUpper(rawCircle) === 'ALL' ? ['ALL'] : expandCircleAliases(rawCircle);
  const circlePlaceholders = circleAliases.map(() => '?').join(', ');
  const cleanAmount = Number(Number.parseFloat(amount || 0).toFixed(4));
  const excludedSet = new Set(
    (excludeVendorIds || [])
      .filter((id) => id !== null && id !== undefined)
      .map((id) => Number(id))
  );

  const [rows] = await executor.execute(
    `SELECT v.*,
            COALESCE(
              (SELECT vlm_c.vendor_margin
               FROM vendor_live_margins vlm_c
               WHERE vlm_c.vendor_id = v.id
                 AND UPPER(TRIM(vlm_c.operator_code)) = ?
                 AND UPPER(TRIM(vlm_c.circle)) IN (${circlePlaceholders})
               ORDER BY FIELD(UPPER(TRIM(vlm_c.circle)), ${circlePlaceholders})
               LIMIT 1),
              vlm_all.vendor_margin,
              vom.vendor_margin_percent,
              0
            ) AS effective_vendor_margin,
            COALESCE(
              (SELECT vlm_c2.is_enabled
               FROM vendor_live_margins vlm_c2
               WHERE vlm_c2.vendor_id = v.id
                 AND UPPER(TRIM(vlm_c2.operator_code)) = ?
                 AND UPPER(TRIM(vlm_c2.circle)) IN (${circlePlaceholders})
               ORDER BY FIELD(UPPER(TRIM(vlm_c2.circle)), ${circlePlaceholders})
               LIMIT 1),
              vlm_all.is_enabled,
              vom.is_enabled,
              1
            ) AS effective_is_enabled,
            vom.cooldown_until
     FROM vendors v
     LEFT JOIN vendor_live_margins vlm_all
       ON vlm_all.vendor_id = v.id
      AND UPPER(TRIM(vlm_all.operator_code)) = ?
      AND UPPER(TRIM(vlm_all.circle)) = 'ALL'
     LEFT JOIN vendor_operator_margins vom
       ON vom.vendor_id = v.id
      AND UPPER(TRIM(vom.operator_code)) = ?
     WHERE v.is_active = 1
       AND COALESCE(v.is_deleted, 0) = 0
     ORDER BY v.priority ASC, v.id ASC`,
    [
      op,
      ...circleAliases,
      ...circleAliases,
      op,
      ...circleAliases,
      ...circleAliases,
      op,
      op,
    ]
  );

  const now = new Date();
  const healthyRows = rows.filter((row) => {
    if (excludedSet.has(Number(row.id))) return false;
    if (Number(row.effective_is_enabled) === 0) return false;
    if (row.cooldown_until && new Date(row.cooldown_until) > now) return false;
    if (String(row.vendor_type || '').toLowerCase() === 'defaultfailed') return false;
    return true;
  });

  if (healthyRows.length === 0) {
    return {
      candidates: [],
      insufficientBalance: false,
      allVendorsBelowSpread: false,
    };
  }

  const hasAnyVendorBalanceTracking = healthyRows.some((row) => {
    const bal = getVendorEffectiveBalance(row);
    return bal.rawBalance > 0 || Number(row.credit_bal || 0) > 0;
  });

  const fundedRows = healthyRows.filter((row) => {
    const { rawBalance, usableBalance } = getVendorEffectiveBalance(row);
    const hasConfiguredBalance = rawBalance > 0 || Number(row.credit_bal || 0) > 0;
    if (hasConfiguredBalance) {
      return usableBalance >= cleanAmount;
    }
    // If any vendor tracks balances, zero-balance vendors do NOT qualify ahead of funded vendors
    return !hasAnyVendorBalanceTracking;
  });

  const normalized = fundedRows
    .map((row) => {
      const vm = Number(parseFloatMargin(row.effective_vendor_margin).toFixed(4));
      return {
        ...row,
        id: Number(row.id),
        priority: Number(row.priority || 1),
        vendor_margin: vm,
        vendor_margin_percent: vm,
        user_margin: calculateUserMargin(vm),
        usable_balance: getVendorEffectiveBalance(row).usableBalance,
      };
    })
    .sort((a, b) => {
      if (b.vendor_margin !== a.vendor_margin) return b.vendor_margin - a.vendor_margin;
      if (a.priority !== b.priority) return a.priority - b.priority;
      return a.id - b.id;
    });

  return {
    candidates: normalized,
    insufficientBalance: healthyRows.length > 0 && normalized.length === 0,
    allVendorsBelowSpread:
      normalized.length > 0 && normalized.every((v) => v.vendor_margin < PLATFORM_SPREAD_PERCENT),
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

/**
 * SINGLE SOURCE OF TRUTH for a user's live operator margin, available stock, and admin status.
 * Platform spread (`role_spread = 1.0%`) is subtracted ONCE here — never anywhere else on top.
 */
async function getUserLiveOperatorStats({
  userId = null,
  operatorId,
  amount = 0,
  executor = pool,
}) {
  await ensureVendorMarginProtectionSchema();
  await ensureOperatorStocksSetup();

  const op = normalizeOperator(operatorId);
  if (!op) {
    return {
      operator_id: '',
      operator_name: '',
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
    };
  }

  const [vendorRes, [liveCircleMaxRows], [switchRows], [stockAggRows]] = await Promise.all([
    getHighestMarginHealthyVendors({
      operator: op,
      circle: 'ALL',
      amount: Number(amount || 0),
      executor,
    }),
    executor
      .execute(
        `SELECT COALESCE(MAX(COALESCE(vlm.vendor_margin, vom.vendor_margin_percent, 0)), 0) AS max_vendor_margin
         FROM vendors v
         LEFT JOIN vendor_operator_margins vom
           ON vom.vendor_id = v.id AND UPPER(TRIM(vom.operator_code)) = ?
         LEFT JOIN vendor_live_margins vlm
           ON vlm.vendor_id = v.id AND UPPER(TRIM(vlm.operator_code)) = ?
         WHERE v.is_active = 1
           AND COALESCE(v.is_deleted, 0) = 0
           AND COALESCE(vlm.is_enabled, vom.is_enabled, 1) = 1
           AND (vom.cooldown_until IS NULL OR vom.cooldown_until <= NOW())`,
        [op, op]
      )
      .catch(() => [[{ max_vendor_margin: 0 }]]),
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
         WHERE UPPER(TRIM(operator)) = ? AND status = 'ACTIVE'`,
        [op]
      )
      .catch(() => [[]]),
  ]);

  const candidates = vendorRes.candidates || [];
  const bestVendor = candidates[0] || null;
  const maxFundedVendorMargin = candidates.reduce(
    (max, v) => Math.max(max, parseFloatMargin(v.vendor_margin)),
    0
  );
  const maxAnyVendorMargin = parseFloatMargin(liveCircleMaxRows[0]?.max_vendor_margin || 0);
  const effectiveVendorMargin =
    maxFundedVendorMargin > 0 ? maxFundedVendorMargin : maxAnyVendorMargin;

  const stockAgg = stockAggRows[0] || {};
  const totalOpStock = Number(Number(stockAgg.total_stock || 0).toFixed(2));
  const maxStockMargin = parseFloatMargin(stockAgg.max_stock_margin || 0);
  const totalVendorBalance = Number(
    candidates.reduce((sum, v) => sum + Math.max(0, Number(v.usable_balance || 0)), 0).toFixed(2)
  );

  const highestActiveVendorMargin =
    effectiveVendorMargin > 0
      ? Number(effectiveVendorMargin.toFixed(4))
      : Number(maxStockMargin.toFixed(4));

  const roleSpread = PLATFORM_SPREAD_PERCENT;
  const availableMargin = Math.max(
    0,
    Number((highestActiveVendorMargin - roleSpread).toFixed(4))
  );
  const availableStock = totalOpStock > 0 ? totalOpStock : totalVendorBalance;
  const isEnabled = switchRows.length > 0 ? Boolean(switchRows[0].is_enabled) : true;

  return {
    operator_id: op,
    operator_name: OPERATOR_DISPLAY_NAMES[op] || op,
    role_spread: roleSpread,
    highest_vendor_margin: highestActiveVendorMargin,
    available_margin: availableMargin,
    available_stock: availableStock,
    admin_status: isEnabled ? 'Active' : 'Down',
    is_enabled: isEnabled,
    min_amount:
      stockAgg.min_amount !== null && stockAgg.min_amount !== undefined
        ? Number(stockAgg.min_amount)
        : 10,
    max_amount:
      stockAgg.max_amount !== null && stockAgg.max_amount !== undefined
        ? Number(stockAgg.max_amount)
        : 5000,
    best_vendor: bestVendor,
    insufficient_vendor_balance: Boolean(vendorRes.insufficientBalance),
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
 * Evaluate active rule from user_required_margins (+ optional API override & legacy fallback)
 * for `(userId, operatorCode)`.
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

  if (Number.isInteger(uid) && uid > 0 && op) {
    const [urmRows] = await executor.execute(
      `SELECT id, operator_id, margin_percent, is_active, fix_margin
       FROM user_required_margins
       WHERE user_id = ? AND UPPER(TRIM(operator_id)) = ?
       LIMIT 1`,
      [uid, op]
    );
    if (urmRows.length > 0 && Number(urmRows[0].is_active) === 1) {
      const ruleMargin = Number(parseFloatMargin(urmRows[0].margin_percent).toFixed(4));
      return {
        foundActiveRule: true,
        ruleId: Number(urmRows[0].id),
        requiredMargin: ruleMargin,
        rawMarginText: String(Number(urmRows[0].margin_percent)),
        fixMargin: Boolean(urmRows[0].fix_margin),
        overrideMinMargin: parsedOverride,
        fallbackRequiredMargin: 0,
        source: 'USER_REQUIRED_MARGINS',
      };
    }
  }

  const fallback = await getEffectiveUserRequiredMargin({
    userId: uid,
    operatorCode: op,
    overrideMinMargin: parsedOverride,
    executor,
  });

  return {
    foundActiveRule: false,
    ruleId: null,
    requiredMargin: fallback.effectiveRequiredMargin,
    rawMarginText: String(fallback.effectiveRequiredMargin),
    fixMargin: false,
    overrideMinMargin: parsedOverride,
    fallbackRequiredMargin: fallback.effectiveRequiredMargin,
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
