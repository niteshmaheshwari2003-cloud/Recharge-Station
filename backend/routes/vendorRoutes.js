const axios = require('axios');
const express = require('express');
const pool = require('../config/db');
const { verifyToken, requireAdmin, requireModulePermission } = require('../middleware/auth');
const { seedVendorOperatorMargins } = require('../services/routingService');
const {
  resolveVendorUrl,
  ensureVendorConfigSchema,
  seedDefaultVendorOpcodes,
  ensureDemoLiveVendor,
  normalizeVendorUrlsPayload,
  upsertVendorUrlsInTx,
  getVendorUrlsForVendor,
  getVendorUrlRow,
} = require('../services/vendorService');
const { executeDynamicVendorHttp } = require('../services/vendorExecutionService');
const { emitStockUpdated } = require('../services/socketService');
const {
  ensureVendorMarginProtectionSchema,
  invalidateLiveOpStatsCache,
} = require('../services/vendorMarginService');

const router = express.Router();

router.use(verifyToken, requireAdmin, requireModulePermission('vendors'));

const VENDOR_SELECT_COLUMNS = `
  id, vendor_code, name, vendor_type, login_id, api_password, api_token, min_amount,
  check_count, callback_delay, resend_count, req_gap,
  contact_person, contact_no, email_id, full_address, request_date,
  api_url, recharge_method, recharge_response_type, recharge_post_params,
  status_check_url, status_method, status_response_type, status_post_params,
  balance_check_url, balance_method, balance_response_type, balance_post_params,
  complaint_api_url, api_key, priority, is_active, remark,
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

function normalizeHttpMethod(val, fallback = 'POST') {
  const m = String(val || fallback).trim().toUpperCase();
  return m === 'GET' || m === 'POST' ? m : fallback;
}

function normalizeResponseType(val, fallback = 'JSON (application/json)') {
  const r = String(val || fallback).trim();
  const u = r.toUpperCase();
  if (u === 'JSON' || u.includes('APPLICATION/JSON')) return 'JSON (application/json)';
  if (u === 'XML' || u.includes('XML')) return 'XML';
  if (u === 'TEXT') return 'TEXT';
  if (u.includes('FORMDATA') || u.includes('X-WWW-FORM-URLENCODED')) {
    return 'FormData (application/x-www-form-urlencoded)';
  }
  return fallback;
}

function normalizeVendorType(val, fallback = 'WebApi') {
  const v = String(val || fallback).trim().toLowerCase();
  if (v === 'demo') return 'Demo';
  if (v === 'lapuapi' || v === 'lapu') return 'LapuApi';
  if (v === 'defaultfailed' || v === 'default_failed') return 'DefaultFailed';
  return 'WebApi';
}

function formatVendor(row, vendorUrls = null) {
  const balanceInr = round2(row.balance_inr);
  const vBalInr = round2(row.v_bal_inr);
  const creditBal = round2(row.credit_bal);
  const lowBalAlert = round2(row.low_bal_alert);
  return {
    id: row.id,
    vendor_code: row.vendor_code || null,
    name: row.name,
    vendor_type: row.vendor_type || 'WebApi',
    login_id: row.login_id || '',
    api_password: row.api_password || '',
    api_token: row.api_token || '',
    min_amount: round2(row.min_amount),
    check_count: Number(row.check_count || 0),
    callback_delay: Number(row.callback_delay || 0),
    resend_count: Number(row.resend_count || 0),
    req_gap: Number(row.req_gap || 0),
    contact_person: row.contact_person || '',
    contact_no: row.contact_no || '',
    email_id: row.email_id || '',
    full_address: row.full_address || '',
    request_date: row.request_date || '',
    api_url: row.api_url,
    recharge_method: row.recharge_method || 'POST',
    recharge_response_type: row.recharge_response_type || 'JSON (application/json)',
    recharge_post_params: row.recharge_post_params || '',
    status_check_url: row.status_check_url,
    status_method: row.status_method || 'GET',
    status_response_type: row.status_response_type || 'JSON (application/json)',
    status_post_params: row.status_post_params || '',
    balance_check_url: row.balance_check_url || null,
    balance_method: row.balance_method || 'GET',
    balance_response_type: row.balance_response_type || 'JSON (application/json)',
    balance_post_params: row.balance_post_params || '',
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
    vendor_urls: vendorUrls || undefined,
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
    await ensureVendorConfigSchema();
    const [inactiveRows] = await pool.execute(
      `SELECT id, name, priority, is_active, updated_at
       FROM vendors
       WHERE is_active = 0 AND COALESCE(is_deleted, 0) = 0
       ORDER BY priority ASC, id ASC`
    );

    const [failedRows] = await pool.execute(
      `SELECT v.id, v.name, v.is_active, COUNT(*) AS failed_count, MAX(t.created_at) AS last_failed_at
       FROM transactions t
       JOIN vendors v ON v.id = t.vendor_id
       WHERE t.status = 'FAILED'
         AND COALESCE(v.is_deleted, 0) = 0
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

    await ensureVendorMarginProtectionSchema().catch(() => {});
    const [marginDropRows] = await pool
      .execute(
        `SELECT id, vendor_id, vendor_name, operator_code, circle,
                old_margin, new_margin, user_margin, margin_diff, created_at
         FROM vendor_margin_logs
         WHERE is_drop = 1 AND is_acknowledged = 0
         ORDER BY created_at DESC, id DESC
         LIMIT 15`
      )
      .catch(() => [[]]);

    return res.status(200).json({
      status: 'OK',
      alerts: Array.from(alertsMap.values()),
      margin_drop_alerts: marginDropRows.map((m) => ({
        ...m,
        old_margin: Number(m.old_margin),
        new_margin: Number(m.new_margin),
        user_margin: Number(m.user_margin),
        margin_diff: Number(m.margin_diff),
      })),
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
       WHERE COALESCE(is_deleted, 0) = 0
       ORDER BY priority ASC, id ASC`
    );

    const vendorsWithUrls = await Promise.all(
      rows.map(async (row) => {
        const urls = await getVendorUrlsForVendor(row);
        return formatVendor(row, urls);
      })
    );

    return res.status(200).json({
      status: 'OK',
      vendors: vendorsWithUrls,
    });
  } catch (err) {
    console.error('List vendors error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.get('/:id', async (req, res) => {
  const vendorId = Number(req.params.id);
  if (!Number.isInteger(vendorId) || vendorId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid vendor ID is required' });
  }

  try {
    await ensureVendorConfigSchema();
    const [rows] = await pool.execute(
      `SELECT ${VENDOR_SELECT_COLUMNS} FROM vendors WHERE id = ? AND COALESCE(is_deleted, 0) = 0 LIMIT 1`,
      [vendorId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Vendor not found' });
    }
    const vendorUrls = await getVendorUrlsForVendor(rows[0]);
    return res.status(200).json({
      status: 'OK',
      vendor: formatVendor(rows[0], vendorUrls),
    });
  } catch (err) {
    console.error('Get vendor error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/', async (req, res) => {
  await ensureVendorConfigSchema();
  const body = req.body || {};
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const vendorType = normalizeVendorType(body.vendor_type, 'WebApi');
  const loginId = normalizeOptionalString(body.login_id, 150);
  const apiPassword = normalizeOptionalString(body.api_password, 255);
  const apiToken = normalizeOptionalString(body.api_token, 255);
  const minAmount = Math.max(0, round2(body.min_amount));
  const checkCount = Math.max(0, Number.parseInt(body.check_count ?? 0, 10) || 0);
  const callbackDelay = Math.max(0, Number.parseInt(body.callback_delay ?? 0, 10) || 0);
  const resendCount = Math.max(0, Number.parseInt(body.resend_count ?? 0, 10) || 0);
  const reqGap = Math.max(0, Number.parseInt(body.req_gap ?? 0, 10) || 0);
  const contactPerson = normalizeOptionalString(body.contact_person, 150);
  const contactNo = normalizeOptionalString(body.contact_no, 32);
  const emailId = normalizeOptionalString(body.email_id, 255);
  const fullAddress = normalizeOptionalString(body.full_address, 1000);
  const requestDate = normalizeOptionalString(body.request_date, 64);

  const incomingUrls = normalizeVendorUrlsPayload(body.vendor_urls, {
    api_url: body.api_url || '',
    recharge_method: body.recharge_method || 'POST',
    recharge_response_type: body.recharge_response_type || 'JSON (application/json)',
    recharge_post_params: body.recharge_post_params || '',
    balance_check_url: body.balance_check_url || '',
    balance_method: body.balance_method || 'GET',
    balance_response_type: body.balance_response_type || 'JSON (application/json)',
    balance_post_params: body.balance_post_params || '',
    status_check_url: body.status_check_url || '',
    status_method: body.status_method || 'GET',
    status_response_type: body.status_response_type || 'JSON (application/json)',
    status_post_params: body.status_post_params || '',
    complaint_api_url: body.complaint_api_url || '',
  });
  const byType = new Map(incomingUrls.map((u) => [u.url_type, u]));
  const rechargeCfg = byType.get('RechargeRequest');
  const balanceCfg = byType.get('BalanceCheck');
  const statusCfg = byType.get('StatusCheck');
  const complainCfg = byType.get('ComplainRequest');

  const rawApiUrl =
    (rechargeCfg?.url && rechargeCfg.url.trim()) ||
    (typeof body.api_url === 'string' ? body.api_url.trim() : '');
  const apiUrl =
    rawApiUrl || (vendorType === 'DefaultFailed' ? 'default-failed://local' : '');

  const rechargeMethod = normalizeHttpMethod(rechargeCfg?.method || body.recharge_method, 'POST');
  const rechargeResponseType = normalizeResponseType(
    rechargeCfg?.response_type || body.recharge_response_type,
    'JSON (application/json)'
  );
  const rechargePostParams = normalizeOptionalString(
    rechargeCfg?.post_parameter || body.recharge_post_params,
    2000
  );
  const statusCheckUrl = normalizeOptionalString(statusCfg?.url || body.status_check_url);
  const statusMethod = normalizeHttpMethod(statusCfg?.method || body.status_method, 'GET');
  const statusResponseType = normalizeResponseType(
    statusCfg?.response_type || body.status_response_type,
    'JSON (application/json)'
  );
  const statusPostParams = normalizeOptionalString(
    statusCfg?.post_parameter || body.status_post_params,
    2000
  );
  const balanceCheckUrl = normalizeOptionalString(balanceCfg?.url || body.balance_check_url);
  const balanceMethod = normalizeHttpMethod(balanceCfg?.method || body.balance_method, 'GET');
  const balanceResponseType = normalizeResponseType(
    balanceCfg?.response_type || body.balance_response_type,
    'JSON (application/json)'
  );
  const balancePostParams = normalizeOptionalString(
    balanceCfg?.post_parameter || body.balance_post_params,
    2000
  );
  const complaintApiUrl = normalizeOptionalString(complainCfg?.url || body.complaint_api_url);
  const apiKey = normalizeOptionalString(body.api_key, 255);
  const whatsappNumber = normalizeOptionalString(body.whatsapp_number, 32);
  const remark = normalizeOptionalString(body.remark, 255);
  const priority = body.priority !== undefined ? Number(body.priority) : 1;
  const isActive =
    body.is_active !== undefined ? (body.is_active === true || Number(body.is_active) === 1 ? 1 : 0) : 1;
  const lowBalAlert =
    body.low_bal_alert !== undefined ? round2(body.low_bal_alert) : 1000.0;

  if (!name || !apiUrl || !Number.isInteger(priority) || priority < 1) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid Vendor Name, RechargeRequest URL, and positive integer priority are required',
    });
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [insertResult] = await conn.execute(
      `INSERT INTO vendors (
         name, vendor_type, login_id, api_password, api_token, min_amount,
         check_count, callback_delay, resend_count, req_gap,
         contact_person, contact_no, email_id, full_address, request_date,
         api_url, recharge_method, recharge_response_type, recharge_post_params,
         status_check_url, status_method, status_response_type, status_post_params,
         balance_check_url, balance_method, balance_response_type, balance_post_params,
         complaint_api_url, api_key, priority, is_active, remark, low_bal_alert, whatsapp_number
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        name,
        vendorType,
        loginId,
        apiPassword,
        apiToken,
        minAmount,
        checkCount,
        callbackDelay,
        resendCount,
        reqGap,
        contactPerson,
        contactNo,
        emailId,
        fullAddress,
        requestDate,
        apiUrl,
        rechargeMethod,
        rechargeResponseType,
        rechargePostParams,
        statusCheckUrl,
        statusMethod,
        statusResponseType,
        statusPostParams,
        balanceCheckUrl,
        balanceMethod,
        balanceResponseType,
        balancePostParams,
        complaintApiUrl,
        apiKey,
        priority,
        isActive,
        remark,
        lowBalAlert,
        whatsappNumber,
      ]
    );

    const vendorId = insertResult.insertId;
    const syncedUrls = normalizeVendorUrlsPayload(incomingUrls, {
      id: vendorId,
      api_url: apiUrl,
      recharge_method: rechargeMethod,
      recharge_response_type: rechargeResponseType,
      recharge_post_params: rechargePostParams || '',
      balance_check_url: balanceCheckUrl || '',
      balance_method: balanceMethod,
      balance_response_type: balanceResponseType,
      balance_post_params: balancePostParams || '',
      status_check_url: statusCheckUrl || '',
      status_method: statusMethod,
      status_response_type: statusResponseType,
      status_post_params: statusPostParams || '',
      complaint_api_url: complaintApiUrl || '',
    });
    // Ensure CallBack & Complaint Callback carry concrete webhook paths for new vendor ID
    for (const row of syncedUrls) {
      if (row.url_type === 'CallBack' && (!row.url || row.url.includes('<id>'))) {
        row.url = `/api/webhooks/vendor/${vendorId}`;
      }
      if (row.url_type === 'Complaint Callback' && (!row.url || row.url.includes('<id>'))) {
        row.url = `/api/webhooks/vendor/${vendorId}/complaint`;
      }
    }
    await upsertVendorUrlsInTx(conn, vendorId, syncedUrls);

    await conn.commit();

    await seedVendorOperatorMargins(vendorId);
    await seedDefaultVendorOpcodes(vendorId);

    const [rows] = await pool.execute(
      `SELECT ${VENDOR_SELECT_COLUMNS}
       FROM vendors WHERE id = ?`,
      [vendorId]
    );

    const savedUrls = await getVendorUrlsForVendor(rows[0]);
    const formattedVendor = formatVendor(rows[0], savedUrls);
    emitStockUpdated({ action: 'vendor_created', vendor_id: formattedVendor.id }).catch(() => {});
    await invalidateLiveOpStatsCache();

    return res.status(201).json({
      status: 'OK',
      vendor: formattedVendor,
    });
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_) {
        // Ignore rollback error
      }
    }
    console.error('Create vendor error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  } finally {
    if (conn) conn.release();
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

  let conn;
  try {
    await ensureVendorConfigSchema();
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [existingRows] = await conn.execute('SELECT * FROM vendors WHERE id = ? LIMIT 1 FOR UPDATE', [
      vendorId,
    ]);
    if (existingRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Vendor not found',
      });
    }

    const current = existingRows[0];
    const body = req.body || {};
    const name = body.name !== undefined ? String(body.name).trim() : current.name;
    const vendorType =
      body.vendor_type !== undefined
        ? normalizeVendorType(body.vendor_type, current.vendor_type || 'WebApi')
        : current.vendor_type || 'WebApi';
    const loginId =
      body.login_id !== undefined ? normalizeOptionalString(body.login_id, 150) : current.login_id;
    const apiPassword =
      body.api_password !== undefined
        ? normalizeOptionalString(body.api_password, 255)
        : current.api_password;
    const apiToken =
      body.api_token !== undefined
        ? normalizeOptionalString(body.api_token, 255)
        : current.api_token;
    const minAmount =
      body.min_amount !== undefined ? Math.max(0, round2(body.min_amount)) : round2(current.min_amount);
    const checkCount =
      body.check_count !== undefined
        ? Math.max(0, Number.parseInt(body.check_count, 10) || 0)
        : Number(current.check_count || 0);
    const callbackDelay =
      body.callback_delay !== undefined
        ? Math.max(0, Number.parseInt(body.callback_delay, 10) || 0)
        : Number(current.callback_delay || 0);
    const resendCount =
      body.resend_count !== undefined
        ? Math.max(0, Number.parseInt(body.resend_count, 10) || 0)
        : Number(current.resend_count || 0);
    const reqGap =
      body.req_gap !== undefined
        ? Math.max(0, Number.parseInt(body.req_gap, 10) || 0)
        : Number(current.req_gap || 0);
    const contactPerson =
      body.contact_person !== undefined
        ? normalizeOptionalString(body.contact_person, 150)
        : current.contact_person;
    const contactNo =
      body.contact_no !== undefined
        ? normalizeOptionalString(body.contact_no, 32)
        : current.contact_no;
    const emailId =
      body.email_id !== undefined
        ? normalizeOptionalString(body.email_id, 255)
        : current.email_id;
    const fullAddress =
      body.full_address !== undefined
        ? normalizeOptionalString(body.full_address, 1000)
        : current.full_address;
    const requestDate =
      body.request_date !== undefined
        ? normalizeOptionalString(body.request_date, 64)
        : current.request_date;

    const existingUrls = await getVendorUrlsForVendor(current, conn);
    const incomingUrls = body.vendor_urls
      ? normalizeVendorUrlsPayload(body.vendor_urls, { ...current, id: vendorId })
      : existingUrls;
    const byType = new Map(incomingUrls.map((u) => [u.url_type, u]));

    const rechargeCfg = body.vendor_urls ? byType.get('RechargeRequest') : null;
    const balanceCfg = body.vendor_urls ? byType.get('BalanceCheck') : null;
    const statusCfg = body.vendor_urls ? byType.get('StatusCheck') : null;
    const complainCfg = body.vendor_urls ? byType.get('ComplainRequest') : null;

    const apiUrlRaw =
      rechargeCfg && rechargeCfg.url !== undefined
        ? String(rechargeCfg.url || '').trim()
        : body.api_url !== undefined
        ? String(body.api_url).trim()
        : current.api_url;
    const apiUrl =
      apiUrlRaw || (vendorType === 'DefaultFailed' ? 'default-failed://local' : '');

    const rechargeMethod = rechargeCfg
      ? normalizeHttpMethod(rechargeCfg.method, current.recharge_method || 'POST')
      : body.recharge_method !== undefined
      ? normalizeHttpMethod(body.recharge_method, current.recharge_method || 'POST')
      : current.recharge_method || 'POST';
    const rechargeResponseType = rechargeCfg
      ? normalizeResponseType(rechargeCfg.response_type, current.recharge_response_type || 'JSON (application/json)')
      : body.recharge_response_type !== undefined
      ? normalizeResponseType(body.recharge_response_type, current.recharge_response_type || 'JSON (application/json)')
      : current.recharge_response_type || 'JSON (application/json)';
    const rechargePostParams = rechargeCfg
      ? normalizeOptionalString(rechargeCfg.post_parameter, 2000)
      : body.recharge_post_params !== undefined
      ? normalizeOptionalString(body.recharge_post_params, 2000)
      : current.recharge_post_params;

    const statusCheckUrl = statusCfg
      ? normalizeOptionalString(statusCfg.url)
      : body.status_check_url !== undefined
      ? normalizeOptionalString(body.status_check_url)
      : current.status_check_url;
    const statusMethod = statusCfg
      ? normalizeHttpMethod(statusCfg.method, current.status_method || 'GET')
      : body.status_method !== undefined
      ? normalizeHttpMethod(body.status_method, current.status_method || 'GET')
      : current.status_method || 'GET';
    const statusResponseType = statusCfg
      ? normalizeResponseType(statusCfg.response_type, current.status_response_type || 'JSON (application/json)')
      : body.status_response_type !== undefined
      ? normalizeResponseType(body.status_response_type, current.status_response_type || 'JSON (application/json)')
      : current.status_response_type || 'JSON (application/json)';
    const statusPostParams = statusCfg
      ? normalizeOptionalString(statusCfg.post_parameter, 2000)
      : body.status_post_params !== undefined
      ? normalizeOptionalString(body.status_post_params, 2000)
      : current.status_post_params;

    const balanceCheckUrl = balanceCfg
      ? normalizeOptionalString(balanceCfg.url)
      : body.balance_check_url !== undefined
      ? normalizeOptionalString(body.balance_check_url)
      : current.balance_check_url;
    const balanceMethod = balanceCfg
      ? normalizeHttpMethod(balanceCfg.method, current.balance_method || 'GET')
      : body.balance_method !== undefined
      ? normalizeHttpMethod(body.balance_method, current.balance_method || 'GET')
      : current.balance_method || 'GET';
    const balanceResponseType = balanceCfg
      ? normalizeResponseType(balanceCfg.response_type, current.balance_response_type || 'JSON (application/json)')
      : body.balance_response_type !== undefined
      ? normalizeResponseType(body.balance_response_type, current.balance_response_type || 'JSON (application/json)')
      : current.balance_response_type || 'JSON (application/json)';
    const balancePostParams = balanceCfg
      ? normalizeOptionalString(balanceCfg.post_parameter, 2000)
      : body.balance_post_params !== undefined
      ? normalizeOptionalString(body.balance_post_params, 2000)
      : current.balance_post_params;

    const complaintApiUrl = complainCfg
      ? normalizeOptionalString(complainCfg.url)
      : body.complaint_api_url !== undefined
      ? normalizeOptionalString(body.complaint_api_url)
      : current.complaint_api_url;
    const apiKey =
      body.api_key !== undefined ? normalizeOptionalString(body.api_key, 255) : current.api_key;
    const whatsappNumber =
      body.whatsapp_number !== undefined
        ? normalizeOptionalString(body.whatsapp_number, 32)
        : current.whatsapp_number;
    const remark =
      body.remark !== undefined ? normalizeOptionalString(body.remark, 255) : current.remark;
    const lowBalAlert =
      body.low_bal_alert !== undefined
        ? Math.max(0, round2(body.low_bal_alert))
        : round2(current.low_bal_alert);
    const priority = body.priority !== undefined ? Number(body.priority) : Number(current.priority);
    const isActive =
      body.is_active !== undefined
        ? body.is_active === true || Number(body.is_active) === 1
          ? 1
          : 0
        : current.is_active;

    if (!name || !apiUrl || !Number.isInteger(priority) || priority < 1) {
      await conn.rollback();
      return res.status(400).json({
        status: 'ERROR',
        message: 'Valid name, RechargeRequest API URL, and positive integer priority are required',
      });
    }

    await conn.execute(
      `UPDATE vendors
       SET name = ?, vendor_type = ?, login_id = ?, api_password = ?, api_token = ?, min_amount = ?,
           check_count = ?, callback_delay = ?, resend_count = ?, req_gap = ?,
           contact_person = ?, contact_no = ?, email_id = ?, full_address = ?, request_date = ?,
           api_url = ?, recharge_method = ?, recharge_response_type = ?, recharge_post_params = ?,
           status_check_url = ?, status_method = ?, status_response_type = ?, status_post_params = ?,
           balance_check_url = ?, balance_method = ?, balance_response_type = ?, balance_post_params = ?,
           complaint_api_url = ?, api_key = ?, priority = ?, is_active = ?,
           remark = ?, low_bal_alert = ?, whatsapp_number = ?
       WHERE id = ?`,
      [
        name,
        vendorType,
        loginId,
        apiPassword,
        apiToken,
        minAmount,
        checkCount,
        callbackDelay,
        resendCount,
        reqGap,
        contactPerson,
        contactNo,
        emailId,
        fullAddress,
        requestDate,
        apiUrl,
        rechargeMethod,
        rechargeResponseType,
        rechargePostParams,
        statusCheckUrl,
        statusMethod,
        statusResponseType,
        statusPostParams,
        balanceCheckUrl,
        balanceMethod,
        balanceResponseType,
        balancePostParams,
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

    const syncedUrls = normalizeVendorUrlsPayload(incomingUrls, {
      id: vendorId,
      api_url: apiUrl,
      recharge_method: rechargeMethod,
      recharge_response_type: rechargeResponseType,
      recharge_post_params: rechargePostParams || '',
      balance_check_url: balanceCheckUrl || '',
      balance_method: balanceMethod,
      balance_response_type: balanceResponseType,
      balance_post_params: balancePostParams || '',
      status_check_url: statusCheckUrl || '',
      status_method: statusMethod,
      status_response_type: statusResponseType,
      status_post_params: statusPostParams || '',
      complaint_api_url: complaintApiUrl || '',
    });
    await upsertVendorUrlsInTx(conn, vendorId, syncedUrls);

    const [updatedRows] = await conn.execute(
      `SELECT ${VENDOR_SELECT_COLUMNS}
       FROM vendors WHERE id = ?`,
      [vendorId]
    );

    await conn.commit();

    const savedUrls = await getVendorUrlsForVendor(updatedRows[0]);
    const formattedVendor = formatVendor(updatedRows[0], savedUrls);
    emitStockUpdated({ action: 'vendor_updated', vendor_id: formattedVendor.id }).catch(() => {});
    await invalidateLiveOpStatsCache();

    return res.status(200).json({
      status: 'OK',
      vendor: formattedVendor,
    });
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_) {
        // Ignore rollback error
      }
    }
    console.error('Update vendor error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  } finally {
    if (conn) conn.release();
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
    await invalidateLiveOpStatsCache();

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
    const balanceUrlCfg = await getVendorUrlRow(vendor, 'BalanceCheck');
    const balanceUrl =
      balanceUrlCfg?.url && balanceUrlCfg.url.trim() !== ''
        ? resolveVendorUrl(balanceUrlCfg.url, '/api/supplier/balance')
        : resolveVendorBalanceUrl(vendor);
    const { parsed } = await executeDynamicVendorHttp({
      vendor,
      urlTemplate: balanceUrl,
      defaultPath: '/api/supplier/balance',
      method: balanceUrlCfg?.method || vendor.balance_method || 'GET',
      responseType:
        balanceUrlCfg?.response_type || vendor.balance_response_type || 'JSON',
      postParamsTemplate:
        balanceUrlCfg?.post_parameter !== undefined && balanceUrlCfg?.post_parameter !== ''
          ? balanceUrlCfg.post_parameter
          : vendor.balance_post_params || '',
      txn: {},
      timeoutMs: 8000,
    });
    const numericBal = Number(parsed?.balance);

    if (!Number.isFinite(numericBal) || parsed?.balance === null) {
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
    await invalidateLiveOpStatsCache();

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

// =========================================================================
// VENDOR OPCODE MAPPING ([OOO]) ENDPOINTS
// =========================================================================

router.get('/:id/opcodes', async (req, res) => {
  const vendorId = Number(req.params.id);
  if (!Number.isInteger(vendorId) || vendorId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid vendor ID is required' });
  }

  try {
    await ensureVendorConfigSchema();
    const [vendorRows] = await pool.execute('SELECT id, name FROM vendors WHERE id = ? LIMIT 1', [
      vendorId,
    ]);
    if (vendorRows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Vendor not found' });
    }

    const [existing] = await pool.execute(
      `SELECT id, vendor_id, operator_code, vendor_opcode, is_active, updated_at
       FROM vendor_operator_codes
       WHERE vendor_id = ?
       ORDER BY id ASC`,
      [vendorId]
    );

    if (existing.length === 0) {
      await seedDefaultVendorOpcodes(vendorId);
    }

    const [rows] = await pool.execute(
      `SELECT id, vendor_id, operator_code, vendor_opcode, is_active, updated_at
       FROM vendor_operator_codes
       WHERE vendor_id = ?
       ORDER BY id ASC`,
      [vendorId]
    );

    return res.status(200).json({
      status: 'OK',
      vendor: vendorRows[0],
      opcodes: rows.map((r) => ({ ...r, is_active: Boolean(r.is_active) })),
    });
  } catch (err) {
    console.error('Get vendor opcodes error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.put('/:id/opcodes', async (req, res) => {
  const vendorId = Number(req.params.id);
  if (!Number.isInteger(vendorId) || vendorId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid vendor ID is required' });
  }

  const mappings = Array.isArray(req.body?.mappings) ? req.body.mappings : [];
  if (mappings.length === 0) {
    return res.status(400).json({ status: 'ERROR', message: 'mappings array is required' });
  }

  try {
    await ensureVendorConfigSchema();
    const [vendorRows] = await pool.execute('SELECT id, name FROM vendors WHERE id = ? LIMIT 1', [
      vendorId,
    ]);
    if (vendorRows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Vendor not found' });
    }

    for (const item of mappings) {
      const opCode = String(item?.operator_code || '').trim().toUpperCase().slice(0, 50);
      const vendorOpcode = String(item?.vendor_opcode || '').trim().slice(0, 64);
      const isActive = item?.is_active === false || Number(item?.is_active) === 0 ? 0 : 1;
      if (!opCode || !vendorOpcode) continue;

      await pool.execute(
        `INSERT INTO vendor_operator_codes (vendor_id, operator_code, vendor_opcode, is_active)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           vendor_opcode = VALUES(vendor_opcode),
           is_active = VALUES(is_active),
           updated_at = CURRENT_TIMESTAMP`,
        [vendorId, opCode, vendorOpcode, isActive]
      );
    }

    const [rows] = await pool.execute(
      `SELECT id, vendor_id, operator_code, vendor_opcode, is_active, updated_at
       FROM vendor_operator_codes
       WHERE vendor_id = ?
       ORDER BY id ASC`,
      [vendorId]
    );

    return res.status(200).json({
      status: 'OK',
      message: `Saved ${rows.length} operator code mapping(s) for ${vendorRows[0].name}`,
      opcodes: rows.map((r) => ({ ...r, is_active: Boolean(r.is_active) })),
    });
  } catch (err) {
    console.error('Update vendor opcodes error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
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
    await ensureVendorConfigSchema();
    const [vendorRows] = await pool.execute(
      'SELECT id, name FROM vendors WHERE id = ? AND COALESCE(is_deleted, 0) = 0 LIMIT 1',
      [vendorId]
    );
    if (vendorRows.length === 0) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Vendor not found',
      });
    }
    const vendor = vendorRows[0];

    const [[txnCnt], [attemptCnt], [vTxnCnt], [rechargesCnt], [vLedgerCnt]] = await Promise.all([
      pool
        .execute('SELECT COUNT(*) AS cnt FROM transactions WHERE vendor_id = ?', [vendorId])
        .catch(() => [[{ cnt: 0 }]]),
      pool
        .execute('SELECT COUNT(*) AS cnt FROM transaction_attempts WHERE vendor_id = ?', [vendorId])
        .catch(() => [[{ cnt: 0 }]]),
      pool
        .execute('SELECT COUNT(*) AS cnt FROM vendor_transactions WHERE vendor_id = ?', [vendorId])
        .catch(() => [[{ cnt: 0 }]]),
      pool
        .execute('SELECT COUNT(*) AS cnt FROM recharges WHERE vendor_id = ?', [vendorId])
        .catch(() => [[{ cnt: 0 }]]),
      pool
        .execute('SELECT COUNT(*) AS cnt FROM vendor_ledger WHERE vendor_id = ?', [vendorId])
        .catch(() => [[{ cnt: 0 }]]),
    ]);

    const linkedRecords =
      Number(txnCnt[0]?.cnt || 0) +
      Number(attemptCnt[0]?.cnt || 0) +
      Number(vTxnCnt[0]?.cnt || 0) +
      Number(rechargesCnt[0]?.cnt || 0) +
      Number(vLedgerCnt[0]?.cnt || 0);

    if (linkedRecords > 0) {
      await pool.execute(
        'UPDATE vendors SET is_deleted = 1, is_active = 0, deleted_at = NOW() WHERE id = ?',
        [vendorId]
      );
      await pool
        .execute(
          'UPDATE vendor_operator_margins SET is_active = 0, is_enabled = 0 WHERE vendor_id = ?',
          [vendorId]
        )
        .catch(() => {});
      await pool
        .execute('UPDATE vendor_live_margins SET is_enabled = 0 WHERE vendor_id = ?', [vendorId])
        .catch(() => {});

      emitStockUpdated({ action: 'vendor_archived', vendor_id: vendorId }).catch(() => {});
      await invalidateLiveOpStatsCache();

      return res.status(200).json({
        status: 'OK',
        deleted_type: 'SOFT',
        linked_records: linkedRecords,
        message: `Vendor "${vendor.name}" has ${linkedRecords} historical transaction/ledger record(s), so it was archived and hidden from Vendor List & routing while preserving reports.`,
        id: vendorId,
      });
    }

    await pool.execute('DELETE FROM vendors WHERE id = ?', [vendorId]);
    emitStockUpdated({ action: 'vendor_deleted', vendor_id: vendorId }).catch(() => {});
    await invalidateLiveOpStatsCache();

    return res.status(200).json({
      status: 'OK',
      deleted_type: 'HARD',
      linked_records: 0,
      message: `Vendor "${vendor.name}" had no transactions and was permanently deleted.`,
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
