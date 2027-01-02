const pool = require('../config/db');
const {
  getHighestMarginHealthyVendors,
  getAutoSwitchHighestMarginSetting,
} = require('./vendorMarginService');
const { ensureVendorConfigSchema } = require('./vendorService');

const DEFAULT_OPERATORS = ['JIO', 'AIRTEL', 'VI', 'BSNL'];
let routingRulesEnsurePromise = null;

async function ensureRoutingRulesTable() {
  if (routingRulesEnsurePromise) {
    return routingRulesEnsurePromise;
  }

  routingRulesEnsurePromise = (async () => {
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS routing_rules (
          id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
          status ENUM('active', 'inactive') NOT NULL DEFAULT 'active',
          operator_id VARCHAR(64) NOT NULL,
          circle VARCHAR(64) NOT NULL DEFAULT 'All',
          vendor_id BIGINT UNSIGNED NOT NULL,
          min_amount DECIMAL(12, 2) NOT NULL DEFAULT 1.00,
          max_amount DECIMAL(12, 2) NOT NULL DEFAULT 100000.00,
          priority INT NOT NULL DEFAULT 0,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_routing_lookup (status, operator_id, circle, priority),
          INDEX idx_routing_vendor (vendor_id),
          CONSTRAINT fk_routing_rules_vendor FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
    } catch (err) {
      routingRulesEnsurePromise = null;
      throw err;
    }
  })();

  return routingRulesEnsurePromise;
}

/**
 * Seed default vendor_operator_margins rows when a new vendor is created.
 */
async function seedVendorOperatorMargins(vendorId) {
  for (const op of DEFAULT_OPERATORS) {
    const [existing] = await pool.execute(
      `SELECT id
       FROM vendor_operator_margins
       WHERE vendor_id = ? AND COALESCE(NULLIF(operator_id, ''), operator_code) = ?
       LIMIT 1`,
      [vendorId, op]
    );
    if (existing.length === 0) {
      await pool.execute(
        `INSERT INTO vendor_operator_margins
           (vendor_id, operator_id, operator_code, circle_id, min_amount, max_amount, vendor_margin, vendor_margin_percent, stock_limit, is_active, is_enabled)
         VALUES (?, ?, ?, NULL, 1.00, 100000.00, 0.0000, 0.0000, NULL, 1, 1)`,
        [vendorId, op, op]
      );
    }
  }
}

async function fetchEligibleVendorById(
  vendorId,
  operatorCode,
  { ignoreCooldown = false, circle = 'ALL', amount = 0 } = {}
) {
  const op = String(operatorCode || '').trim().toUpperCase();
  const normCircle =
    circle && String(circle).trim() !== '' && String(circle).trim().toUpperCase() !== 'ALL'
      ? String(circle).trim()
      : null;
  const numericAmt = Number(amount || 0);
  const amountWhere =
    Number.isFinite(numericAmt) && numericAmt > 0
      ? 'AND (vom.id IS NULL OR (? >= vom.min_amount AND ? <= vom.max_amount))'
      : '';
  const circleWhere = normCircle
    ? `AND (vom.id IS NULL OR vom.circle_id IS NULL OR UPPER(TRIM(vom.circle_id)) IN ('', '0', 'ALL', UPPER(?)))`
    : '';

  const [rows] = await pool.execute(
    `SELECT v.id, v.name, v.api_url, v.status_check_url, v.api_key, v.priority,
            COALESCE(vom.vendor_margin, vom.vendor_margin_percent, 0) AS vendor_margin_percent,
            COALESCE(vom.is_active, vom.is_enabled, 1) AS vom_enabled,
            vom.cooldown_until
     FROM vendors v
     LEFT JOIN vendor_operator_margins vom
       ON vom.vendor_id = v.id
      AND UPPER(TRIM(COALESCE(NULLIF(vom.operator_id, ''), vom.operator_code))) = ?
     WHERE v.id = ?
       AND v.is_active = 1
       AND COALESCE(v.is_deleted, 0) = 0
       AND COALESCE(vom.is_active, vom.is_enabled, 1) = 1
       ${circleWhere}
       ${amountWhere}
       ${ignoreCooldown ? '' : 'AND (vom.cooldown_until IS NULL OR vom.cooldown_until <= NOW())'}
     ORDER BY COALESCE(vom.vendor_margin, vom.vendor_margin_percent, 0) DESC,
              CASE WHEN vom.circle_id IS NOT NULL THEN 0 ELSE 1 END,
              vom.id ASC
     LIMIT 1`,
    normCircle
      ? Number.isFinite(numericAmt) && numericAmt > 0
        ? [op, vendorId, normCircle, numericAmt, numericAmt]
        : [op, vendorId, normCircle]
      : Number.isFinite(numericAmt) && numericAmt > 0
      ? [op, vendorId, numericAmt, numericAmt]
      : [op, vendorId]
  );
  return rows.length > 0 ? rows[0] : null;
}

