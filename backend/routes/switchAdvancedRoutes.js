const express = require('express');
const pool = require('../config/db');
const { ensureRoutingRulesTable } = require('../services/routingService');

const router = express.Router();

const VALID_SIMPLE_MODES = new Set(['AUTO', 'MANUAL']);
const VALID_BLOCK_TYPES = new Set(['USER', 'OPERATOR', 'AMOUNT', 'CALLBACK']);
const VALID_BLOCK_ACTIONS = new Set(['BLOCK', 'FORCE_CALLBACK', 'ROUTE_TO_BACKUP']);
const VALID_STOP_ACTIONS = new Set(['AUTO_FAILOVER', 'STOP_ROUTE', 'DISABLE_VENDOR']);

function toPositiveIdOrNull(val) {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  return Number.isInteger(n) && n > 0 ? n : NaN;
}

function toNumberOrNull(val) {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}

// 1. Operator / Circle Switch
router.get('/switches/operator-circle', async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT ocs.*, pv.name AS primary_vendor_name, bv.name AS backup_vendor_name
       FROM operator_circle_switches ocs
       LEFT JOIN vendors pv ON pv.id = ocs.primary_vendor_id
       LEFT JOIN vendors bv ON bv.id = ocs.backup_vendor_id
       ORDER BY ocs.operator ASC, CASE WHEN ocs.circle = 'ALL' THEN 0 ELSE 1 END, ocs.circle ASC`
    );
    return res.status(200).json({
      status: 'OK',
      switches: rows.map((r) => ({ ...r, is_active: Boolean(r.is_active) })),
    });
  } catch (err) {
    console.error('List operator-circle switches error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/switches/operator-circle', async (req, res) => {
  const operator = String(req.body?.operator || '').trim().toUpperCase();
  const circle = String(req.body?.circle || 'ALL').trim() || 'ALL';
  const primaryVendorId = toPositiveIdOrNull(req.body?.primary_vendor_id);
  const backupVendorId = toPositiveIdOrNull(req.body?.backup_vendor_id);
  const routingMode = String(req.body?.routing_mode || 'AUTO').trim().toUpperCase();
  const isActive = req.body?.is_active === false || req.body?.is_active === 0 ? 0 : 1;

  if (!operator || Number.isNaN(primaryVendorId) || Number.isNaN(backupVendorId)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid operator and vendor IDs are required',
    });
  }
  if (!VALID_SIMPLE_MODES.has(routingMode)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'routing_mode must be AUTO or MANUAL',
    });
  }

  try {
    await pool.execute(
      `INSERT INTO operator_circle_switches (operator, circle, primary_vendor_id, backup_vendor_id, routing_mode, is_active)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         primary_vendor_id = VALUES(primary_vendor_id),
         backup_vendor_id = VALUES(backup_vendor_id),
         routing_mode = VALUES(routing_mode),
         is_active = VALUES(is_active)`,
      [operator, circle, primaryVendorId, backupVendorId, routingMode, isActive]
    );
    const [rows] = await pool.execute(
      `SELECT ocs.*, pv.name AS primary_vendor_name, bv.name AS backup_vendor_name
       FROM operator_circle_switches ocs
       LEFT JOIN vendors pv ON pv.id = ocs.primary_vendor_id
       LEFT JOIN vendors bv ON bv.id = ocs.backup_vendor_id
       WHERE ocs.operator = ? AND ocs.circle = ?
       LIMIT 1`,
      [operator, circle]
    );
    return res.status(201).json({
      status: 'OK',
      switch: { ...rows[0], is_active: Boolean(rows[0].is_active) },
    });
  } catch (err) {
    console.error('Save operator-circle switch error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.put('/switches/operator-circle/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid switch ID is required' });
  }

  try {
    const [existingRows] = await pool.execute(
      'SELECT * FROM operator_circle_switches WHERE id = ? LIMIT 1',
      [id]
    );
    if (existingRows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Switch rule not found' });
    }
    const cur = existingRows[0];

    const operator =
      req.body?.operator !== undefined
        ? String(req.body.operator).trim().toUpperCase()
        : cur.operator;
    const circle =
      req.body?.circle !== undefined ? String(req.body.circle || 'ALL').trim() || 'ALL' : cur.circle;
    const primaryVendorId =
      req.body?.primary_vendor_id !== undefined
        ? toPositiveIdOrNull(req.body.primary_vendor_id)
        : cur.primary_vendor_id;
    const backupVendorId =
      req.body?.backup_vendor_id !== undefined
        ? toPositiveIdOrNull(req.body.backup_vendor_id)
        : cur.backup_vendor_id;
    const routingMode =
      req.body?.routing_mode !== undefined
        ? String(req.body.routing_mode).trim().toUpperCase()
        : cur.routing_mode;
    const isActive =
      req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : cur.is_active;

    if (!operator || Number.isNaN(primaryVendorId) || Number.isNaN(backupVendorId)) {
      return res.status(400).json({ status: 'ERROR', message: 'Invalid operator or vendor ID' });
    }
    if (!VALID_SIMPLE_MODES.has(routingMode)) {
      return res.status(400).json({ status: 'ERROR', message: 'routing_mode must be AUTO or MANUAL' });
    }

    await pool.execute(
      `UPDATE operator_circle_switches
       SET operator = ?, circle = ?, primary_vendor_id = ?, backup_vendor_id = ?, routing_mode = ?, is_active = ?
       WHERE id = ?`,
      [operator, circle, primaryVendorId, backupVendorId, routingMode, isActive, id]
    );

    const [rows] = await pool.execute(
      `SELECT ocs.*, pv.name AS primary_vendor_name, bv.name AS backup_vendor_name
       FROM operator_circle_switches ocs
       LEFT JOIN vendors pv ON pv.id = ocs.primary_vendor_id
       LEFT JOIN vendors bv ON bv.id = ocs.backup_vendor_id
       WHERE ocs.id = ?
       LIMIT 1`,
      [id]
    );
    return res.status(200).json({
      status: 'OK',
      switch: { ...rows[0], is_active: Boolean(rows[0].is_active) },
    });
  } catch (err) {
    console.error('Update operator-circle switch error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.delete('/switches/operator-circle/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid switch ID is required' });
  }
  try {
    const [result] = await pool.execute('DELETE FROM operator_circle_switches WHERE id = ?', [id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Switch rule not found' });
    }
    return res.status(200).json({ status: 'OK', deleted: true });
  } catch (err) {
    console.error('Delete operator-circle switch error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// 2. Common Switch (bulk apply to all circles for an operator)
router.post('/switches/common', async (req, res) => {
  const operator = String(req.body?.operator || '').trim().toUpperCase();
  const primaryVendorId = toPositiveIdOrNull(req.body?.primary_vendor_id);
  const backupVendorId = toPositiveIdOrNull(req.body?.backup_vendor_id);
  const routingMode = String(req.body?.routing_mode || 'AUTO').trim().toUpperCase();

  if (!operator || !primaryVendorId || Number.isNaN(primaryVendorId) || Number.isNaN(backupVendorId)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid operator and primary_vendor_id are required',
    });
  }
  if (!VALID_SIMPLE_MODES.has(routingMode)) {
    return res.status(400).json({ status: 'ERROR', message: 'routing_mode must be AUTO or MANUAL' });
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    await conn.execute(
      `INSERT INTO operator_circle_switches (operator, circle, primary_vendor_id, backup_vendor_id, routing_mode, is_active)
       VALUES (?, 'ALL', ?, ?, ?, 1)
       ON DUPLICATE KEY UPDATE
         primary_vendor_id = VALUES(primary_vendor_id),
         backup_vendor_id = VALUES(backup_vendor_id),
         routing_mode = VALUES(routing_mode),
         is_active = 1`,
      [operator, primaryVendorId, backupVendorId, routingMode]
    );

    const [updCircle] = await conn.execute(
      `UPDATE operator_circle_switches
       SET primary_vendor_id = ?,
           backup_vendor_id = COALESCE(?, backup_vendor_id),
           routing_mode = ?,
           is_active = 1
       WHERE operator = ?`,
      [primaryVendorId, backupVendorId, routingMode, operator]
    );

    await conn.execute(
      `UPDATE operator_switches
       SET primary_vendor_id = ?,
           backup_vendor_id = COALESCE(?, backup_vendor_id),
           routing_mode = ?
       WHERE operator_code = ?`,
      [
        primaryVendorId,
        backupVendorId,
        routingMode === 'MANUAL' ? 'MANUAL' : 'AUTO_FAILOVER',
        operator,
      ]
    );

    await conn.commit();
    return res.status(200).json({
      status: 'OK',
      message: `Applied ${routingMode} routing on Vendor #${primaryVendorId} across ${updCircle.affectedRows} circle switch(es) for ${operator}.`,
      updated_rows: updCircle.affectedRows,
    });
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_) {
        // Ignore rollback error
      }
    }
    console.error('Common switch error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  } finally {
    if (conn) conn.release();
  }
});

