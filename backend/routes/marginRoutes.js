const express = require('express');
const pool = require('../config/db');
const { verifyToken, requireAdmin, requirePermission } = require('../middleware/auth');
const { emitMarginUpdated } = require('../services/socketService');

const router = express.Router();

function formatMargin(row) {
  return {
    id: row.id,
    operator_code: row.operator_code,
    commission_percent: Number(row.commission_percent),
    updated_at: row.updated_at,
  };
}

router.get('/margins', verifyToken, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      'SELECT id, operator_code, commission_percent, updated_at FROM operator_margins ORDER BY id ASC'
    );
    return res.status(200).json({
      status: 'OK',
      margins: rows.map(formatMargin),
    });
  } catch (err) {
    console.error('List margins error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.post('/admin/margins', verifyToken, requireAdmin, requirePermission('settings', 'edit'), async (req, res) => {
  const operatorCode = String(req.body?.operator_code || '').trim().toUpperCase();
  const parsedPercent = Number(req.body?.commission_percent ?? 0);
  const commissionPercent = Math.round(parsedPercent * 100) / 100;

  if (
    !operatorCode ||
    operatorCode.length > 32 ||
    !Number.isFinite(commissionPercent) ||
    commissionPercent < 0 ||
    commissionPercent > 100
  ) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid operator_code and commission_percent (0 to 100) are required',
    });
  }

  try {
    await pool.execute(
      `INSERT INTO operator_margins (operator_code, commission_percent)
       VALUES (?, ?)
       ON DUPLICATE KEY UPDATE commission_percent = VALUES(commission_percent)`,
      [operatorCode, commissionPercent]
    );

    const [rows] = await pool.execute(
      'SELECT id, operator_code, commission_percent, updated_at FROM operator_margins WHERE operator_code = ? LIMIT 1',
      [operatorCode]
    );

    const formatted = formatMargin(rows[0]);
    emitMarginUpdated({ source: 'operator_margin', margin: formatted }).catch(() => {});

    return res.status(200).json({
      status: 'OK',
      margin: formatted,
    });
  } catch (err) {
    console.error('Upsert margin error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.put('/admin/margins/:code', verifyToken, requireAdmin, requirePermission('settings', 'edit'), async (req, res) => {
  const operatorCode = String(req.params.code || '').trim().toUpperCase();
  const parsedPercent = Number(req.body?.commission_percent);
  const commissionPercent = Math.round(parsedPercent * 100) / 100;

  if (!operatorCode || !Number.isFinite(commissionPercent) || commissionPercent < 0 || commissionPercent > 100) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid operator code and commission_percent (0 to 100) are required',
    });
  }

  try {
    const [result] = await pool.execute(
      'UPDATE operator_margins SET commission_percent = ? WHERE operator_code = ?',
      [commissionPercent, operatorCode]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: `Margin slab for ${operatorCode} not found`,
      });
    }

    const [rows] = await pool.execute(
      'SELECT id, operator_code, commission_percent, updated_at FROM operator_margins WHERE operator_code = ? LIMIT 1',
      [operatorCode]
    );

    const formatted = formatMargin(rows[0]);
    emitMarginUpdated({ source: 'operator_margin', margin: formatted }).catch(() => {});

    return res.status(200).json({
      status: 'OK',
      margin: formatted,
    });
  } catch (err) {
    console.error('Update margin error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

module.exports = router;
