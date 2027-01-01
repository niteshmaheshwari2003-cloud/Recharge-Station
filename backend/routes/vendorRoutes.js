const axios = require('axios');
const express = require('express');
const pool = require('../config/db');
const { verifyToken, requireAdmin } = require('../middleware/auth');
const { seedVendorOperatorMargins } = require('../services/routingService');
const { resolveVendorUrl, ensureDemoLiveVendor } = require('../services/vendorService');
const { emitStockUpdated } = require('../services/socketService');

const router = express.Router();

router.use(verifyToken, requireAdmin);

const VENDOR_SELECT_COLUMNS = `
  id, name, api_url, status_check_url, balance_check_url, complaint_api_url,
  api_key, priority, is_active, remark,
  balance_inr, v_bal_inr, credit_bal, low_bal_alert, vendor_balance,
  whatsapp_number, created_at, updated_at
`;

const VALID_MANUAL_TXN_TYPES = new Set([
  'ADD_PAYMENT',
  'PULL_PAYMENT',
  'ADD_CREDIT',
  'SETTLE_CREDIT',
]);

function round2(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function normalizeOptionalString(value, maxLen = 512) {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed.slice(0, maxLen);
}

function formatVendor(row) {
  const balanceInr = round2(row.balance_inr);
  const vBalInr = round2(row.v_bal_inr);
  const creditBal = round2(row.credit_bal);
  const lowBalAlert = round2(row.low_bal_alert);
  return {
    id: row.id,
    name: row.name,
    api_url: row.api_url,
    status_check_url: row.status_check_url,
    balance_check_url: row.balance_check_url || null,
    complaint_api_url: row.complaint_api_url || null,
    api_key: row.api_key,
    priority: Number(row.priority),
    is_active: Boolean(row.is_active),
    remark: row.remark || null,
    balance_inr: balanceInr,
    v_bal_inr: vBalInr,
    diff_inr: round2(balanceInr - vBalInr),
    credit_bal: creditBal,
    low_bal_alert: lowBalAlert,
    whatsapp_number: row.whatsapp_number,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function resolveVendorBalanceUrl(vendor) {
  if (vendor.balance_check_url && vendor.balance_check_url.trim() !== '') {
    return resolveVendorUrl(vendor.balance_check_url, '/api/supplier/balance');
  }
  const refUrl = vendor.status_check_url || vendor.api_url || '';
  if (refUrl) {
    try {
      const parsed = new URL(refUrl);
      if (parsed.pathname.includes('/api/supplier/')) {
        return `${parsed.origin}/api/supplier/balance`;
      }
      return resolveVendorUrl(parsed.origin, '/api/supplier/balance');
    } catch {
      // Fallback below
    }
  }
  return 'http://127.0.0.1:5001/api/supplier/balance';
}

router.get('/failed-alerts', async (req, res) => {
  try {
    const [inactiveRows] = await pool.execute(
      `SELECT id, name, priority, is_active, updated_at
       FROM vendors
       WHERE is_active = 0
       ORDER BY priority ASC, id ASC`
    );

    const [failedRows] = await pool.execute(
      `SELECT v.id, v.name, v.is_active, COUNT(*) AS failed_count, MAX(t.created_at) AS last_failed_at
       FROM transactions t
       JOIN vendors v ON v.id = t.vendor_id
       WHERE t.status = 'FAILED'
         AND t.created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)
       GROUP BY v.id, v.name, v.is_active
       ORDER BY failed_count DESC`
    );

    const alertsMap = new Map();
    for (const v of inactiveRows) {
      alertsMap.set(v.id, {
        vendor_id: v.id,
        vendor_name: v.name,
        is_active: false,
        failed_count: 0,
        last_failed_at: null,
        reason: 'Vendor disabled/inactive',
      });
    }

    for (const f of failedRows) {
      const existing = alertsMap.get(f.id);
      if (existing) {
        existing.failed_count = Number(f.failed_count);
        existing.last_failed_at = f.last_failed_at;
        existing.reason = `Inactive & ${f.failed_count} failed txn(s) in last 24h`;
      } else {
        alertsMap.set(f.id, {
          vendor_id: f.id,
          vendor_name: f.name,
          is_active: Boolean(f.is_active),
          failed_count: Number(f.failed_count),
          last_failed_at: f.last_failed_at,
          reason: `${f.failed_count} failed txn(s) in last 24h`,
        });
      }
    }

    return res.status(200).json({
      status: 'OK',
      alerts: Array.from(alertsMap.values()),
    });
  } catch (err) {
    console.error('Failed vendor alerts error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.get('/transactions', async (req, res) => {
  const vendorId = req.query.vendor_id ? Number(req.query.vendor_id) : null;
  const txnType =
    typeof req.query.txn_type === 'string' && req.query.txn_type.trim() !== ''
      ? req.query.txn_type.trim().toUpperCase()
      : null;
  const dateFrom =
    typeof req.query.date_from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date_from.trim())
      ? req.query.date_from.trim()
      : null;
  const dateTo =
    typeof req.query.date_to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date_to.trim())
      ? req.query.date_to.trim()
      : null;
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

  const rawPage = Number(req.query.page);
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const rawLimit = Number(req.query.limit);
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 25;
  const offset = (page - 1) * limit;

  const conditions = [];
  const params = [];

  if (Number.isInteger(vendorId) && vendorId > 0) {
    conditions.push('vt.vendor_id = ?');
    params.push(vendorId);
  }
  if (txnType && txnType !== 'ALL') {
    conditions.push('vt.txn_type = ?');
    params.push(txnType);
  }
  if (dateFrom) {
    conditions.push('DATE(vt.created_at) >= ?');
    params.push(dateFrom);
  }
  if (dateTo) {
    conditions.push('DATE(vt.created_at) <= ?');
    params.push(dateTo);
  }
  if (search) {
    const like = `%${search}%`;
    conditions.push('(v.name LIKE ? OR COALESCE(vt.utr_ref, \'\') LIKE ? OR COALESCE(vt.remark, \'\') LIKE ?)');
    params.push(like, like, like);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  try {
    const [[countRow]] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM vendor_transactions vt
       JOIN vendors v ON v.id = vt.vendor_id
       ${whereClause}`,
      params
    );

    const [rows] = await pool.query(
      `SELECT vt.*, v.name AS vendor_name, u.name AS created_by_name
       FROM vendor_transactions vt
       JOIN vendors v ON v.id = vt.vendor_id
       LEFT JOIN users u ON u.id = vt.created_by
       ${whereClause}
       ORDER BY vt.created_at DESC, vt.id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    return res.status(200).json({
      status: 'OK',
      total: Number(countRow?.total || 0),
      page,
      limit,
      transactions: rows.map((r) => ({
        ...r,
        amount: round2(r.amount),
        opening_bal: round2(r.opening_bal),
        closing_bal: round2(r.closing_bal),
      })),
    });
  } catch (err) {
    console.error('List vendor transactions error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/due-amount', async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT ${VENDOR_SELECT_COLUMNS}
       FROM vendors
       WHERE credit_bal > 0
       ORDER BY credit_bal DESC, id ASC`
    );
    const vendors = rows.map(formatVendor);
    const totalDueAmount = round2(vendors.reduce((sum, v) => sum + v.credit_bal, 0));

    return res.status(200).json({
      status: 'OK',
      total_due_amount: totalDueAmount,
      count: vendors.length,
      vendors,
    });
  } catch (err) {
    console.error('Vendor due amount error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/low-balance', async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT ${VENDOR_SELECT_COLUMNS}
       FROM vendors
       WHERE low_bal_alert > 0
         AND (v_bal_inr < low_bal_alert OR balance_inr < low_bal_alert)
       ORDER BY LEAST(v_bal_inr, balance_inr) ASC, id ASC`
    );
    const vendors = rows.map(formatVendor);

    return res.status(200).json({
      status: 'OK',
      count: vendors.length,
      vendors,
    });
  } catch (err) {
    console.error('Vendor low balance error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/request-response', async (req, res) => {
  const vendorId = req.query.vendor_id ? Number(req.query.vendor_id) : null;
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const rawLimit = Number(req.query.limit);
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 150) : 50;

  const conditions = [];
  const params = [];
  if (Number.isInteger(vendorId) && vendorId > 0) {
    conditions.push('ta.vendor_id = ?');
    params.push(vendorId);
  }
  if (search) {
    const like = `%${search}%`;
    conditions.push(
      '(t.mobile LIKE ? OR COALESCE(ta.our_txn_id, \'\') LIKE ? OR COALESCE(ta.vendor_txn_id, \'\') LIKE ? OR COALESCE(ta.response_msg, \'\') LIKE ?)'
    );
    params.push(like, like, like, like);
  }
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  try {
    const [rows] = await pool.query(
      `SELECT ta.id, ta.transaction_id, ta.our_txn_id, ta.priority_order,
              ta.vendor_id, COALESCE(v.name, ta.vendor_name) AS vendor_name,
              ta.vendor_txn_id, ta.op_txn_id, ta.status, ta.response_msg,
              ta.req_time, ta.res_time,
              t.txn_id, t.mobile, t.operator, t.circle, t.amount, u.name AS user_name
       FROM transaction_attempts ta
       JOIN transactions t ON t.id = ta.transaction_id
       LEFT JOIN vendors v ON v.id = ta.vendor_id
       LEFT JOIN users u ON u.id = t.user_id
       ${whereClause}
       ORDER BY ta.req_time DESC, ta.id DESC
       LIMIT ?`,
      [...params, limit]
    );

    return res.status(200).json({
      status: 'OK',
      logs: rows.map((r) => ({ ...r, amount: round2(r.amount) })),
    });
  } catch (err) {
    console.error('Vendor request-response logs error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/', async (req, res) => {
  try {
    await ensureDemoLiveVendor();
    const [rows] = await pool.execute(
      `SELECT ${VENDOR_SELECT_COLUMNS}
       FROM vendors
       ORDER BY priority ASC, id ASC`
    );

    return res.status(200).json({
      status: 'OK',
      vendors: rows.map(formatVendor),
    });
  } catch (err) {
    console.error('List vendors error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.post('/', async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const apiUrl = typeof req.body?.api_url === 'string' ? req.body.api_url.trim() : '';
  const statusCheckUrl = normalizeOptionalString(req.body?.status_check_url);
  const balanceCheckUrl = normalizeOptionalString(req.body?.balance_check_url);
  const complaintApiUrl = normalizeOptionalString(req.body?.complaint_api_url);
  const apiKey = normalizeOptionalString(req.body?.api_key, 255);
  const whatsappNumber = normalizeOptionalString(req.body?.whatsapp_number, 32);
  const remark = normalizeOptionalString(req.body?.remark, 255);
  const priority = req.body?.priority !== undefined ? Number(req.body.priority) : 1;
  const isActive =
    req.body?.is_active !== undefined ? (Number(req.body.is_active) ? 1 : 0) : 1;
  const lowBalAlert =
    req.body?.low_bal_alert !== undefined ? round2(req.body.low_bal_alert) : 1000.0;

  if (!name || !apiUrl || !Number.isInteger(priority) || priority < 1) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid name, api_url, and positive integer priority are required',
    });
  }

  try {
    const [insertResult] = await pool.execute(
      `INSERT INTO vendors (
         name, api_url, status_check_url, balance_check_url, complaint_api_url,
         api_key, priority, is_active, remark, low_bal_alert, whatsapp_number
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        name,
        apiUrl,
        statusCheckUrl,
        balanceCheckUrl,
        complaintApiUrl,
        apiKey,
        priority,
        isActive,
        remark,
        lowBalAlert,
        whatsappNumber,
      ]
    );

    await seedVendorOperatorMargins(insertResult.insertId);

    const [rows] = await pool.execute(
      `SELECT ${VENDOR_SELECT_COLUMNS}
       FROM vendors WHERE id = ?`,
      [insertResult.insertId]
    );

    const formattedVendor = formatVendor(rows[0]);
    emitStockUpdated({ action: 'vendor_created', vendor_id: formattedVendor.id }).catch(() => {});

    return res.status(201).json({
      status: 'OK',
      vendor: formattedVendor,
    });
  } catch (err) {
    console.error('Create vendor error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.put('/:id', async (req, res) => {
  const vendorId = Number(req.params.id);
  if (!Number.isInteger(vendorId) || vendorId <= 0) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid vendor ID is required',
    });
  }

  try {
    const [existingRows] = await pool.execute('SELECT * FROM vendors WHERE id = ? LIMIT 1', [
      vendorId,
    ]);
    if (existingRows.length === 0) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Vendor not found',
      });
    }

    const current = existingRows[0];
    const name =
      req.body?.name !== undefined ? String(req.body.name).trim() : current.name;
    const apiUrl =
      req.body?.api_url !== undefined ? String(req.body.api_url).trim() : current.api_url;
    const statusCheckUrl =
      req.body?.status_check_url !== undefined
        ? normalizeOptionalString(req.body.status_check_url)
        : current.status_check_url;
    const balanceCheckUrl =
      req.body?.balance_check_url !== undefined
        ? normalizeOptionalString(req.body.balance_check_url)
        : current.balance_check_url;
    const complaintApiUrl =
      req.body?.complaint_api_url !== undefined
        ? normalizeOptionalString(req.body.complaint_api_url)
        : current.complaint_api_url;
    const apiKey =
      req.body?.api_key !== undefined
        ? normalizeOptionalString(req.body.api_key, 255)
        : current.api_key;
    const whatsappNumber =
      req.body?.whatsapp_number !== undefined
        ? normalizeOptionalString(req.body.whatsapp_number, 32)
        : current.whatsapp_number;
    const remark =
      req.body?.remark !== undefined
        ? normalizeOptionalString(req.body.remark, 255)
        : current.remark;
    const lowBalAlert =
      req.body?.low_bal_alert !== undefined
        ? Math.max(0, round2(req.body.low_bal_alert))
        : round2(current.low_bal_alert);
    const priority =
      req.body?.priority !== undefined ? Number(req.body.priority) : Number(current.priority);
    const isActive =
      req.body?.is_active !== undefined
        ? req.body.is_active === true || Number(req.body.is_active) === 1
          ? 1
          : 0
        : current.is_active;

    if (!name || !apiUrl || !Number.isInteger(priority) || priority < 1) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'Valid name, api_url, and positive integer priority are required',
      });
    }

    await pool.execute(
      `UPDATE vendors
       SET name = ?, api_url = ?, status_check_url = ?, balance_check_url = ?,
           complaint_api_url = ?, api_key = ?, priority = ?, is_active = ?,
           remark = ?, low_bal_alert = ?, whatsapp_number = ?
       WHERE id = ?`,
      [
        name,
        apiUrl,
        statusCheckUrl,
        balanceCheckUrl,
        complaintApiUrl,
        apiKey,
        priority,
        isActive,
        remark,
        lowBalAlert,
        whatsappNumber,
        vendorId,
      ]
    );

    const [updatedRows] = await pool.execute(
      `SELECT ${VENDOR_SELECT_COLUMNS}
       FROM vendors WHERE id = ?`,
      [vendorId]
    );

    const formattedVendor = formatVendor(updatedRows[0]);
    emitStockUpdated({ action: 'vendor_updated', vendor_id: formattedVendor.id }).catch(() => {});

    return res.status(200).json({
      status: 'OK',
      vendor: formattedVendor,
    });
  } catch (err) {
    console.error('Update vendor error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.post('/:id/txn', async (req, res) => {
  const vendorId = Number(req.params.id);
  const txnType = String(req.body?.txn_type || '').trim().toUpperCase();
  const amount = round2(req.body?.amount);
  const utrRef = normalizeOptionalString(req.body?.utr_ref, 100);
  const remark = normalizeOptionalString(req.body?.remark, 255);

  if (!Number.isInteger(vendorId) || vendorId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid vendor ID is required' });
  }
  if (!VALID_MANUAL_TXN_TYPES.has(txnType)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Invalid txn_type. Expected ADD_PAYMENT, PULL_PAYMENT, ADD_CREDIT, or SETTLE_CREDIT',
    });
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Positive numeric amount is required' });
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [vendorRows] = await conn.execute(
      `SELECT ${VENDOR_SELECT_COLUMNS} FROM vendors WHERE id = ? FOR UPDATE`,
      [vendorId]
    );
    if (vendorRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Vendor not found' });
    }

    const vendor = vendorRows[0];
    let openingBal = 0;
    let closingBal = 0;

    if (txnType === 'ADD_PAYMENT') {
      openingBal = round2(vendor.balance_inr);
      closingBal = round2(openingBal + amount);
      await conn.execute(
        'UPDATE vendors SET balance_inr = ?, vendor_balance = ? WHERE id = ?',
        [closingBal, closingBal, vendorId]
      );
    } else if (txnType === 'PULL_PAYMENT') {
      openingBal = round2(vendor.balance_inr);
      closingBal = round2(openingBal - amount);
      await conn.execute(
        'UPDATE vendors SET balance_inr = ?, vendor_balance = ? WHERE id = ?',
        [closingBal, closingBal, vendorId]
      );
    } else if (txnType === 'ADD_CREDIT') {
      openingBal = round2(vendor.credit_bal);
      closingBal = round2(openingBal + amount);
      await conn.execute('UPDATE vendors SET credit_bal = ? WHERE id = ?', [closingBal, vendorId]);
    } else if (txnType === 'SETTLE_CREDIT') {
      openingBal = round2(vendor.credit_bal);
      if (amount > openingBal) {
        await conn.rollback();
        return res.status(400).json({
          status: 'ERROR',
          message: `Settlement amount (${amount.toFixed(2)}) exceeds current CreditBal (${openingBal.toFixed(2)})`,
        });
      }
      closingBal = round2(openingBal - amount);
      await conn.execute('UPDATE vendors SET credit_bal = ? WHERE id = ?', [closingBal, vendorId]);
    }

    const [insertRes] = await conn.execute(
      `INSERT INTO vendor_transactions (vendor_id, txn_type, amount, opening_bal, closing_bal, utr_ref, remark, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [vendorId, txnType, amount, openingBal, closingBal, utrRef, remark, req.user.id]
    );

    const [updatedVendorRows] = await conn.execute(
      `SELECT ${VENDOR_SELECT_COLUMNS} FROM vendors WHERE id = ?`,
      [vendorId]
    );

    await conn.commit();

    const formattedVendor = formatVendor(updatedVendorRows[0]);
    emitStockUpdated({ action: 'vendor_balance_updated', vendor_id: vendorId, txn_type: txnType }).catch(() => {});

    return res.status(200).json({
      status: 'OK',
      vendor: formattedVendor,
      transaction: {
        id: insertRes.insertId,
        vendor_id: vendorId,
        txn_type: txnType,
        amount,
        opening_bal: openingBal,
        closing_bal: closingBal,
        utr_ref: utrRef,
        remark,
      },
    });
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch {
        // Ignore rollback error
      }
    }
    console.error('Vendor transaction error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  } finally {
    if (conn) conn.release();
  }
});

router.post('/:id/refresh-balance', async (req, res) => {
  const vendorId = Number(req.params.id);
  if (!Number.isInteger(vendorId) || vendorId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid vendor ID is required' });
  }

  try {
    const [rows] = await pool.execute(`SELECT ${VENDOR_SELECT_COLUMNS} FROM vendors WHERE id = ? LIMIT 1`, [
      vendorId,
    ]);
    if (rows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Vendor not found' });
    }

    const vendor = rows[0];
    const balanceUrl = resolveVendorBalanceUrl(vendor);
    const headers = vendor.api_key ? { 'x-api-key': vendor.api_key } : undefined;

    const response = await axios.get(balanceUrl, { headers, timeout: 8000 });
    const rawBal =
      response.data?.balance ?? response.data?.v_bal_inr ?? response.data?.wallet_balance;
    const numericBal = Number(rawBal);

    if (!Number.isFinite(numericBal)) {
      return res.status(502).json({
        status: 'ERROR',
        message: 'Vendor balance API returned a non-numeric balance',
      });
    }

    const vBalInr = round2(numericBal);
    await pool.execute('UPDATE vendors SET v_bal_inr = ? WHERE id = ?', [vBalInr, vendorId]);

    const [updatedRows] = await pool.execute(
      `SELECT ${VENDOR_SELECT_COLUMNS} FROM vendors WHERE id = ? LIMIT 1`,
      [vendorId]
    );
    const formatted = formatVendor(updatedRows[0]);
    emitStockUpdated({ action: 'vendor_balance_refreshed', vendor_id: vendorId }).catch(() => {});

    return res.status(200).json({
      status: 'OK',
      vendor: formatted,
      balance_inr: formatted.balance_inr,
      v_bal_inr: formatted.v_bal_inr,
      diff: formatted.diff_inr,
      credit_bal: formatted.credit_bal,
    });
  } catch (err) {
    console.error(`Refresh vendor #${vendorId} balance error:`, err.message);
    return res.status(502).json({
      status: 'ERROR',
      message: `Failed to fetch live balance from vendor API: ${err.message}`,
    });
  }
});

router.delete('/:id', async (req, res) => {
  const vendorId = Number(req.params.id);
  if (!Number.isInteger(vendorId) || vendorId <= 0) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid vendor ID is required',
    });
  }

  try {
    const [result] = await pool.execute('DELETE FROM vendors WHERE id = ?', [vendorId]);
    if (result.affectedRows === 0) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Vendor not found',
      });
    }

    emitStockUpdated({ action: 'vendor_deleted', vendor_id: vendorId }).catch(() => {});

    return res.status(200).json({
      status: 'OK',
      message: 'Vendor deleted',
      id: vendorId,
    });
  } catch (err) {
    console.error('Delete vendor error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

module.exports = router;