// 3. Replace Switch (replace from_vendor_id with to_vendor_id everywhere)
router.post('/switches/replace', async (req, res) => {
  const fromVendorId = Number(req.body?.from_vendor_id);
  const toVendorId = Number(req.body?.to_vendor_id);

  if (
    !Number.isInteger(fromVendorId) ||
    fromVendorId <= 0 ||
    !Number.isInteger(toVendorId) ||
    toVendorId <= 0 ||
    fromVendorId === toVendorId
  ) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid distinct from_vendor_id and to_vendor_id are required',
    });
  }

  let conn;
  try {
    const [vendorCheck] = await pool.execute('SELECT id, name FROM vendors WHERE id IN (?, ?)', [
      fromVendorId,
      toVendorId,
    ]);
    if (vendorCheck.length < 2) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Both source and target vendors must exist',
      });
    }

    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [ocsPrimary] = await conn.execute(
      `UPDATE operator_circle_switches SET primary_vendor_id = ? WHERE primary_vendor_id = ?`,
      [toVendorId, fromVendorId]
    );
    const [ocsBackup] = await conn.execute(
      `UPDATE operator_circle_switches SET backup_vendor_id = ? WHERE backup_vendor_id = ?`,
      [toVendorId, fromVendorId]
    );

    // Handle unique constraint (operator, circle, vendor_id) in vendor_backup_routes safely
    const [dupBackups] = await conn.execute(
      `SELECT v1.id
       FROM vendor_backup_routes v1
       JOIN vendor_backup_routes v2
         ON v1.operator = v2.operator AND v1.circle = v2.circle AND v2.vendor_id = ?
       WHERE v1.vendor_id = ?`,
      [toVendorId, fromVendorId]
    );
    for (const d of dupBackups) {
      await conn.execute('DELETE FROM vendor_backup_routes WHERE id = ?', [d.id]);
    }
    const [vbrUpd] = await conn.execute(
      `UPDATE vendor_backup_routes SET vendor_id = ? WHERE vendor_id = ?`,
      [toVendorId, fromVendorId]
    );

    const [osPrimary] = await conn.execute(
      `UPDATE operator_switches SET primary_vendor_id = ? WHERE primary_vendor_id = ?`,
      [toVendorId, fromVendorId]
    );
    const [osBackup] = await conn.execute(
      `UPDATE operator_switches SET backup_vendor_id = ? WHERE backup_vendor_id = ?`,
      [toVendorId, fromVendorId]
    );

    await conn.commit();

    const updatedOperatorCircle = ocsPrimary.affectedRows + ocsBackup.affectedRows;
    const updatedBackupRoutes = vbrUpd.affectedRows + dupBackups.length;
    const updatedOperatorSwitches = osPrimary.affectedRows + osBackup.affectedRows;
    const totalUpdated = updatedOperatorCircle + updatedBackupRoutes + updatedOperatorSwitches;

    return res.status(200).json({
      status: 'OK',
      updated_operator_circle: updatedOperatorCircle,
      updated_backup_routes: updatedBackupRoutes,
      updated_operator_switches: updatedOperatorSwitches,
      total_updated: totalUpdated,
      message: `Replaced vendor across ${totalUpdated} route entry(ies).`,
    });
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_) {
        // Ignore rollback error
      }
    }
    console.error('Replace switch error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  } finally {
    if (conn) conn.release();
  }
});