async function fetchNextPriorityVendor(operatorCode, excludeVendorIds = []) {
  const exclusions = excludeVendorIds.filter((id) => id !== null && id !== undefined);
  const excludeSql =
    exclusions.length > 0
      ? `AND v.id NOT IN (${exclusions.map(() => '?').join(', ')})`
      : '';

  const [rows] = await pool.execute(
    `SELECT v.id, v.name, v.api_url, v.status_check_url, v.api_key, v.priority,
            COALESCE(MAX(COALESCE(vom.vendor_margin, vom.vendor_margin_percent)), 0) AS vendor_margin_percent
     FROM vendors v
     LEFT JOIN vendor_operator_margins vom
       ON vom.vendor_id = v.id
      AND UPPER(TRIM(COALESCE(NULLIF(vom.operator_id, ''), vom.operator_code))) = ?
      AND COALESCE(vom.is_active, vom.is_enabled, 1) = 1
      AND (vom.cooldown_until IS NULL OR vom.cooldown_until <= NOW())
     WHERE v.is_active = 1
       AND COALESCE(v.is_deleted, 0) = 0
       ${excludeSql}
     GROUP BY v.id, v.name, v.api_url, v.status_check_url, v.api_key, v.priority
     ORDER BY v.priority ASC, v.id ASC
     LIMIT 1`,
    [operatorCode, ...exclusions]
  );
  return rows.length > 0 ? rows[0] : null;
}

/**
 * Select the best eligible vendor for an operator based on routing_mode:
 * - MANUAL: uses primary_vendor_id (if active)
 * - AUTO_FAILOVER: uses primary_vendor_id unless inactive or cooling down, then backup_vendor_id, then next priority
 * - BEST_MARGIN: picks active non-cooling-down vendor with highest vendor_margin_percent
 */
async function selectVendorForRecharge(operatorCode) {
  const op = String(operatorCode || '').trim().toUpperCase();
  if (!op) {
    return fetchNextPriorityVendor('');
  }

  const [switchRows] = await pool.execute(
    `SELECT routing_mode, primary_vendor_id, backup_vendor_id
     FROM operator_switches
     WHERE operator_code = ?
     LIMIT 1`,
    [op]
  );

  const opSwitch = switchRows[0] || {
    routing_mode: 'AUTO_FAILOVER',
    primary_vendor_id: null,
    backup_vendor_id: null,
  };

  if (opSwitch.routing_mode === 'MANUAL') {
    if (opSwitch.primary_vendor_id) {
      const primary = await fetchEligibleVendorById(opSwitch.primary_vendor_id, op, {
        ignoreCooldown: true,
      });
      if (primary) return primary;
    }
    return fetchNextPriorityVendor(op);
  }

  if (opSwitch.routing_mode === 'BEST_MARGIN') {
    const [rows] = await pool.execute(
      `SELECT v.id, v.name, v.api_url, v.status_check_url, v.api_key, v.priority,
              COALESCE(MAX(COALESCE(vom.vendor_margin, vom.vendor_margin_percent)), 0) AS vendor_margin_percent
       FROM vendors v
       LEFT JOIN vendor_operator_margins vom
         ON vom.vendor_id = v.id
        AND UPPER(TRIM(COALESCE(NULLIF(vom.operator_id, ''), vom.operator_code))) = ?
        AND COALESCE(vom.is_active, vom.is_enabled, 1) = 1
        AND (vom.cooldown_until IS NULL OR vom.cooldown_until <= NOW())
       WHERE v.is_active = 1
         AND COALESCE(v.is_deleted, 0) = 0
       GROUP BY v.id, v.name, v.api_url, v.status_check_url, v.api_key, v.priority
       ORDER BY COALESCE(MAX(COALESCE(vom.vendor_margin, vom.vendor_margin_percent)), 0) DESC, v.priority ASC, v.id ASC
       LIMIT 1`,
      [op]
    );
    return rows.length > 0 ? rows[0] : null;
  }

  // AUTO_FAILOVER (default)
  if (opSwitch.primary_vendor_id) {
    const primary = await fetchEligibleVendorById(opSwitch.primary_vendor_id, op);
    if (primary) return primary;
  }

  if (opSwitch.backup_vendor_id) {
    const backup = await fetchEligibleVendorById(opSwitch.backup_vendor_id, op);
    if (backup) return backup;
  }

  return fetchNextPriorityVendor(op);
}

