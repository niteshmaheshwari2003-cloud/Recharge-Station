const express = require('express');
const pool = require('../config/db');
const { verifyToken, requireAdmin, requireKycApproved } = require('../middleware/auth');
const { emitStockUpdated, emitMarginUpdated } = require('../services/socketService');
const {
  ensureOperatorStocksSetup,
  serializeStockRow,
  getFilteredStocks,
  findMatchingActiveStock,
  normalizeOperator,
} = require('../services/stockService');
const {
  getUserLiveOperatorStats,
  invalidateLiveOpStatsCache,
} = require('../services/vendorMarginService');

const router = express.Router();

function parseStockPayload(body = {}, existing = null) {
  const operator =
    body.operator !== undefined
      ? normalizeOperator(body.operator).slice(0, 50)
      : existing?.operator || '';
  const circle =
    body.circle !== undefined
      ? String(body.circle || 'ALL').trim().slice(0, 80) || 'ALL'
      : existing?.circle || 'ALL';
  const gstMode =
    body.gst_mode !== undefined
      ? String(body.gst_mode || 'P2P').trim().toUpperCase()
      : existing?.gst_mode || 'P2P';
  const type =
    body.type !== undefined
      ? String(body.type || 'Normal').trim().slice(0, 80) || 'Normal'
      : existing?.type || 'Normal';
  const marginPercent =
    body.margin_percent !== undefined
      ? Number.parseFloat(body.margin_percent)
      : Number.parseFloat(existing?.margin_percent ?? 0);
  const availableStock =
    body.available_stock !== undefined
      ? Number(body.available_stock)
      : Number(existing?.available_stock ?? 0);
  const minAmount =
    body.min_amount !== undefined ? parseInt(body.min_amount, 10) : Number(existing?.min_amount ?? 10);
  const maxAmount =
    body.max_amount !== undefined ? parseInt(body.max_amount, 10) : Number(existing?.max_amount ?? 5000);
  const status =
    body.status !== undefined
      ? String(body.status || 'ACTIVE').trim().toUpperCase()
      : existing?.status || 'ACTIVE';

  if (!operator) return { error: 'Operator is required.' };
  if (!['P2P', 'P2A'].includes(gstMode)) {
    return { error: 'gst_mode must be P2P or P2A.' };
  }
  if (!['ACTIVE', 'INACTIVE'].includes(status)) {
    return { error: 'status must be ACTIVE or INACTIVE.' };
  }
  if (!Number.isFinite(marginPercent) || marginPercent < 0 || marginPercent > 100) {
    return { error: 'margin_percent must be between 0 and 100.' };
  }
  if (!Number.isFinite(availableStock) || availableStock < 0) {
    return { error: 'available_stock must be >= 0.' };
  }
  if (!Number.isInteger(minAmount) || minAmount < 1) {
    return { error: 'min_amount must be an integer >= 1.' };
  }
  if (!Number.isInteger(maxAmount) || maxAmount < minAmount) {
    return { error: 'max_amount must be >= min_amount.' };
  }

  return {
    data: {
      operator,
      circle,
      gst_mode: gstMode,
      type,
      margin_percent: Number(marginPercent.toFixed(4)),
      available_stock: Math.round(availableStock * 100) / 100,
      min_amount: minAmount,
      max_amount: maxAmount,
      status,
    },
  };
}

// ---------- Retailer Read-Only Endpoints ----------