// 4. Block / Callback Route
router.get('/switches/blocks', async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT rb.*, u.name AS user_name, v.name AS vendor_name
       FROM route_blocks rb
       LEFT JOIN users u ON u.id = rb.user_id
       LEFT JOIN vendors v ON v.id = rb.vendor_id
       ORDER BY rb.id DESC`
    );
    return res.status(200).json({
      status: 'OK',
      blocks: rows.map((r) => ({
        ...r,
        min_amount: r.min_amount !== null ? Number(r.min_amount) : null,
        max_amount: r.max_amount !== null ? Number(r.max_amount) : null,
        is_active: Boolean(r.is_active),
      })),
    });
  } catch (err) {
    console.error('List route blocks error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/switches/blocks', async (req, res) => {
  const blockType = String(req.body?.block_type || '').trim().toUpperCase();
  const userId = toPositiveIdOrNull(req.body?.user_id);
  const operator = req.body?.operator ? String(req.body.operator).trim().toUpperCase() : null;
  const minAmount = toNumberOrNull(req.body?.min_amount);
  const maxAmount = toNumberOrNull(req.body?.max_amount);
  const vendorId = toPositiveIdOrNull(req.body?.vendor_id);
  const action = String(req.body?.action || 'BLOCK').trim().toUpperCase();
  const isActive = req.body?.is_active === false || req.body?.is_active === 0 ? 0 : 1;
  const remark = req.body?.remark ? String(req.body.remark).trim().slice(0, 255) : null;

  if (!VALID_BLOCK_TYPES.has(blockType) || !VALID_BLOCK_ACTIONS.has(action)) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid block_type and action required' });
  }
  if (
    Number.isNaN(userId) ||
    Number.isNaN(vendorId) ||
    Number.isNaN(minAmount) ||
    Number.isNaN(maxAmount)
  ) {
    return res.status(400).json({ status: 'ERROR', message: 'Invalid numeric fields' });
  }

  try {
    const [result] = await pool.execute(
      `INSERT INTO route_blocks (block_type, user_id, operator, min_amount, max_amount, vendor_id, action, is_active, remark)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [blockType, userId, operator, minAmount, maxAmount, vendorId, action, isActive, remark]
    );
    const [rows] = await pool.execute(
      `SELECT rb.*, u.name AS user_name, v.name AS vendor_name
       FROM route_blocks rb
       LEFT JOIN users u ON u.id = rb.user_id
       LEFT JOIN vendors v ON v.id = rb.vendor_id
       WHERE rb.id = ? LIMIT 1`,
      [result.insertId]
    );
    return res.status(201).json({
      status: 'OK',
      block: { ...rows[0], is_active: Boolean(rows[0].is_active) },
    });
  } catch (err) {
    console.error('Create route block error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.put('/switches/blocks/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid block ID is required' });
  }

  try {
    const [existingRows] = await pool.execute('SELECT * FROM route_blocks WHERE id = ? LIMIT 1', [id]);
    if (existingRows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Block rule not found' });
    }
    const cur = existingRows[0];

    const blockType =
      req.body?.block_type !== undefined
        ? String(req.body.block_type).trim().toUpperCase()
        : cur.block_type;
    const userId =
      req.body?.user_id !== undefined ? toPositiveIdOrNull(req.body.user_id) : cur.user_id;
    const operator =
      req.body?.operator !== undefined
        ? req.body.operator
          ? String(req.body.operator).trim().toUpperCase()
          : null
        : cur.operator;
    const minAmount =
      req.body?.min_amount !== undefined ? toNumberOrNull(req.body.min_amount) : cur.min_amount;
    const maxAmount =
      req.body?.max_amount !== undefined ? toNumberOrNull(req.body.max_amount) : cur.max_amount;
    const vendorId =
      req.body?.vendor_id !== undefined ? toPositiveIdOrNull(req.body.vendor_id) : cur.vendor_id;
    const action =
      req.body?.action !== undefined ? String(req.body.action).trim().toUpperCase() : cur.action;
    const isActive =
      req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : cur.is_active;
    const remark =
      req.body?.remark !== undefined
        ? req.body.remark
          ? String(req.body.remark).trim().slice(0, 255)
          : null
        : cur.remark;

    if (!VALID_BLOCK_TYPES.has(blockType) || !VALID_BLOCK_ACTIONS.has(action)) {
      return res.status(400).json({ status: 'ERROR', message: 'Invalid block_type or action' });
    }

    await pool.execute(
      `UPDATE route_blocks
       SET block_type = ?, user_id = ?, operator = ?, min_amount = ?, max_amount = ?,
           vendor_id = ?, action = ?, is_active = ?, remark = ?
       WHERE id = ?`,
      [blockType, userId, operator, minAmount, maxAmount, vendorId, action, isActive, remark, id]
    );

    const [rows] = await pool.execute(
      `SELECT rb.*, u.name AS user_name, v.name AS vendor_name
       FROM route_blocks rb
       LEFT JOIN users u ON u.id = rb.user_id
       LEFT JOIN vendors v ON v.id = rb.vendor_id
       WHERE rb.id = ? LIMIT 1`,
      [id]
    );
    return res.status(200).json({
      status: 'OK',
      block: { ...rows[0], is_active: Boolean(rows[0].is_active) },
    });
  } catch (err) {
    console.error('Update route block error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.delete('/switches/blocks/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid block ID is required' });
  }
  try {
    const [result] = await pool.execute('DELETE FROM route_blocks WHERE id = ?', [id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Block rule not found' });
    }
    return res.status(200).json({ status: 'OK', deleted: true });
  } catch (err) {
    console.error('Delete route block error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// 5. Stop Route Message
router.get('/switches/stop-messages', async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT srm.*, v.name AS vendor_name
       FROM stop_route_messages srm
       LEFT JOIN vendors v ON v.id = srm.vendor_id
       ORDER BY srm.id DESC`
    );
    return res.status(200).json({
      status: 'OK',
      stop_messages: rows.map((r) => ({ ...r, is_active: Boolean(r.is_active) })),
    });
  } catch (err) {
    console.error('List stop route messages error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/switches/stop-messages', async (req, res) => {
  const vendorId = toPositiveIdOrNull(req.body?.vendor_id);
  const matchKeyword = String(req.body?.match_keyword || '').trim().slice(0, 150);
  const action = String(req.body?.action || 'AUTO_FAILOVER').trim().toUpperCase();
  const isActive = req.body?.is_active === false || req.body?.is_active === 0 ? 0 : 1;

  if (!matchKeyword || Number.isNaN(vendorId) || !VALID_STOP_ACTIONS.has(action)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid match_keyword and action are required',
    });
  }

  try {
    const [result] = await pool.execute(
      `INSERT INTO stop_route_messages (vendor_id, match_keyword, action, is_active)
       VALUES (?, ?, ?, ?)`,
      [vendorId, matchKeyword, action, isActive]
    );
    const [rows] = await pool.execute(
      `SELECT srm.*, v.name AS vendor_name
       FROM stop_route_messages srm
       LEFT JOIN vendors v ON v.id = srm.vendor_id
       WHERE srm.id = ? LIMIT 1`,
      [result.insertId]
    );
    return res.status(201).json({
      status: 'OK',
      stop_message: { ...rows[0], is_active: Boolean(rows[0].is_active) },
    });
  } catch (err) {
    console.error('Create stop route message error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.put('/switches/stop-messages/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid rule ID is required' });
  }

  try {
    const [existingRows] = await pool.execute(
      'SELECT * FROM stop_route_messages WHERE id = ? LIMIT 1',
      [id]
    );
    if (existingRows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Stop message rule not found' });
    }
    const cur = existingRows[0];

    const vendorId =
      req.body?.vendor_id !== undefined ? toPositiveIdOrNull(req.body.vendor_id) : cur.vendor_id;
    const matchKeyword =
      req.body?.match_keyword !== undefined
        ? String(req.body.match_keyword).trim().slice(0, 150)
        : cur.match_keyword;
    const action =
      req.body?.action !== undefined ? String(req.body.action).trim().toUpperCase() : cur.action;
    const isActive =
      req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : cur.is_active;

    if (!matchKeyword || Number.isNaN(vendorId) || !VALID_STOP_ACTIONS.has(action)) {
      return res.status(400).json({ status: 'ERROR', message: 'Invalid rule values' });
    }

    await pool.execute(
      `UPDATE stop_route_messages SET vendor_id = ?, match_keyword = ?, action = ?, is_active = ? WHERE id = ?`,
      [vendorId, matchKeyword, action, isActive, id]
    );
    const [rows] = await pool.execute(
      `SELECT srm.*, v.name AS vendor_name
       FROM stop_route_messages srm
       LEFT JOIN vendors v ON v.id = srm.vendor_id
       WHERE srm.id = ? LIMIT 1`,
      [id]
    );
    return res.status(200).json({
      status: 'OK',
      stop_message: { ...rows[0], is_active: Boolean(rows[0].is_active) },
    });
  } catch (err) {
    console.error('Update stop route message error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.delete('/switches/stop-messages/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid rule ID is required' });
  }
  try {
    const [result] = await pool.execute('DELETE FROM stop_route_messages WHERE id = ?', [id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Stop message rule not found' });
    }
    return res.status(200).json({ status: 'OK', deleted: true });
  } catch (err) {
    console.error('Delete stop route message error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// 6. BackUp Route
router.get('/switches/backup-routes', async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT vbr.*, v.name AS vendor_name, v.is_active AS vendor_is_active
       FROM vendor_backup_routes vbr
       JOIN vendors v ON v.id = vbr.vendor_id
       ORDER BY vbr.operator ASC, CASE WHEN vbr.circle = 'ALL' THEN 0 ELSE 1 END, vbr.circle ASC, vbr.priority ASC, vbr.id ASC`
    );
    return res.status(200).json({
      status: 'OK',
      backup_routes: rows.map((r) => ({
        ...r,
        priority: Number(r.priority),
        is_active: Boolean(r.is_active),
        vendor_is_active: Boolean(r.vendor_is_active),
      })),
    });
  } catch (err) {
    console.error('List backup routes error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/switches/backup-routes', async (req, res) => {
  const operator = String(req.body?.operator || '').trim().toUpperCase();
  const circle = String(req.body?.circle || 'ALL').trim() || 'ALL';
  const vendorId = Number(req.body?.vendor_id);
  const priority = Number(req.body?.priority || 1);
  const routingMode = String(req.body?.routing_mode || 'AUTO').trim().toUpperCase();
  const isActive = req.body?.is_active === false || req.body?.is_active === 0 ? 0 : 1;

  if (!operator || !Number.isInteger(vendorId) || vendorId <= 0 || !Number.isInteger(priority) || priority < 1) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid operator, vendor_id, and positive priority are required',
    });
  }
  if (!VALID_SIMPLE_MODES.has(routingMode)) {
    return res.status(400).json({ status: 'ERROR', message: 'routing_mode must be AUTO or MANUAL' });
  }

  try {
    await pool.execute(
      `INSERT INTO vendor_backup_routes (operator, circle, vendor_id, priority, routing_mode, is_active)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         priority = VALUES(priority),
         routing_mode = VALUES(routing_mode),
         is_active = VALUES(is_active)`,
      [operator, circle, vendorId, priority, routingMode, isActive]
    );
    const [rows] = await pool.execute(
      `SELECT vbr.*, v.name AS vendor_name, v.is_active AS vendor_is_active
       FROM vendor_backup_routes vbr
       JOIN vendors v ON v.id = vbr.vendor_id
       WHERE vbr.operator = ? AND vbr.circle = ? AND vbr.vendor_id = ?
       LIMIT 1`,
      [operator, circle, vendorId]
    );
    return res.status(201).json({
      status: 'OK',
      backup_route: { ...rows[0], priority: Number(rows[0].priority), is_active: Boolean(rows[0].is_active) },
    });
  } catch (err) {
    console.error('Create backup route error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.put('/switches/backup-routes/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid backup route ID is required' });
  }

  try {
    const [existingRows] = await pool.execute(
      'SELECT * FROM vendor_backup_routes WHERE id = ? LIMIT 1',
      [id]
    );
    if (existingRows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Backup route not found' });
    }
    const cur = existingRows[0];

    const operator =
      req.body?.operator !== undefined
        ? String(req.body.operator).trim().toUpperCase()
        : cur.operator;
    const circle =
      req.body?.circle !== undefined ? String(req.body.circle || 'ALL').trim() || 'ALL' : cur.circle;
    const vendorId =
      req.body?.vendor_id !== undefined ? Number(req.body.vendor_id) : Number(cur.vendor_id);
    const priority =
      req.body?.priority !== undefined ? Number(req.body.priority) : Number(cur.priority);
    const routingMode =
      req.body?.routing_mode !== undefined
        ? String(req.body.routing_mode).trim().toUpperCase()
        : cur.routing_mode;
    const isActive =
      req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : cur.is_active;

    if (!operator || !Number.isInteger(vendorId) || vendorId <= 0 || !Number.isInteger(priority) || priority < 1) {
      return res.status(400).json({ status: 'ERROR', message: 'Invalid operator, vendor_id, or priority' });
    }
    if (!VALID_SIMPLE_MODES.has(routingMode)) {
      return res.status(400).json({ status: 'ERROR', message: 'routing_mode must be AUTO or MANUAL' });
    }

    await pool.execute(
      `UPDATE vendor_backup_routes
       SET operator = ?, circle = ?, vendor_id = ?, priority = ?, routing_mode = ?, is_active = ?
       WHERE id = ?`,
      [operator, circle, vendorId, priority, routingMode, isActive, id]
    );
    const [rows] = await pool.execute(
      `SELECT vbr.*, v.name AS vendor_name, v.is_active AS vendor_is_active
       FROM vendor_backup_routes vbr
       JOIN vendors v ON v.id = vbr.vendor_id
       WHERE vbr.id = ? LIMIT 1`,
      [id]
    );
    return res.status(200).json({
      status: 'OK',
      backup_route: { ...rows[0], priority: Number(rows[0].priority), is_active: Boolean(rows[0].is_active) },
    });
  } catch (err) {
    console.error('Update backup route error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.delete('/switches/backup-routes/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid backup route ID is required' });
  }
  try {
    const [result] = await pool.execute('DELETE FROM vendor_backup_routes WHERE id = ?', [id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Backup route not found' });
    }
    return res.status(200).json({ status: 'OK', deleted: true });
  } catch (err) {
    console.error('Delete backup route error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// 6. Common Route Setting (routing_rules)
function formatRoutingRuleRow(row) {
  return {
    id: row.id,
    status: row.status,
    is_active: row.status === 'active',
    operator_id: row.operator_id,
    circle: row.circle,
    vendor_id: Number(row.vendor_id),
    vendor_name: row.vendor_name || null,
    vendor_is_active: row.vendor_is_active !== undefined ? Boolean(row.vendor_is_active) : true,
    min_amount: Number(row.min_amount),
    max_amount: Number(row.max_amount),
    priority: Number(row.priority),
    created_at: row.created_at,
  };
}

function normalizeRuleStatus(input, fallback = 'active') {
  if (input === undefined || input === null || input === '') return fallback;
  if (typeof input === 'boolean') return input ? 'active' : 'inactive';
  const normalized = String(input).trim().toLowerCase();
  if (normalized === 'active' || normalized === 'on' || normalized === '1' || normalized === 'true') {
    return 'active';
  }
  if (
    normalized === 'inactive' ||
    normalized === 'off' ||
    normalized === '0' ||
    normalized === 'false'
  ) {
    return 'inactive';
  }
  return null;
}

router.get('/routing-rules', async (req, res) => {
  try {
    await ensureRoutingRulesTable();

    const conditions = [];
    const params = [];

    const opFilter =
      typeof req.query.operator_id === 'string' ? req.query.operator_id.trim().toUpperCase() : '';
    if (opFilter && opFilter !== 'ALL') {
      conditions.push('UPPER(rr.operator_id) = ?');
      params.push(opFilter);
    }

    const circleFilter =
      typeof req.query.circle === 'string' ? req.query.circle.trim() : '';
    if (circleFilter && circleFilter.toLowerCase() !== 'all_filter') {
      conditions.push('LOWER(rr.circle) = LOWER(?)');
      params.push(circleFilter);
    }

    const statusFilter =
      typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : '';
    if (statusFilter === 'active' || statusFilter === 'inactive') {
      conditions.push('rr.status = ?');
      params.push(statusFilter);
    }

    const vendorFilter = Number(req.query.vendor_id);
    if (Number.isInteger(vendorFilter) && vendorFilter > 0) {
      conditions.push('rr.vendor_id = ?');
      params.push(vendorFilter);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows] = await pool.query(
      `SELECT rr.*, v.name AS vendor_name, v.is_active AS vendor_is_active
       FROM routing_rules rr
       LEFT JOIN vendors v ON v.id = rr.vendor_id
       ${whereSql}
       ORDER BY rr.operator_id ASC, rr.priority ASC, rr.id ASC`,
      params
    );

    return res.status(200).json({
      status: 'OK',
      rules: rows.map(formatRoutingRuleRow),
    });
  } catch (err) {
    console.error('List routing rules error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/routing-rules', async (req, res) => {
  try {
    await ensureRoutingRulesTable();

    const operatorId = String(req.body?.operator_id || req.body?.operator || '')
      .trim()
      .toUpperCase()
      .slice(0, 64);
    const circleRaw = String(req.body?.circle ?? 'All').trim();
    const circle = (circleRaw && circleRaw.toLowerCase() !== 'all' ? circleRaw : 'All').slice(0, 64);
    const vendorId = Number(req.body?.vendor_id);
    const minAmount = Math.round(Number(req.body?.min_amount ?? 1) * 100) / 100;
    const maxAmount = Math.round(Number(req.body?.max_amount ?? 100000) * 100) / 100;
    const priority = parseInt(req.body?.priority ?? 0, 10);
    const status = normalizeRuleStatus(req.body?.status, 'active');

    if (!operatorId) {
      return res.status(400).json({ status: 'ERROR', message: 'Operator is required' });
    }
    if (!Number.isInteger(vendorId) || vendorId <= 0) {
      return res.status(400).json({ status: 'ERROR', message: 'Valid Vendor is required' });
    }
    if (!Number.isFinite(minAmount) || minAmount < 0 || !Number.isFinite(maxAmount) || maxAmount < minAmount) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'Valid min_amount (>= 0) and max_amount (>= min_amount) are required',
      });
    }
    if (!Number.isInteger(priority)) {
      return res.status(400).json({ status: 'ERROR', message: 'Priority must be an integer' });
    }
    if (!status) {
      return res.status(400).json({ status: 'ERROR', message: 'Status must be active or inactive' });
    }

    const [vendorRows] = await pool.execute('SELECT id FROM vendors WHERE id = ? LIMIT 1', [vendorId]);
    if (vendorRows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Selected vendor not found' });
    }

    const [insertRes] = await pool.execute(
      `INSERT INTO routing_rules
         (status, operator_id, circle, vendor_id, min_amount, max_amount, priority)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [status, operatorId, circle, vendorId, minAmount, maxAmount, priority]
    );

    const [rows] = await pool.execute(
      `SELECT rr.*, v.name AS vendor_name, v.is_active AS vendor_is_active
       FROM routing_rules rr
       LEFT JOIN vendors v ON v.id = rr.vendor_id
       WHERE rr.id = ? LIMIT 1`,
      [insertRes.insertId]
    );

    return res.status(201).json({
      status: 'OK',
      rule: formatRoutingRuleRow(rows[0]),
    });
  } catch (err) {
    console.error('Create routing rule error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.put('/routing-rules/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid routing rule ID is required' });
  }

  try {
    await ensureRoutingRulesTable();
    const [existing] = await pool.execute('SELECT * FROM routing_rules WHERE id = ? LIMIT 1', [id]);
    if (existing.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Routing rule not found' });
    }
    const cur = existing[0];

    const operatorId =
      req.body?.operator_id !== undefined || req.body?.operator !== undefined
        ? String(req.body.operator_id ?? req.body.operator).trim().toUpperCase().slice(0, 64)
        : cur.operator_id;
    const rawCircle =
      req.body?.circle !== undefined ? String(req.body.circle || 'All').trim() : cur.circle;
    const circle = (rawCircle.toLowerCase() === 'all' ? 'All' : rawCircle).slice(0, 64) || 'All';
    const vendorId =
      req.body?.vendor_id !== undefined ? Number(req.body.vendor_id) : Number(cur.vendor_id);
    const minAmount =
      req.body?.min_amount !== undefined
        ? Math.round(Number(req.body.min_amount) * 100) / 100
        : Number(cur.min_amount);
    const maxAmount =
      req.body?.max_amount !== undefined
        ? Math.round(Number(req.body.max_amount) * 100) / 100
        : Number(cur.max_amount);
    const priority =
      req.body?.priority !== undefined ? parseInt(req.body.priority, 10) : Number(cur.priority);
    const status =
      req.body?.status !== undefined ? normalizeRuleStatus(req.body.status, null) : cur.status;

    if (!operatorId) {
      return res.status(400).json({ status: 'ERROR', message: 'Operator is required' });
    }
    if (!Number.isInteger(vendorId) || vendorId <= 0) {
      return res.status(400).json({ status: 'ERROR', message: 'Valid Vendor is required' });
    }
    if (!Number.isFinite(minAmount) || minAmount < 0 || !Number.isFinite(maxAmount) || maxAmount < minAmount) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'Valid min_amount (>= 0) and max_amount (>= min_amount) are required',
      });
    }
    if (!Number.isInteger(priority)) {
      return res.status(400).json({ status: 'ERROR', message: 'Priority must be an integer' });
    }
    if (!status) {
      return res.status(400).json({ status: 'ERROR', message: 'Status must be active or inactive' });
    }

    const [vendorRows] = await pool.execute('SELECT id FROM vendors WHERE id = ? LIMIT 1', [vendorId]);
    if (vendorRows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Selected vendor not found' });
    }

    await pool.execute(
      `UPDATE routing_rules
       SET status = ?, operator_id = ?, circle = ?, vendor_id = ?, min_amount = ?, max_amount = ?, priority = ?
       WHERE id = ?`,
      [status, operatorId, circle, vendorId, minAmount, maxAmount, priority, id]
    );

    const [rows] = await pool.execute(
      `SELECT rr.*, v.name AS vendor_name, v.is_active AS vendor_is_active
       FROM routing_rules rr
       LEFT JOIN vendors v ON v.id = rr.vendor_id
       WHERE rr.id = ? LIMIT 1`,
      [id]
    );

    return res.status(200).json({
      status: 'OK',
      rule: formatRoutingRuleRow(rows[0]),
    });
  } catch (err) {
    console.error('Update routing rule error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.patch('/routing-rules/:id/toggle', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid routing rule ID is required' });
  }

  try {
    await ensureRoutingRulesTable();
    const [existing] = await pool.execute('SELECT id, status FROM routing_rules WHERE id = ? LIMIT 1', [id]);
    if (existing.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Routing rule not found' });
    }

    const currentStatus = existing[0].status;
    const requested =
      req.body?.status !== undefined ? normalizeRuleStatus(req.body.status, null) : null;
    const nextStatus = requested || (currentStatus === 'active' ? 'inactive' : 'active');

    await pool.execute('UPDATE routing_rules SET status = ? WHERE id = ?', [nextStatus, id]);

    const [rows] = await pool.execute(
      `SELECT rr.*, v.name AS vendor_name, v.is_active AS vendor_is_active
       FROM routing_rules rr
       LEFT JOIN vendors v ON v.id = rr.vendor_id
       WHERE rr.id = ? LIMIT 1`,
      [id]
    );

    return res.status(200).json({
      status: 'OK',
      rule: formatRoutingRuleRow(rows[0]),
    });
  } catch (err) {
    console.error('Toggle routing rule error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.delete('/routing-rules/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid routing rule ID is required' });
  }

  try {
    await ensureRoutingRulesTable();
    const [result] = await pool.execute('DELETE FROM routing_rules WHERE id = ?', [id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Routing rule not found' });
    }
    return res.status(200).json({ status: 'OK', deleted: true });
  } catch (err) {
    console.error('Delete routing rule error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

module.exports = router;