/**
 * Pick an eligible backup/next vendor during pre-send connection failures when AUTO_FAILOVER is enabled.
 */
async function selectBackupVendorForFailover(operatorCode, excludeVendorIds = []) {
  const op = String(operatorCode || '').trim().toUpperCase();
  const excludedSet = new Set(
    excludeVendorIds.filter((id) => id !== null && id !== undefined).map((id) => Number(id))
  );

  if (op) {
    const [switchRows] = await pool.execute(
      `SELECT routing_mode, backup_vendor_id
       FROM operator_switches
       WHERE operator_code = ?
       LIMIT 1`,
      [op]
    );

    const routingMode = switchRows[0]?.routing_mode || 'AUTO_FAILOVER';
    if (routingMode !== 'AUTO_FAILOVER') {
      return null;
    }

    const backupVendorId = switchRows[0]?.backup_vendor_id;
    if (backupVendorId && !excludedSet.has(Number(backupVendorId))) {
      const backup = await fetchEligibleVendorById(backupVendorId, op);
      if (backup) return backup;
    }
  }

  return fetchNextPriorityVendor(op, Array.from(excludedSet));
}

/**
 * Record a vendor attempt outcome for an operator.
 * Resets failures on success; increments failures and triggers cooldown + routing_alerts on threshold breach.
 */
