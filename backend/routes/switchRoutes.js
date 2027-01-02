const express = require('express');
const pool = require('../config/db');
const { verifyToken, requireAdmin, requireModulePermission } = require('../middleware/auth');
const { emitStockUpdated, emitMarginUpdated, emitAdminNavCounts } = require('../services/socketService');
const { calculateUserMargin, PLATFORM_SPREAD_PERCENT } = require('../services/stockService');
const {
  ensureVendorMarginProtectionSchema,
  formatVendorMarginRuleRow,
  listVendorMarginRules,
  createVendorMarginRule,
  updateVendorMarginRule,
  deleteVendorMarginRule,
  getBlockBelowSpreadSetting,
  setBlockBelowSpreadSetting,
  getAutoSwitchHighestMarginSetting,
  setAutoSwitchHighestMarginSetting,
  getUnacknowledgedMarginDropCount,
  invalidateLiveOpStatsCache,
  updateVendorLiveMargin,
  syncVendorMarginsFromApi,
} = require('../services/vendorMarginService');
const switchAdvancedRoutes = require('./switchAdvancedRoutes');

const router = express.Router();

const VALID_ROUTING_MODES = new Set(['MANUAL', 'AUTO_FAILOVER', 'BEST_MARGIN']);

router.use(verifyToken, requireAdmin, requireModulePermission('settings'));

function parseBooleanFlag(value, current) {
  if (value === undefined) return !current;
  if (typeof value === 'boolean') return value;
  if (value === 1 || value === '1' || value === 'true') return true;
  if (value === 0 || value === '0' || value === 'false') return false;
  return Boolean(value);
}