router.get('/retailer/stocks', verifyToken, requireKycApproved, async (req, res) => {
  try {
    const result = await getFilteredStocks(
      {
        operator: req.query.operator,
        circle: req.query.circle,
        type: req.query.type,
        gst_mode: req.query.gst_mode,
      },
      { activeOnly: true, includeVendorMargin: false }
    );
    return res.status(200).json({ status: 'OK', ...result });
  } catch (err) {
    console.error('Retailer stocks list error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/retailer/stocks/match', verifyToken, requireKycApproved, async (req, res) => {
  try {
    const operator = req.query.operator;
    const circle = req.query.circle || req.query.circle_id || null;
    const amount = Number(req.query.amount || 0);
    if (!operator || String(operator).trim() === '') {
      return res.status(200).json({ status: 'OK', match: null });
    }
    const [slotMatch, liveStats] = await Promise.all([
      findMatchingActiveStock({ operator, circle }),
      getUserLiveOperatorStats({
        userId: req.user.id,
        operatorId: operator,
        circleId: circle,
        amount: Number.isFinite(amount) && amount > 0 ? amount : 0,
      }),
    ]);
    const match = {
      ...(slotMatch || {}),
      operator: liveStats.operator_id,
      operator_name: liveStats.operator_name,
      circle_id: liveStats.circle_id,
      available_margin: liveStats.available_margin,
      user_margin: liveStats.available_margin,
      margin_percent: liveStats.available_margin,
      available_stock: liveStats.available_stock,
      total_matching_stock: liveStats.available_stock,
      highest_slot_stock: liveStats.available_stock,
      admin_status: liveStats.admin_status,
      combined_min_amount: slotMatch?.combined_min_amount ?? liveStats.min_amount,
      combined_max_amount: slotMatch?.combined_max_amount ?? liveStats.max_amount,
      min_amount: slotMatch?.min_amount ?? liveStats.min_amount,
      max_amount: slotMatch?.max_amount ?? liveStats.max_amount,
    };
    return res.status(200).json({ status: 'OK', match });
  } catch (err) {
    console.error('Retailer stock match error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// ---------- Admin CRUD Endpoints ----------

router.get('/admin/stocks', verifyToken, requireAdmin, async (req, res) => {
  try {
    const result = await getFilteredStocks(
      {
        operator: req.query.operator,
        circle: req.query.circle,
        type: req.query.type,
        gst_mode: req.query.gst_mode,
        status: req.query.status,
      },
      { activeOnly: false, includeVendorMargin: true }
    );
    return res.status(200).json({ status: 'OK', ...result });
  } catch (err) {
    console.error('Admin stocks list error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/admin/stocks', verifyToken, requireAdmin, async (req, res) => {
  try {
    await ensureOperatorStocksSetup();
    const parsed = parseStockPayload(req.body);
    if (parsed.error) {
      return res.status(400).json({ status: 'ERROR', message: parsed.error });
    }

    const d = parsed.data;
    const [insertRes] = await pool.execute(
      `INSERT INTO operator_stocks
         (operator, circle, gst_mode, type, margin_percent, available_stock, min_amount, max_amount, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        d.operator,
        d.circle,
        d.gst_mode,
        d.type,
        d.margin_percent,
        d.available_stock,
        d.min_amount,
        d.max_amount,
        d.status,
      ]
    );

    const [rows] = await pool.execute('SELECT * FROM operator_stocks WHERE id = ? LIMIT 1', [
      insertRes.insertId,
    ]);
    const createdStock = serializeStockRow(rows[0]);
    emitStockUpdated({ action: 'created', stock: createdStock }).catch(() => {});
    await invalidateLiveOpStatsCache(createdStock.operator);
    emitMarginUpdated({
      source: 'stock',
      operator: createdStock.operator,
      margin_percent: createdStock.margin_percent,
    }).catch(() => {});

    return res.status(201).json({
      status: 'OK',
      stock: createdStock,
    });
  } catch (err) {
    console.error('Admin stock create error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.put('/admin/stocks/:id', verifyToken, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid stock id is required' });
  }

  try {
    await ensureOperatorStocksSetup();
    const [existingRows] = await pool.execute('SELECT * FROM operator_stocks WHERE id = ? LIMIT 1', [
      id,
    ]);
    if (existingRows.length === 0) {
      return res.status(404).json({ status: 'ERROR', message: 'Stock row not found' });
    }

    const parsed = parseStockPayload(req.body, existingRows[0]);
    if (parsed.error) {
      return res.status(400).json({ status: 'ERROR', message: parsed.error });
    }

    const d = parsed.data;
    await pool.execute(
      `UPDATE operator_stocks
       SET operator = ?, circle = ?, gst_mode = ?, type = ?,
           margin_percent = ?, available_stock = ?, min_amount = ?, max_amount = ?, status = ?
       WHERE id = ?`,
      [
        d.operator,
        d.circle,
        d.gst_mode,
        d.type,
        d.margin_percent,
        d.available_stock,
        d.min_amount,
        d.max_amount,
        d.status,
        id,
      ]
    );

    const [updatedRows] = await pool.execute('SELECT * FROM operator_stocks WHERE id = ? LIMIT 1', [
      id,
    ]);
    const updatedStock = serializeStockRow(updatedRows[0]);
    emitStockUpdated({ action: 'updated', stock: updatedStock }).catch(() => {});
    await invalidateLiveOpStatsCache(updatedStock.operator);
    emitMarginUpdated({
      source: 'stock',
      operator: updatedStock.operator,
      margin_percent: updatedStock.margin_percent,
    }).catch(() => {});

    return res.status(200).json({
      status: 'OK',
      stock: updatedStock,
    });
  } catch (err) {
    console.error('Admin stock update error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

async function handleStockBalanceUpdate(req, res) {
  const id = Number(req.params.id);
  const action = String(req.body?.action || 'ADD').trim().toUpperCase();
  const rawAmt = Number(req.body?.amount);
  const amount = Math.round(rawAmt * 100) / 100;

  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid stock id is required' });
  }
  if (!['ADD', 'DEDUCT', 'SET'].includes(action)) {
    return res.status(400).json({ status: 'ERROR', message: 'action must be ADD, DEDUCT, or SET' });
  }
  if (!Number.isFinite(amount) || amount < 0 || (action !== 'SET' && amount === 0)) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid positive amount is required' });
  }

  let conn;
  try {
    await ensureOperatorStocksSetup();
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [rows] = await conn.execute('SELECT * FROM operator_stocks WHERE id = ? FOR UPDATE', [id]);
    if (rows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ status: 'ERROR', message: 'Stock row not found' });
    }

    const current = Number(rows[0].available_stock || 0);
    let nextBal = current;
    if (action === 'ADD') nextBal = Math.round((current + amount) * 100) / 100;
    else if (action === 'SET') nextBal = amount;
    else if (action === 'DEDUCT') {
      if (current < amount) {
        await conn.rollback();
        return res.status(400).json({
          status: 'ERROR',
          message: `Cannot deduct ₹${amount.toFixed(2)}: only ₹${current.toFixed(2)} available.`,
        });
      }
      nextBal = Math.round((current - amount) * 100) / 100;
    }

    await conn.execute('UPDATE operator_stocks SET available_stock = ? WHERE id = ?', [nextBal, id]);
    const [updated] = await pool.execute('SELECT * FROM operator_stocks WHERE id = ? LIMIT 1', [id]);
    await conn.commit();

    const updatedStock = serializeStockRow(updated[0]);
    emitStockUpdated({ action: 'balance_updated', stock: updatedStock }).catch(() => {});
    await invalidateLiveOpStatsCache(updatedStock.operator);

    return res.status(200).json({
      status: 'OK',
      stock: updatedStock,
    });
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_) {
        // Ignore rollback error
      }
    }
    console.error('Admin stock balance update error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  } finally {
    if (conn) conn.release();
  }
}

router.patch('/admin/stocks/:id/balance', verifyToken, requireAdmin, handleStockBalanceUpdate);
router.post('/admin/stocks/:id/balance', verifyToken, requireAdmin, handleStockBalanceUpdate);
router.post('/admin/stocks/:id/topup', verifyToken, requireAdmin, handleStockBalanceUpdate);

router.delete('/admin/stocks/:id', verifyToken, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid stock id is required' });
  }

  try {
    await ensureOperatorStocksSetup();
    const [result] = await pool.execute('DELETE FROM operator_stocks WHERE id = ?', [id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ status: 'ERROR', message: 'Stock row not found' });
    }
    emitStockUpdated({ action: 'deleted', deleted_id: id }).catch(() => {});
    await invalidateLiveOpStatsCache();
    return res.status(200).json({ status: 'OK', deleted_id: id });
  } catch (err) {
    console.error('Admin stock delete error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

module.exports = router;