async function recordVendorResult(vendorId, operatorCode, isSuccess) {
  const op = String(operatorCode || '').trim().toUpperCase();
  if (!vendorId || !op) {
    return null;
  }

  const [existingVom] = await pool.execute(
    `SELECT id
     FROM vendor_operator_margins
     WHERE vendor_id = ?
       AND UPPER(TRIM(COALESCE(NULLIF(operator_id, ''), operator_code))) = ?
     LIMIT 1`,
    [vendorId, op]
  );
  if (existingVom.length === 0) {
    await pool.execute(
      `INSERT INTO vendor_operator_margins
         (vendor_id, operator_id, operator_code, circle_id, min_amount, max_amount, vendor_margin, vendor_margin_percent, is_active, is_enabled)
       VALUES (?, ?, ?, NULL, 1.00, 100000.00, 0.0000, 0.0000, 1, 1)`,
      [vendorId, op, op]
    );
  }

  if (isSuccess) {
    await pool.execute(
      `UPDATE vendor_operator_margins
       SET consecutive_failures = 0, cooldown_until = NULL
       WHERE vendor_id = ? AND UPPER(TRIM(COALESCE(NULLIF(operator_id, ''), operator_code))) = ?`,
      [vendorId, op]
    );
    return {
      vendor_id: vendorId,
      operator_code: op,
      consecutive_failures: 0,
      cooldown_until: null,
      failover_triggered: false,
    };
  }

  const [switchRows] = await pool.execute(
    `SELECT failover_threshold, cooldown_minutes, backup_vendor_id
     FROM operator_switches
     WHERE operator_code = ?
     LIMIT 1`,
    [op]
  );

  const threshold = Math.max(1, Number(switchRows[0]?.failover_threshold || 3));
  const cooldownMinutes = Math.max(1, Number(switchRows[0]?.cooldown_minutes || 10));
  const backupVendorId = switchRows[0]?.backup_vendor_id || null;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    await conn.execute(
      `UPDATE vendor_operator_margins
       SET consecutive_failures = consecutive_failures + 1
       WHERE vendor_id = ? AND operator_code = ?`,
      [vendorId, op]
    );

    const [marginRows] = await conn.execute(
      `SELECT consecutive_failures, cooldown_until
       FROM vendor_operator_margins
       WHERE vendor_id = ? AND operator_code = ?
       FOR UPDATE`,
      [vendorId, op]
    );

    const failures = Number(marginRows[0]?.consecutive_failures || 0);
    let failoverTriggered = false;
    let toVendorId = null;

    if (failures >= threshold) {
      await conn.execute(
        `UPDATE vendor_operator_margins
         SET cooldown_until = DATE_ADD(NOW(), INTERVAL ? MINUTE)
         WHERE vendor_id = ? AND operator_code = ?`,
        [cooldownMinutes, vendorId, op]
      );

      if (backupVendorId && Number(backupVendorId) !== Number(vendorId)) {
        const backup = await fetchEligibleVendorById(backupVendorId, op);
        if (backup) toVendorId = backup.id;
      }
      if (!toVendorId) {
        const fallback = await fetchNextPriorityVendor(op, [vendorId]);
        if (fallback) toVendorId = fallback.id;
      }

      const reason = `Auto-failover after ${failures} consecutive failure(s); vendor cooled down for ${cooldownMinutes} min`;
      await conn.execute(
        `INSERT INTO routing_alerts (operator_code, from_vendor_id, to_vendor_id, reason)
         VALUES (?, ?, ?, ?)`,
        [op, vendorId, toVendorId, reason]
      );
      failoverTriggered = true;
      console.warn(
        `[RoutingAlert] ${op}: vendor #${vendorId} -> ${
          toVendorId ? `vendor #${toVendorId}` : 'none'
        } (${reason})`
      );
    }

    const [finalRows] = await conn.execute(
      `SELECT consecutive_failures, cooldown_until
       FROM vendor_operator_margins
       WHERE vendor_id = ? AND operator_code = ?`,
      [vendorId, op]
    );

    await conn.commit();
    return {
      vendor_id: vendorId,
      operator_code: op,
      consecutive_failures: Number(finalRows[0]?.consecutive_failures || failures),
      cooldown_until: finalRows[0]?.cooldown_until || null,
      failover_triggered: failoverTriggered,
      to_vendor_id: toVendorId,
    };
  } catch (err) {
    try {
      await conn.rollback();
    } catch (_) {
      // Ignore rollback errors
    }
    throw err;
  } finally {
    conn.release();
  }
}

async function evaluateRouteBlocks({ user_id, operator, amount }) {
  const [rules] = await pool.execute(
    `SELECT * FROM route_blocks WHERE is_active = 1 ORDER BY id ASC`
  );
  const op = String(operator || '').trim().toUpperCase();
  const amt = Number(amount || 0);
  const blockedVendorIds = new Set();

  for (const rule of rules) {
    let matched = false;
    if (rule.block_type === 'USER') {
      matched =
        rule.user_id !== null &&
        Number(rule.user_id) === Number(user_id) &&
        (!rule.operator || String(rule.operator).trim().toUpperCase() === op);
    } else if (rule.block_type === 'OPERATOR') {
      matched = Boolean(rule.operator) && String(rule.operator).trim().toUpperCase() === op;
    } else if (rule.block_type === 'AMOUNT') {
      const opOk = !rule.operator || String(rule.operator).trim().toUpperCase() === op;
      const minOk = rule.min_amount === null || amt >= Number(rule.min_amount);
      const maxOk = rule.max_amount === null || amt <= Number(rule.max_amount);
      matched = opOk && minOk && maxOk;
    } else if (rule.block_type === 'CALLBACK') {
      matched = !rule.operator || String(rule.operator).trim().toUpperCase() === op;
    }

    if (!matched) continue;

    if (rule.action === 'FORCE_CALLBACK') {
      return {
        forcedCallbackPending: true,
        blocked: false,
        blockedVendorIds,
        reason: `force-callback-rule#${rule.id}${rule.remark ? `:${rule.remark}` : ''}`,
      };
    }

    if (rule.action === 'BLOCK' && rule.vendor_id === null) {
      return {
        forcedCallbackPending: false,
        blocked: true,
        blockedVendorIds,
        reason: `blocked-by-rule#${rule.id}${rule.remark ? `:${rule.remark}` : ''}`,
      };
    }

    if (rule.vendor_id !== null) {
      blockedVendorIds.add(Number(rule.vendor_id));
    }
  }

  return {
    forcedCallbackPending: false,
    blocked: false,
    blockedVendorIds,
    reason: null,
  };
}

/**
 * Build an ordered routing plan considering route_blocks, operator_circle_switches,
 * vendor_backup_routes, highest-margin live vendor auto-switching, and balance checks.
 */