router.get('/switches', async (req, res) => {
  try {
    const [settingRows] = await pool.execute(
      "SELECT setting_value FROM system_settings WHERE setting_key = 'global_recharge_enabled' LIMIT 1"
    );
    const globalEnabled =
      settingRows.length === 0 ? true : String(settingRows[0].setting_value) !== '0';
    const autoSwitchHighest = await getAutoSwitchHighestMarginSetting();

    const [operatorRows] = await pool.execute(
      `SELECT os.id, os.operator_code, os.is_enabled, os.primary_vendor_id, os.backup_vendor_id,
              os.routing_mode, os.failover_threshold, os.cooldown_minutes, os.updated_at,
              pv.name AS primary_vendor_name, bv.name AS backup_vendor_name
       FROM operator_switches os
       LEFT JOIN vendors pv ON pv.id = os.primary_vendor_id
       LEFT JOIN vendors bv ON bv.id = os.backup_vendor_id
       ORDER BY os.id ASC`
    );

    const [vendorRows] = await pool.execute(
      `SELECT id, name, api_url, priority, is_active
       FROM vendors
       WHERE COALESCE(is_deleted, 0) = 0
       ORDER BY priority ASC, id ASC`
    );

    return res.status(200).json({
      status: 'OK',
      global_recharge_enabled: globalEnabled,
      auto_switch_highest_margin: autoSwitchHighest,
      operators: operatorRows.map((row) => ({
        ...row,
        is_enabled: Boolean(row.is_enabled),
        failover_threshold: Number(row.failover_threshold),
        cooldown_minutes: Number(row.cooldown_minutes),
      })),
      vendors: vendorRows.map((row) => ({
        ...row,
        priority: Number(row.priority),
        is_active: Boolean(row.is_active),
      })),
    });
  } catch (err) {
    console.error('Get switches error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.put('/switches/global', async (req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT setting_value FROM system_settings WHERE setting_key = 'global_recharge_enabled' LIMIT 1"
    );
    const current = rows.length === 0 ? true : String(rows[0].setting_value) !== '0';
    const rawInput =
      req.body?.is_enabled !== undefined ? req.body.is_enabled : req.body?.enabled;
    const nextEnabled = parseBooleanFlag(rawInput, current);

    await pool.execute(
      `INSERT INTO system_settings (setting_key, setting_value)
       VALUES ('global_recharge_enabled', ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
      [nextEnabled ? '1' : '0']
    );
    await invalidateLiveOpStatsCache();

    return res.status(200).json({
      status: 'OK',
      global_recharge_enabled: nextEnabled,
    });
  } catch (err) {
    console.error('Update global switch error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.put('/switches/operator/:code', async (req, res) => {
  const operatorCode = String(req.params.code || '').trim().toUpperCase();
  if (!operatorCode) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid operator code is required',
    });
  }

  try {
    const [rows] = await pool.execute(
      'SELECT * FROM operator_switches WHERE operator_code = ? LIMIT 1',
      [operatorCode]
    );
    if (rows.length === 0) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: `Operator ${operatorCode} not found`,
      });
    }

    const current = rows[0];
    const nextEnabled =
      req.body?.is_enabled !== undefined
        ? parseBooleanFlag(req.body.is_enabled, Boolean(current.is_enabled))
        : Boolean(current.is_enabled);

    const parseVendorId = (val, fallback) => {
      if (val === undefined) return fallback;
      if (val === null || val === '') return null;
      const num = Number(val);
      return Number.isInteger(num) && num > 0 ? num : NaN;
    };

    const nextPrimaryVendorId = parseVendorId(
      req.body?.primary_vendor_id,
      current.primary_vendor_id
    );
    const nextBackupVendorId = parseVendorId(
      req.body?.backup_vendor_id,
      current.backup_vendor_id
    );

    const nextRoutingMode =
      req.body?.routing_mode !== undefined
        ? String(req.body.routing_mode).trim().toUpperCase()
        : current.routing_mode;
    const nextThreshold =
      req.body?.failover_threshold !== undefined
        ? Number(req.body.failover_threshold)
        : Number(current.failover_threshold);
    const nextCooldown =
      req.body?.cooldown_minutes !== undefined
        ? Number(req.body.cooldown_minutes)
        : Number(current.cooldown_minutes);

    if (!VALID_ROUTING_MODES.has(nextRoutingMode)) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'routing_mode must be MANUAL, AUTO_FAILOVER, or BEST_MARGIN',
      });
    }

    if (
      !Number.isInteger(nextThreshold) ||
      nextThreshold < 1 ||
      !Number.isInteger(nextCooldown) ||
      nextCooldown < 1
    ) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'failover_threshold and cooldown_minutes must be positive integers',
      });
    }

    if (Number.isNaN(nextPrimaryVendorId) || Number.isNaN(nextBackupVendorId)) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'Vendor IDs must be positive integers or null',
      });
    }

    for (const vid of [nextPrimaryVendorId, nextBackupVendorId]) {
      if (vid !== null) {
        const [vendorRows] = await pool.execute('SELECT id FROM vendors WHERE id = ? LIMIT 1', [
          vid,
        ]);
        if (vendorRows.length === 0) {
          return res.status(400).json({
            status: 'ERROR',
            message: `Vendor ID ${vid} does not exist`,
          });
        }
      }
    }

    await pool.execute(
      `UPDATE operator_switches
       SET is_enabled = ?, primary_vendor_id = ?, backup_vendor_id = ?,
           routing_mode = ?, failover_threshold = ?, cooldown_minutes = ?
       WHERE operator_code = ?`,
      [
        nextEnabled ? 1 : 0,
        nextPrimaryVendorId,
        nextBackupVendorId,
        nextRoutingMode,
        nextThreshold,
        nextCooldown,
        operatorCode,
      ]
    );

    const [updatedRows] = await pool.execute(
      `SELECT os.id, os.operator_code, os.is_enabled, os.primary_vendor_id, os.backup_vendor_id,
              os.routing_mode, os.failover_threshold, os.cooldown_minutes, os.updated_at,
              pv.name AS primary_vendor_name, bv.name AS backup_vendor_name
       FROM operator_switches os
       LEFT JOIN vendors pv ON pv.id = os.primary_vendor_id
       LEFT JOIN vendors bv ON bv.id = os.backup_vendor_id
       WHERE os.operator_code = ?
       LIMIT 1`,
      [operatorCode]
    );

    await invalidateLiveOpStatsCache(operatorCode);

    return res.status(200).json({
      status: 'OK',
      operator: {
        ...updatedRows[0],
        is_enabled: Boolean(updatedRows[0].is_enabled),
        failover_threshold: Number(updatedRows[0].failover_threshold),
        cooldown_minutes: Number(updatedRows[0].cooldown_minutes),
      },
    });
  } catch (err) {
    console.error('Update operator switch error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.put('/users/:id/status', async (req, res) => {
  const targetUserId = Number(req.params.id);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid user ID is required',
    });
  }

  try {
    const [rows] = await pool.execute(
      'SELECT id, name, email, role, is_active FROM users WHERE id = ? LIMIT 1',
      [targetUserId]
    );
    if (rows.length === 0) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'User not found',
      });
    }

    const user = rows[0];
    if (user.id === req.user.id) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'Cannot pause your own admin account',
      });
    }

    const nextActive = parseBooleanFlag(req.body?.is_active, Boolean(user.is_active));
    const nextStatus = nextActive ? 'ACTIVE' : 'PAUSED';
    await pool.execute('UPDATE users SET is_active = ?, status = ? WHERE id = ?', [
      nextActive ? 1 : 0,
      nextStatus,
      targetUserId,
    ]);

    return res.status(200).json({
      status: 'OK',
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        is_active: nextActive,
      },
    });
  } catch (err) {
    console.error('Update user status error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

function formatVendorMargin(row) {
  return formatVendorMarginRuleRow(row);
}

router.get('/vendor-margins', async (req, res) => {
  try {
    await ensureVendorMarginProtectionSchema();
    const [vendorMargins, blockBelowSpread, autoSwitchHighest, unacknowledgedDropCount] =
      await Promise.all([
        listVendorMarginRules({
          operatorId: req.query.operator || req.query.operator_id || null,
          vendorId: req.query.vendor_id || null,
        }),
        getBlockBelowSpreadSetting(),
        getAutoSwitchHighestMarginSetting(),
        getUnacknowledgedMarginDropCount(),
      ]);

    return res.status(200).json({
      status: 'OK',
      platform_spread_percent: PLATFORM_SPREAD_PERCENT,
      admin_block_below_spread: blockBelowSpread,
      auto_switch_highest_margin: autoSwitchHighest,
      unacknowledged_drop_count: unacknowledgedDropCount,
      vendor_margins: vendorMargins,
    });
  } catch (err) {
    console.error('List vendor margins error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.post('/vendor-margins', async (req, res) => {
  const vendorId = Number(req.body?.vendor_id);
  const operatorId = String(req.body?.operator_id ?? req.body?.operator_code ?? '')
    .trim()
    .toUpperCase();

  if (!Number.isInteger(vendorId) || vendorId <= 0 || !operatorId) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid vendor_id and operator_id are required',
    });
  }

  try {
    const rawMargin = req.body?.vendor_margin ?? req.body?.vendor_margin_percent ?? 0;
    const rawActive =
      req.body?.is_active !== undefined
        ? req.body.is_active
        : req.body?.is_enabled !== undefined
        ? req.body.is_enabled
        : true;
    const created = await createVendorMarginRule({
      vendorId,
      operatorId,
      circleId: req.body?.circle_id ?? req.body?.circle ?? null,
      minAmount: req.body?.min_amount ?? 1,
      maxAmount: req.body?.max_amount ?? 100000,
      vendorMargin: rawMargin,
      stockLimit: req.body?.stock_limit ?? null,
      isActive: parseBooleanFlag(rawActive, false),
      source: req.body?.source || 'ADMIN_MANUAL',
    });
    if (!created) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Vendor not found',
      });
    }
    return res.status(201).json({
      status: 'OK',
      vendor_margin: created,
    });
  } catch (err) {
    if (
      err.message &&
      (err.message.includes('required') ||
        err.message.includes('between') ||
        err.message.includes('amount') ||
        err.message.includes('stock_limit'))
    ) {
      return res.status(400).json({ status: 'ERROR', message: err.message });
    }
    console.error('Create vendor margin rule error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.put('/vendor-margins', async (req, res) => {
  const ruleId = Number(req.body?.id ?? req.body?.rule_id);
  const vendorId = Number(req.body?.vendor_id);
  const operatorCode = String(req.body?.operator_code ?? req.body?.operator_id ?? '')
    .trim()
    .toUpperCase();
  const circle =
    req.body?.circle_id !== undefined ? req.body.circle_id : req.body?.circle ?? 'ALL';

  if (
    (!Number.isInteger(ruleId) || ruleId <= 0) &&
    (!Number.isInteger(vendorId) || vendorId <= 0 || !operatorCode)
  ) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid rule id or (vendor_id and operator_code) are required',
    });
  }

  try {
    await ensureVendorMarginProtectionSchema();
    if (Number.isInteger(vendorId) && vendorId > 0) {
      const [vendorRows] = await pool.execute('SELECT id FROM vendors WHERE id = ? LIMIT 1', [
        vendorId,
      ]);
      if (vendorRows.length === 0) {
        return res.status(404).json({
          status: 'NOT_FOUND',
          message: 'Vendor not found',
        });
      }
    }

    const rawMargin = req.body?.vendor_margin_percent ?? req.body?.vendor_margin;
    const nextMargin =
      rawMargin !== undefined && rawMargin !== null && rawMargin !== ''
        ? Number.parseFloat(rawMargin)
        : undefined;

    if (
      nextMargin !== undefined &&
      (!Number.isFinite(nextMargin) || nextMargin < 0 || nextMargin > 100)
    ) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'vendor_margin must be between 0 and 100',
      });
    }

    const rawActive =
      req.body?.is_active !== undefined ? req.body.is_active : req.body?.is_enabled;
    const nextEnabled = rawActive !== undefined ? parseBooleanFlag(rawActive, true) : undefined;
    const source =
      typeof req.body?.source === 'string' && req.body.source.trim() !== ''
        ? req.body.source.trim().slice(0, 50)
        : 'ADMIN_MANUAL';

    const result = await updateVendorLiveMargin({
      ruleId: Number.isInteger(ruleId) && ruleId > 0 ? ruleId : null,
      vendorId: Number.isInteger(vendorId) && vendorId > 0 ? vendorId : undefined,
      operatorCode: operatorCode || undefined,
      circle,
      minAmount: req.body?.min_amount,
      maxAmount: req.body?.max_amount,
      vendorMargin: nextMargin,
      stockLimit: req.body?.stock_limit,
      isEnabled: nextEnabled,
      source,
    });

    if (!result || !result.vendor_margin) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Vendor margin rule not found',
      });
    }

    return res.status(200).json({
      status: 'OK',
      vendor_margin: result.vendor_margin,
      log: result.log,
      is_drop: result.is_drop,
    });
  } catch (err) {
    if (
      err.message &&
      (err.message.includes('amount') ||
        err.message.includes('between') ||
        err.message.includes('stock_limit'))
    ) {
      return res.status(400).json({ status: 'ERROR', message: err.message });
    }
    console.error('Update vendor margin error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.put('/vendor-margins/:id', async (req, res) => {
  const ruleId = Number(req.params.id);
  if (!Number.isInteger(ruleId) || ruleId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid margin rule ID is required' });
  }

  try {
    const rawMargin = req.body?.vendor_margin ?? req.body?.vendor_margin_percent;
    const rawActive =
      req.body?.is_active !== undefined ? req.body.is_active : req.body?.is_enabled;
    const result = await updateVendorMarginRule(ruleId, {
      vendorId: req.body?.vendor_id,
      operatorId: req.body?.operator_id ?? req.body?.operator_code,
      circleId: req.body?.circle_id !== undefined ? req.body.circle_id : req.body?.circle,
      minAmount: req.body?.min_amount,
      maxAmount: req.body?.max_amount,
      vendorMargin: rawMargin,
      stockLimit: req.body?.stock_limit,
      isActive: rawActive !== undefined ? parseBooleanFlag(rawActive, true) : undefined,
      source: req.body?.source || 'ADMIN_MANUAL',
    });

    if (!result || !result.vendor_margin) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Vendor margin rule not found' });
    }

    return res.status(200).json({
      status: 'OK',
      vendor_margin: result.vendor_margin,
      log: result.log,
      is_drop: result.is_drop,
    });
  } catch (err) {
    if (
      err.message &&
      (err.message.includes('amount') ||
        err.message.includes('between') ||
        err.message.includes('stock_limit'))
    ) {
      return res.status(400).json({ status: 'ERROR', message: err.message });
    }
    console.error('Update vendor margin rule by ID error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.delete('/vendor-margins/:id', async (req, res) => {
  const ruleId = Number(req.params.id);
  if (!Number.isInteger(ruleId) || ruleId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid margin rule ID is required' });
  }

  try {
    const deleted = await deleteVendorMarginRule(ruleId);
    if (!deleted) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Vendor margin rule not found' });
    }
    return res.status(200).json({
      status: 'OK',
      message: 'Vendor margin rule deleted.',
      deleted,
    });
  } catch (err) {
    console.error('Delete vendor margin rule error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.post('/vendor-margins/sync', async (req, res) => {
  const vendorId = Number(req.body?.vendor_id);
  const items = Array.isArray(req.body?.margins) ? req.body.margins : [];
  if (!Number.isInteger(vendorId) || vendorId <= 0 || items.length === 0) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid vendor_id and non-empty margins array are required',
    });
  }

  try {
    const results = await syncVendorMarginsFromApi({
      vendorId,
      margins: items,
      source: req.body?.source || 'VENDOR_API_SYNC',
    });
    return res.status(200).json({
      status: 'OK',
      updated_count: results.length,
      drops_detected: results.filter((r) => r.is_drop).length,
      results,
    });
  } catch (err) {
    console.error('Sync vendor margins error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/vendor-margin-logs', async (req, res) => {
  try {
    await ensureVendorMarginProtectionSchema();
    const limitRaw = Number(req.query.limit || 50);
    const limit = Number.isInteger(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 200) : 50;
    const onlyDrops = req.query.drops_only === 'true' || req.query.drops_only === '1';

    const whereSql = onlyDrops ? 'WHERE is_drop = 1' : '';
    const [logs] = await pool.query(
      `SELECT id, vendor_id, vendor_name, operator_code, circle,
              old_margin, new_margin, user_margin, margin_diff,
              is_drop, is_acknowledged, source, created_at
       FROM vendor_margin_logs
       ${whereSql}
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
      [limit]
    );
    const [unacknowledgedDropCount, blockBelowSpread] = await Promise.all([
      getUnacknowledgedMarginDropCount(),
      getBlockBelowSpreadSetting(),
    ]);

    return res.status(200).json({
      status: 'OK',
      unacknowledged_drop_count: unacknowledgedDropCount,
      admin_block_below_spread: blockBelowSpread,
      logs: logs.map((l) => ({
        ...l,
        old_margin: Number(l.old_margin),
        new_margin: Number(l.new_margin),
        user_margin: Number(l.user_margin),
        margin_diff: Number(l.margin_diff),
        is_drop: Boolean(l.is_drop),
        is_acknowledged: Boolean(l.is_acknowledged),
      })),
    });
  } catch (err) {
    console.error('List vendor margin logs error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/vendor-margin-logs/acknowledge', async (req, res) => {
  try {
    await ensureVendorMarginProtectionSchema();
    const ids = Array.isArray(req.body?.ids)
      ? req.body.ids.map((v) => Number(v)).filter((v) => Number.isInteger(v) && v > 0)
      : [];

    if (ids.length > 0) {
      const placeholders = ids.map(() => '?').join(', ');
      await pool.execute(
        `UPDATE vendor_margin_logs SET is_acknowledged = 1 WHERE id IN (${placeholders})`,
        ids
      );
    } else {
      await pool.execute(
        'UPDATE vendor_margin_logs SET is_acknowledged = 1 WHERE is_drop = 1 AND is_acknowledged = 0'
      );
    }

    emitAdminNavCounts().catch(() => {});
    const remaining = await getUnacknowledgedMarginDropCount();
    return res.status(200).json({
      status: 'OK',
      unacknowledged_drop_count: remaining,
    });
  } catch (err) {
    console.error('Acknowledge margin logs error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/margin-protection', async (req, res) => {
  try {
    const [enabled, unacknowledgedDropCount] = await Promise.all([
      getBlockBelowSpreadSetting(),
      getUnacknowledgedMarginDropCount(),
    ]);
    return res.status(200).json({
      status: 'OK',
      platform_spread_percent: PLATFORM_SPREAD_PERCENT,
      admin_block_below_spread: enabled,
      unacknowledged_drop_count: unacknowledgedDropCount,
    });
  } catch (err) {
    console.error('Get margin protection error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.put('/margin-protection', async (req, res) => {
  try {
    const current = await getBlockBelowSpreadSetting();
    const nextEnabled = parseBooleanFlag(req.body?.admin_block_below_spread, current);
    await setBlockBelowSpreadSetting(nextEnabled);
    return res.status(200).json({
      status: 'OK',
      platform_spread_percent: PLATFORM_SPREAD_PERCENT,
      admin_block_below_spread: nextEnabled,
    });
  } catch (err) {
    console.error('Update margin protection error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/routing-auto-switch', async (req, res) => {
  try {
    const enabled = await getAutoSwitchHighestMarginSetting();
    return res.status(200).json({
      status: 'OK',
      auto_switch_highest_margin: enabled,
      platform_spread_percent: PLATFORM_SPREAD_PERCENT,
    });
  } catch (err) {
    console.error('Get routing auto-switch error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.put('/routing-auto-switch', async (req, res) => {
  try {
    const current = await getAutoSwitchHighestMarginSetting();
    const nextEnabled = parseBooleanFlag(req.body?.auto_switch_highest_margin, current);
    await setAutoSwitchHighestMarginSetting(nextEnabled);
    return res.status(200).json({
      status: 'OK',
      auto_switch_highest_margin: nextEnabled,
      platform_spread_percent: PLATFORM_SPREAD_PERCENT,
    });
  } catch (err) {
    console.error('Update routing auto-switch error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/vendor-margins/reset-cooldown', async (req, res) => {
  const ruleId = Number(req.body?.rule_id ?? req.body?.id);
  const vendorId = Number(req.body?.vendor_id);
  const operatorCode = String(req.body?.operator_code ?? req.body?.operator_id ?? '')
    .trim()
    .toUpperCase();

  if (
    (!Number.isInteger(ruleId) || ruleId <= 0) &&
    (!Number.isInteger(vendorId) || vendorId <= 0 || !operatorCode)
  ) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid rule_id or (vendor_id and operator_code) are required',
    });
  }

  try {
    await ensureVendorMarginProtectionSchema();
    const whereSql =
      Number.isInteger(ruleId) && ruleId > 0
        ? 'id = ?'
        : "vendor_id = ? AND UPPER(TRIM(COALESCE(NULLIF(operator_id, ''), operator_code))) = ?";
    const whereParams =
      Number.isInteger(ruleId) && ruleId > 0 ? [ruleId] : [vendorId, operatorCode];

    const [result] = await pool.execute(
      `UPDATE vendor_operator_margins
       SET consecutive_failures = 0, cooldown_until = NULL
       WHERE ${whereSql}`,
      whereParams
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Vendor-operator margin record not found',
      });
    }

    const selectWhere =
      Number.isInteger(ruleId) && ruleId > 0
        ? 'vom.id = ?'
        : "vom.vendor_id = ? AND UPPER(TRIM(COALESCE(NULLIF(vom.operator_id, ''), vom.operator_code))) = ?";
    const [rows] = await pool.execute(
      `SELECT vom.*, v.name AS vendor_name, v.priority AS vendor_priority, v.is_active AS vendor_is_active,
              v.balance_inr, v.v_bal_inr
       FROM vendor_operator_margins vom
       JOIN vendors v ON v.id = vom.vendor_id
       WHERE ${selectWhere}
       LIMIT 1`,
      whereParams
    );

    const targetOp = operatorCode || rows[0]?.operator_id || rows[0]?.operator_code;
    await invalidateLiveOpStatsCache(targetOp);

    return res.status(200).json({
      status: 'OK',
      vendor_margin: formatVendorMargin(rows[0]),
    });
  } catch (err) {
    console.error('Reset vendor cooldown error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.get('/routing-alerts', async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT ra.id, ra.operator_code, ra.from_vendor_id, ra.to_vendor_id, ra.reason, ra.created_at,
              fv.name AS from_vendor_name, tv.name AS to_vendor_name
       FROM routing_alerts ra
       LEFT JOIN vendors fv ON fv.id = ra.from_vendor_id
       LEFT JOIN vendors tv ON tv.id = ra.to_vendor_id
       ORDER BY ra.created_at DESC, ra.id DESC
       LIMIT 20`
    );

    return res.status(200).json({
      status: 'OK',
      alerts: rows,
    });
  } catch (err) {
    console.error('List routing alerts error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.use(switchAdvancedRoutes);

module.exports = router;