async function buildRoutingPlan({
  user_id,
  operator,
  circle,
  amount,
  preferred_vendor_id = null,
  executor = pool,
}) {
  const op = String(operator || '').trim().toUpperCase();
  const cir = String(circle || 'ALL').trim() || 'ALL';
  const dbExec = executor || pool;

  const blockOutcome = await evaluateRouteBlocks({ user_id, operator: op, amount });
  if (blockOutcome.forcedCallbackPending) {
    return {
      routingMode: 'MANUAL',
      forcedCallbackPending: true,
      blocked: false,
      reason: blockOutcome.reason,
      candidates: [],
    };
  }
  if (blockOutcome.blocked) {
    return {
      routingMode: 'MANUAL',
      forcedCallbackPending: false,
      blocked: true,
      reason: blockOutcome.reason,
      candidates: [],
    };
  }

  const blockedIds = blockOutcome.blockedVendorIds;

  await ensureRoutingRulesTable();
  await ensureVendorConfigSchema();
  const numericAmount = Number(amount);
  const hasValidAmount = Number.isFinite(numericAmount) && numericAmount > 0;
  if (op && hasValidAmount) {
    const [ruleRows] = await dbExec.execute(
      `SELECT rr.*, v.name, v.api_url, v.status_check_url, v.api_key, v.priority AS vendor_priority,
              COALESCE(MAX(COALESCE(vom.vendor_margin, vom.vendor_margin_percent)), 0) AS vendor_margin_percent
       FROM routing_rules rr
       JOIN vendors v ON v.id = rr.vendor_id
       LEFT JOIN vendor_operator_margins vom
         ON vom.vendor_id = v.id
        AND UPPER(TRIM(COALESCE(NULLIF(vom.operator_id, ''), vom.operator_code))) = ?
        AND COALESCE(vom.is_active, vom.is_enabled, 1) = 1
        AND (vom.circle_id IS NULL OR UPPER(TRIM(vom.circle_id)) IN ('', '0', 'ALL', UPPER(?)))
        AND ? >= vom.min_amount
        AND ? <= vom.max_amount
       WHERE rr.status = 'active'
         AND UPPER(rr.operator_id) = ?
         AND (LOWER(rr.circle) = 'all' OR LOWER(rr.circle) = LOWER(?))
         AND ? >= rr.min_amount
         AND ? <= rr.max_amount
         AND v.is_active = 1
         AND COALESCE(v.is_deleted, 0) = 0
       GROUP BY rr.id, v.name, v.api_url, v.status_check_url, v.api_key, v.priority
       ORDER BY rr.priority ASC,
                CASE WHEN LOWER(rr.circle) = LOWER(?) AND LOWER(rr.circle) <> 'all' THEN 0 ELSE 1 END,
                rr.id ASC`,
      [op, cir, numericAmount, numericAmount, op, cir, numericAmount, numericAmount, cir]
    );

    const ruleCandidates = [];
    const seenRuleVendorIds = new Set();
    for (const row of ruleRows) {
      const vid = Number(row.vendor_id);
      if (blockedIds.has(vid) || seenRuleVendorIds.has(vid)) continue;
      seenRuleVendorIds.add(vid);
      ruleCandidates.push({
        id: row.vendor_id,
        name: row.name,
        api_url: row.api_url,
        status_check_url: row.status_check_url,
        api_key: row.api_key,
        priority: Number(row.priority),
        vendor_margin: Number(Number.parseFloat(row.vendor_margin_percent || 0).toFixed(4)),
        vendor_margin_percent: Number(Number.parseFloat(row.vendor_margin_percent || 0).toFixed(4)),
      });
    }

    if (ruleCandidates.length > 0) {
      return {
        routingMode: 'AUTO',
        forcedCallbackPending: false,
        blocked: false,
        reason: null,
        source: 'routing_rules',
        candidates: ruleCandidates,
      };
    }
  }

  const [circleRows] = await dbExec.execute(
    `SELECT *
     FROM operator_circle_switches
     WHERE operator = ? AND circle IN (?, 'ALL') AND is_active = 1
     ORDER BY CASE WHEN circle = ? THEN 0 ELSE 1 END, id ASC
     LIMIT 1`,
    [op, cir, cir]
  );

  const [opSwitchRows] = await dbExec.execute(
    `SELECT routing_mode, primary_vendor_id, backup_vendor_id
     FROM operator_switches
     WHERE operator_code = ?
     LIMIT 1`,
    [op]
  );

  const [backupRows] = await dbExec.execute(
    `SELECT vbr.*, v.name, v.api_url, v.status_check_url, v.api_key, v.priority AS vendor_priority
     FROM vendor_backup_routes vbr
     JOIN vendors v ON v.id = vbr.vendor_id
     WHERE vbr.operator = ?
       AND vbr.circle IN (?, 'ALL')
       AND vbr.is_active = 1
       AND v.is_active = 1
     ORDER BY CASE WHEN vbr.circle = ? THEN 0 ELSE 1 END, vbr.priority ASC, vbr.id ASC`,
    [op, cir, cir]
  );

  const circleSwitch = circleRows[0] || null;
  const legacySwitch = opSwitchRows[0] || null;

  let routingMode = 'AUTO';
  if (circleSwitch?.routing_mode) {
    routingMode = circleSwitch.routing_mode === 'MANUAL' ? 'MANUAL' : 'AUTO';
  } else if (backupRows[0]?.routing_mode === 'MANUAL') {
    routingMode = 'MANUAL';
  } else if (legacySwitch?.routing_mode === 'MANUAL') {
    routingMode = 'MANUAL';
  }

  const primaryVendorId =
    circleSwitch?.primary_vendor_id || legacySwitch?.primary_vendor_id || null;
  const backupVendorId =
    circleSwitch?.backup_vendor_id || legacySwitch?.backup_vendor_id || null;

  const candidates = [];
  const seenVendorIds = new Set();

  async function tryPushVendorById(vid, ignoreCooldown) {
    if (!vid || seenVendorIds.has(Number(vid)) || blockedIds.has(Number(vid))) return;
    const v = await fetchEligibleVendorById(vid, op, {
      ignoreCooldown,
      circle: cir,
      amount: hasValidAmount ? numericAmount : 0,
    });
    if (v) {
      seenVendorIds.add(Number(v.id));
      candidates.push({
        ...v,
        vendor_margin: Number(Number.parseFloat(v.vendor_margin_percent || 0).toFixed(4)),
      });
    }
  }

  if (routingMode === 'MANUAL') {
    if (primaryVendorId) {
      await tryPushVendorById(primaryVendorId, true);
    }
    if (candidates.length === 0 && backupRows.length > 0 && !circleSwitch?.primary_vendor_id) {
      await tryPushVendorById(backupRows[0].vendor_id, true);
    }
    return {
      routingMode: 'MANUAL',
      forcedCallbackPending: false,
      blocked: candidates.length === 0,
      reason:
        candidates.length === 0 ? 'manual-primary-vendor-blocked-or-inactive' : null,
      candidates,
    };
  }

  // AUTO / Highest-Margin pre-hit switching: rank active, healthy, funded vendors by HIGHEST live vendor_margin DESC when enabled
  const autoSwitchHighest = await getAutoSwitchHighestMarginSetting(dbExec);
  const bestMarginResult = await getHighestMarginHealthyVendors({
    operator: op,
    circle: cir,
    amount: hasValidAmount ? numericAmount : 0,
    excludeVendorIds: Array.from(blockedIds),
    executor: dbExec,
  });

  if (autoSwitchHighest) {
    if (preferred_vendor_id) {
      const preferredMatch = bestMarginResult.candidates.find(
        (c) => Number(c.id) === Number(preferred_vendor_id)
      );
      if (preferredMatch && !seenVendorIds.has(Number(preferredMatch.id))) {
        seenVendorIds.add(Number(preferredMatch.id));
        candidates.push(preferredMatch);
      }
    }

    for (const row of bestMarginResult.candidates) {
      if (!seenVendorIds.has(Number(row.id)) && !blockedIds.has(Number(row.id))) {
        seenVendorIds.add(Number(row.id));
        candidates.push(row);
      }
    }

    // Append any explicitly configured backup routes that may not have been added yet
    if (!bestMarginResult.insufficientBalance) {
      if (primaryVendorId) {
        await tryPushVendorById(primaryVendorId, false);
      }
      for (const br of backupRows) {
        await tryPushVendorById(br.vendor_id, false);
      }
      if (backupVendorId) {
        await tryPushVendorById(backupVendorId, false);
      }
    }
  } else {
    if (primaryVendorId) {
      await tryPushVendorById(primaryVendorId, false);
    }
    for (const br of backupRows) {
      await tryPushVendorById(br.vendor_id, false);
    }
    if (backupVendorId) {
      await tryPushVendorById(backupVendorId, false);
    }
    for (const row of bestMarginResult.candidates) {
      if (!seenVendorIds.has(Number(row.id)) && !blockedIds.has(Number(row.id))) {
        seenVendorIds.add(Number(row.id));
        candidates.push(row);
      }
    }
  }

  return {
    routingMode: 'AUTO',
    autoSwitchHighestMargin: autoSwitchHighest,
    forcedCallbackPending: false,
    blocked: false,
    insufficientVendorBalance: Boolean(bestMarginResult.insufficientBalance && candidates.length === 0),
    reason:
      candidates.length === 0
        ? bestMarginResult.insufficientBalance
          ? 'insufficient-vendor-balance'
          : 'no-eligible-vendor'
        : null,
    candidates,
  };
}

/**
 * Match failure message text against active stop_route_messages keyword rules.
 */
async function matchStopRouteMessage(vendorId, messageText) {
  const haystack = String(messageText || '').toLowerCase();
  if (!haystack) return null;

  const [rules] = await pool.execute(
    `SELECT *
     FROM stop_route_messages
     WHERE is_active = 1
       AND (vendor_id IS NULL OR vendor_id = ?)
     ORDER BY CASE WHEN vendor_id IS NOT NULL THEN 0 ELSE 1 END, id ASC`,
    [vendorId]
  );

  for (const rule of rules) {
    const kw = String(rule.match_keyword || '').trim().toLowerCase();
    if (kw && haystack.includes(kw)) {
      return rule;
    }
  }
  return null;
}

async function disableVendorOnStopRule(vendorId, operatorCode, keyword) {
  if (!vendorId) return;
  await pool.execute('UPDATE vendors SET is_active = 0 WHERE id = ?', [vendorId]);
  await pool.execute(
    `INSERT INTO routing_alerts (operator_code, from_vendor_id, to_vendor_id, reason)
     VALUES (?, ?, NULL, ?)`,
    [
      String(operatorCode || 'ALL').toUpperCase(),
      vendorId,
      `Auto-disabled vendor #${vendorId} due to stop keyword "${keyword}"`,
    ]
  );
}

async function logKeywordFailoverAlert(operatorCode, fromVendorId, toVendorId, keyword) {
  await pool.execute(
    `INSERT INTO routing_alerts (operator_code, from_vendor_id, to_vendor_id, reason)
     VALUES (?, ?, ?, ?)`,
    [
      String(operatorCode || 'ALL').toUpperCase(),
      fromVendorId,
      toVendorId || null,
      `Stop-message keyword "${keyword}" triggered AUTO_FAILOVER`,
    ]
  );
}

async function createTransactionAttempt({
  transactionId,
  ourTxnId,
  priorityOrder,
  vendorId,
  vendorName,
}) {
  if (!transactionId) return null;
  try {
    const [result] = await pool.execute(
      `INSERT INTO transaction_attempts
         (transaction_id, our_txn_id, priority_order, vendor_id, vendor_name, status, req_time)
       VALUES (?, ?, ?, ?, ?, 'INITIATED', NOW())`,
      [transactionId, ourTxnId || null, priorityOrder || 1, vendorId || null, vendorName || null]
    );
    return result.insertId;
  } catch (err) {
    console.error('[Trace] Failed to create attempt row:', err.message);
    return null;
  }
}

async function completeTransactionAttempt(attemptId, { status, vendorTxnId, opTxnId, responseMsg }) {
  if (!attemptId) return;
  try {
    await pool.execute(
      `UPDATE transaction_attempts
       SET status = ?,
           vendor_txn_id = COALESCE(?, vendor_txn_id),
           op_txn_id = COALESCE(?, op_txn_id),
           response_msg = ?,
           res_time = NOW()
       WHERE id = ?`,
      [
        status || 'FAILED',
        vendorTxnId || null,
        opTxnId || null,
        responseMsg ? String(responseMsg).slice(0, 1000) : null,
        attemptId,
      ]
    );
  } catch (err) {
    console.error('[Trace] Failed to complete attempt row:', err.message);
  }
}

module.exports = {
  DEFAULT_OPERATORS,
  ensureRoutingRulesTable,
  seedVendorOperatorMargins,
  selectVendorForRecharge,
  selectBackupVendorForFailover,
  buildRoutingPlan,
  matchStopRouteMessage,
  disableVendorOnStopRule,
  logKeywordFailoverAlert,
  recordVendorResult,
  createTransactionAttempt,
  completeTransactionAttempt,
};
