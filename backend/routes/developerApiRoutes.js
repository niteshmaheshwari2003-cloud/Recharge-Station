const crypto = require('crypto');
const express = require('express');
const pool = require('../config/db');
const { verifyToken, requireAdmin, requireKycApproved } = require('../middleware/auth');
const {
  RechargeRequestError,
  executeRechargeRequest,
} = require('../services/rechargeService');
const { validateExtRechargeAmount } = require('../services/planService');
const { ensureUserConfigSchema } = require('../services/userConfigService');
const { ensureVendorMarginProtectionSchema } = require('../services/vendorMarginService');

const MOBILE_NUMBER_REGEX = /^[6-9]\d{9}$/;

const router = express.Router();

function sendApiError(res, statusCode, { errorCode, message, txnId = null, extra = {} }) {
  return res.status(statusCode).json({
    status: 'FAILED',
    error_code: errorCode,
    message,
    ...(txnId ? { txn_id: txnId } : {}),
    ...extra,
  });
}

function generateSecureApiKey() {
  return `sk_live_${crypto.randomBytes(24).toString('hex')}`;
}

function normalizeIp(rawIp) {
  const ip = String(rawIp || '').trim();
  if (!ip) return '';
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim() !== '') {
    return normalizeIp(forwarded.split(',')[0]);
  }
  return normalizeIp(req.ip || req.socket?.remoteAddress || '');
}

async function ensureUserApiCredential(userId) {
  const [existing] = await pool.execute(
    `SELECT ac.*, u.api_key AS legacy_api_key, u.kyc_status, u.role
     FROM users u
     LEFT JOIN api_credentials ac ON ac.user_id = u.id
     WHERE u.id = ?
     LIMIT 1`,
    [userId]
  );

  if (existing.length === 0) return null;
  if (existing[0].id) return existing[0];

  const isApprovedOrAdmin =
    String(existing[0].role || '').toUpperCase() === 'ADMIN' ||
    String(existing[0].kyc_status || '').toUpperCase() === 'APPROVED';
  if (!isApprovedOrAdmin && !existing[0].legacy_api_key) {
    return null;
  }

  const initialKey = existing[0].legacy_api_key || generateSecureApiKey();
  await pool.execute(
    `INSERT IGNORE INTO api_credentials (user_id, api_key, is_api_enabled)
     VALUES (?, ?, 0)`,
    [userId, initialKey]
  );

  const [created] = await pool.execute(
    'SELECT * FROM api_credentials WHERE user_id = ? LIMIT 1',
    [userId]
  );
  return created[0] || null;
}

/**
 * Middleware for public B2B developer API endpoints (/ext/*).
 */
async function verifyApiKey(req, res, next) {
  const rawKey =
    req.headers['x-api-key'] || req.query?.api_key || req.body?.api_key || '';
  const apiKey = typeof rawKey === 'string' ? rawKey.trim() : '';

  if (!apiKey) {
    return sendApiError(res, 401, {
      errorCode: 'API_KEY_MISSING',
      message: 'API key is required via x-api-key header or api_key parameter.',
    });
  }

  try {
    await ensureUserConfigSchema();
    const [rows] = await pool.execute(
      `SELECT ac.id AS cred_id, ac.user_id, ac.api_key, ac.h_key, ac.h_pass,
              ac.allowed_ips, ac.whitelisted_ips,
              ac.callback_url, ac.complaint_callback_url, ac.dmt_callback_url,
              ac.is_api_enabled,
              u.id, u.name, u.email, u.role, u.status, u.kyc_status, u.is_active, u.is_deleted, u.is_locked,
              u.block_amount, u.credit_limit, u.assigned_vendor_id, u.wallet_balance
       FROM api_credentials ac
       JOIN users u ON u.id = ac.user_id
       WHERE ac.api_key = ?
       LIMIT 1`,
      [apiKey]
    );

    if (rows.length === 0) {
      return sendApiError(res, 401, {
        errorCode: 'INVALID_API_KEY',
        message: 'Invalid API key.',
      });
    }

    const record = rows[0];
    if (Number(record.is_deleted) === 1) {
      return sendApiError(res, 403, {
        errorCode: 'ACCOUNT_DELETED',
        message: 'Account has been deleted by Admin.',
      });
    }

    if (
      String(record.role || '').toUpperCase() !== 'ADMIN' &&
      String(record.kyc_status || 'PENDING').toUpperCase() !== 'APPROVED'
    ) {
      return sendApiError(res, 403, {
        errorCode: 'KYC_PENDING',
        message: 'KYC verification pending. Please complete KYC and wait for Admin approval.',
      });
    }

    if (!record.is_active) {
      return sendApiError(res, 403, {
        errorCode: 'ACCOUNT_PAUSED',
        message: 'Account is paused by Admin.',
      });
    }

    if (Number(record.is_locked) === 1) {
      return sendApiError(res, 403, {
        errorCode: 'ACCOUNT_LOCKED',
        message: 'Account is locked by Admin.',
      });
    }

    if (Number(record.is_api_enabled) !== 1) {
      return sendApiError(res, 403, {
        errorCode: 'API_DISABLED',
        message: 'Developer API access is currently disabled by Admin.',
      });
    }

    if (record.h_key && String(record.h_key).trim() !== '') {
      const suppliedHKey = String(
        req.headers['x-h-key'] || req.query?.hkey || req.query?.h_key || req.body?.hkey || req.body?.h_key || ''
      ).trim();
      if (suppliedHKey !== String(record.h_key).trim()) {
        return sendApiError(res, 401, {
          errorCode: 'INVALID_HKEY',
          message: 'Invalid or missing HKey credential.',
        });
      }
    }

    if (record.h_pass && String(record.h_pass).trim() !== '') {
      const suppliedHPass = String(
        req.headers['x-h-pass'] || req.query?.hpass || req.query?.h_pass || req.body?.hpass || req.body?.h_pass || ''
      ).trim();
      if (suppliedHPass !== String(record.h_pass).trim()) {
        return sendApiError(res, 401, {
          errorCode: 'INVALID_HPASS',
          message: 'Invalid or missing HPass credential.',
        });
      }
    }

    const whitelistRaw = String(record.allowed_ips || record.whitelisted_ips || '').trim();
    if (whitelistRaw !== '') {
      const allowedIps = whitelistRaw
        .split(',')
        .map((entry) => normalizeIp(entry))
        .filter(Boolean);
      const clientIp = getClientIp(req);

      if (allowedIps.length > 0 && !allowedIps.includes(clientIp)) {
        return sendApiError(res, 403, {
          errorCode: 'IP_NOT_WHITELISTED',
          message: `Caller IP (${clientIp || 'unknown'}) is not in allowed_ips.`,
        });
      }
    }

    await pool.execute('UPDATE api_credentials SET last_used_at = NOW() WHERE id = ?', [
      record.cred_id,
    ]);

    req.apiUser = {
      id: record.user_id,
      name: record.name,
      email: record.email,
      role: record.role,
      is_active: Boolean(record.is_active),
      is_locked: Boolean(record.is_locked),
      block_amount: Number(record.block_amount || 0),
      credit_limit: Number(record.credit_limit || 0),
      assigned_vendor_id: record.assigned_vendor_id || null,
      wallet_balance: Number(record.wallet_balance),
    };
    req.apiCredential = {
      id: record.cred_id,
      api_key: record.api_key,
      whitelisted_ips: record.allowed_ips || record.whitelisted_ips,
      allowed_ips: record.allowed_ips || record.whitelisted_ips,
      callback_url: record.callback_url,
      complaint_callback_url: record.complaint_callback_url,
      dmt_callback_url: record.dmt_callback_url,
      is_api_enabled: Boolean(record.is_api_enabled),
    };

    return next();
  } catch (err) {
    console.error('verifyApiKey error:', err);
    return sendApiError(res, 500, {
      errorCode: 'INTERNAL_ERROR',
      message: 'Internal server error',
    });
  }
}

// ==========================================
// 1. PUBLIC B2B API ENDPOINTS (/api/v1/ext/*)
// ==========================================
router.get('/ext/balance', verifyApiKey, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      'SELECT wallet_balance FROM users WHERE id = ? LIMIT 1',
      [req.apiUser.id]
    );
    const balance = Math.round(Number(rows[0]?.wallet_balance || 0) * 100) / 100;
    return res.status(200).json({
      status: 'SUCCESS',
      wallet_balance: balance,
      currency: 'INR',
    });
  } catch (err) {
    console.error('Ext balance error:', err);
    return sendApiError(res, 500, {
      errorCode: 'INTERNAL_ERROR',
      message: 'Internal server error',
    });
  }
});

router.post('/ext/recharge', verifyApiKey, async (req, res) => {
  const mobile = typeof req.body?.mobile === 'string' ? req.body.mobile.trim() : '';
  const operator = typeof req.body?.operator === 'string' ? req.body.operator.trim() : '';
  const circle =
    typeof req.body?.circle === 'string' && req.body.circle.trim() !== ''
      ? req.body.circle.trim()
      : null;
  const parsedAmount = Number(req.body?.amount);
  const amount = Math.round(parsedAmount * 100) / 100;
  const minMarginParam =
    req.body?.min_margin ??
    req.body?.req_margin ??
    req.body?.required_margin ??
    req.query?.min_margin ??
    req.query?.req_margin ??
    null;
  const rawClientTxnId =
    req.body?.client_txn_id ??
    req.body?.client_id ??
    req.body?.client_req_id ??
    req.body?.req_id ??
    req.body?.requester_txn_id ??
    req.body?.user_req_id;
  const clientTxnId =
    typeof rawClientTxnId === 'string' && rawClientTxnId.trim() !== ''
      ? rawClientTxnId.trim().slice(0, 100)
      : null;

  if (!MOBILE_NUMBER_REGEX.test(mobile)) {
    return sendApiError(res, 400, {
      errorCode: 'INVALID_MOBILE',
      message: 'Please enter a valid 10-digit mobile number.',
    });
  }

  if (!operator) {
    return sendApiError(res, 400, {
      errorCode: 'INVALID_PARAMETERS',
      message: 'Valid mobile, operator, and positive amount are required.',
    });
  }

  if (!Number.isFinite(amount) || amount <= 0) {
    return sendApiError(res, 400, {
      errorCode: 'INVALID_PLAN_AMOUNT',
      message: 'Please enter a valid positive active plan amount.',
    });
  }

  try {
    const amountValidation = await validateExtRechargeAmount({ operator, circle, amount });
    if (!amountValidation.valid) {
      return sendApiError(res, 400, {
        errorCode: amountValidation.errorCode || 'INVALID_PLAN_AMOUNT',
        message: amountValidation.message,
      });
    }

    const outcome = await executeRechargeRequest({
      userId: req.apiUser.id,
      isUserActive: req.apiUser.is_active,
      isUserLocked: req.apiUser.is_locked,
      blockAmount: req.apiUser.block_amount,
      creditLimit: req.apiUser.credit_limit,
      mobile,
      operator,
      circle,
      amount,
      minMargin: minMarginParam,
      userReqId: clientTxnId,
      clientTxnId,
    });

    return res.status(202).json({
      status: outcome.status || 'PROCESSING',
      our_txn_id: outcome.our_txn_id,
      txn_id: outcome.txn_id,
      client_txn_id: outcome.client_txn_id,
      client_req_id: outcome.user_req_id,
      mobile: outcome.mobile,
      operator: outcome.operator,
      circle: outcome.circle,
      amount: outcome.amount,
      user_margin: outcome.user_margin,
      commission_amt: outcome.commission_amt,
      charged_amt: outcome.charged_amt,
      closing_balance: outcome.closing_balance,
      message: 'Recharge accepted and queued for processing',
    });
  } catch (err) {
    if (err instanceof RechargeRequestError) {
      return sendApiError(res, err.statusCode, {
        errorCode: err.errorCode || err.status,
        message: err.message,
        txnId: err.extra?.existing_txn_id || err.extra?.our_txn_id || null,
        extra: err.extra,
      });
    }
    console.error('Ext recharge error:', err);
    return sendApiError(res, 500, {
      errorCode: 'INTERNAL_ERROR',
      message: 'Internal server error',
    });
  }
});

router.get('/ext/status', verifyApiKey, async (req, res) => {
  const rawLookupClientId =
    req.query?.client_txn_id ??
    req.query?.client_id ??
    req.query?.client_req_id ??
    req.query?.req_id ??
    req.query?.requester_txn_id;
  const clientReqId =
    typeof rawLookupClientId === 'string' ? rawLookupClientId.trim() : '';
  const ourTxnId =
    typeof req.query?.our_txn_id === 'string' ? req.query.our_txn_id.trim() : '';
  const lookup = clientReqId || ourTxnId;

  if (!lookup) {
    return sendApiError(res, 400, {
      errorCode: 'MISSING_TXN_IDENTIFIER',
      message: 'client_txn_id, client_req_id, or our_txn_id query parameter is required.',
    });
  }

  try {
    const [rows] = await pool.execute(
      `SELECT txn_id, our_txn_id, client_txn_id, user_req_id, mobile, operator, circle, amount,
              status, op_txn_id, op_ref_id, status_msg, req_time, res_time, updated_at
       FROM transactions
       WHERE user_id = ?
         AND (client_txn_id = ? OR user_req_id = ? OR our_txn_id = ? OR txn_id = ?)
       ORDER BY id DESC
       LIMIT 1`,
      [req.apiUser.id, lookup, lookup, lookup, lookup]
    );

    if (rows.length === 0) {
      return sendApiError(res, 404, {
        errorCode: 'TRANSACTION_NOT_FOUND',
        message: 'Transaction not found for this account.',
      });
    }

    const row = rows[0];
    const normalizedStatus = row.status === 'ACCEPTED' ? 'PENDING' : row.status;

    return res.status(200).json({
      status: normalizedStatus,
      our_txn_id: row.our_txn_id || row.txn_id,
      txn_id: row.txn_id,
      client_txn_id: row.client_txn_id || row.user_req_id || null,
      client_req_id: row.user_req_id || null,
      mobile: row.mobile,
      operator: row.operator,
      circle: row.circle || null,
      amount: Number(row.amount),
      op_txn_id: row.op_txn_id || row.op_ref_id || null,
      status_msg: row.status_msg || null,
      req_time: row.req_time,
      res_time: row.res_time,
      updated_at: row.updated_at,
    });
  } catch (err) {
    console.error('Ext status error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// ==========================================
// 2. RETAILER / API USER MANAGEMENT (/api/v1/retailer/api-settings)
// ==========================================
router.get('/retailer/api-settings', verifyToken, requireKycApproved, async (req, res) => {
  try {
    await ensureVendorMarginProtectionSchema();
    const cred = await ensureUserApiCredential(req.user.id);
    if (!cred) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'User not found' });
    }
    const [uRows] = await pool.execute('SELECT required_margin FROM users WHERE id = ? LIMIT 1', [
      req.user.id,
    ]);
    return res.status(200).json({
      status: 'OK',
      settings: {
        api_key: cred.api_key,
        whitelisted_ips: cred.whitelisted_ips || '',
        callback_url: cred.callback_url || '',
        is_api_enabled: Boolean(cred.is_api_enabled),
        required_margin: Number(Number.parseFloat(uRows[0]?.required_margin || 0).toFixed(4)),
        last_used_at: cred.last_used_at || null,
        updated_at: cred.updated_at || null,
      },
    });
  } catch (err) {
    console.error('Get retailer API settings error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/retailer/api-settings/regenerate', verifyToken, requireKycApproved, async (req, res) => {
  try {
    await ensureUserApiCredential(req.user.id);
    const nextKey = generateSecureApiKey();
    await pool.execute('UPDATE api_credentials SET api_key = ? WHERE user_id = ?', [
      nextKey,
      req.user.id,
    ]);
    const [rows] = await pool.execute(
      'SELECT api_key, whitelisted_ips, callback_url, is_api_enabled, last_used_at, updated_at FROM api_credentials WHERE user_id = ? LIMIT 1',
      [req.user.id]
    );
    return res.status(200).json({
      status: 'OK',
      message: 'API key regenerated successfully. Update your integrations with the new key.',
      settings: {
        ...rows[0],
        whitelisted_ips: rows[0].whitelisted_ips || '',
        callback_url: rows[0].callback_url || '',
        is_api_enabled: Boolean(rows[0].is_api_enabled),
      },
    });
  } catch (err) {
    console.error('Regenerate API key error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.put('/retailer/api-settings', verifyToken, requireKycApproved, async (req, res) => {
  if (req.body?.gst_mode !== undefined && req.user?.role !== 'ADMIN') {
    return res.status(403).json({
      status: 'FORBIDDEN',
      message: 'GST Mode is managed strictly by Admin and cannot be modified by users.',
    });
  }
  const whitelistedIps =
    typeof req.body?.whitelisted_ips === 'string'
      ? req.body.whitelisted_ips
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .join(', ')
      : null;
  const callbackUrl =
    typeof req.body?.callback_url === 'string' ? req.body.callback_url.trim() : '';

  if (callbackUrl && !/^https?:\/\/.+/i.test(callbackUrl)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Callback URL must start with http:// or https://',
    });
  }

  try {
    await ensureVendorMarginProtectionSchema();
    await ensureUserApiCredential(req.user.id);
    await pool.execute(
      `UPDATE api_credentials
       SET whitelisted_ips = ?, callback_url = ?
       WHERE user_id = ?`,
      [whitelistedIps || null, callbackUrl ? callbackUrl.slice(0, 255) : null, req.user.id]
    );
    if (req.body?.required_margin !== undefined && req.body?.required_margin !== null && String(req.body.required_margin).trim() !== '') {
      const parsedReqMargin = Number.parseFloat(req.body.required_margin);
      if (!Number.isFinite(parsedReqMargin) || parsedReqMargin < 0 || parsedReqMargin > 100) {
        return res.status(400).json({
          status: 'ERROR',
          message: 'required_margin must be between 0 and 100',
        });
      }
      await pool.execute('UPDATE users SET required_margin = ? WHERE id = ?', [
        Number(parsedReqMargin.toFixed(4)),
        req.user.id,
      ]);
    }
    const [[rows], [uRows]] = await Promise.all([
      pool.execute(
        'SELECT api_key, whitelisted_ips, callback_url, is_api_enabled, last_used_at, updated_at FROM api_credentials WHERE user_id = ? LIMIT 1',
        [req.user.id]
      ),
      pool.execute('SELECT required_margin FROM users WHERE id = ? LIMIT 1', [req.user.id]),
    ]);
    return res.status(200).json({
      status: 'OK',
      message: 'Developer API settings saved successfully.',
      settings: {
        ...rows[0],
        whitelisted_ips: rows[0].whitelisted_ips || '',
        callback_url: rows[0].callback_url || '',
        is_api_enabled: Boolean(rows[0].is_api_enabled),
        required_margin: Number(Number.parseFloat(uRows[0]?.required_margin || 0).toFixed(4)),
      },
    });
  } catch (err) {
    console.error('Update retailer API settings error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// ==========================================
// 3. ADMIN API USER CONTROLS (/api/v1/admin/api-users)
// ==========================================
router.get('/admin/api-users', verifyToken, requireAdmin, async (req, res) => {
  try {
    await ensureUserConfigSchema();
    const [rows] = await pool.execute(
      `SELECT u.id AS user_id, u.name, u.email, u.phone, u.username, u.role,
              u.package_plan, u.block_amount, u.credit_limit, u.assigned_vendor_id,
              u.is_active AS is_user_active, u.is_locked, u.wallet_balance,
              ac.id AS cred_id, ac.api_key, ac.h_key, ac.h_pass,
              ac.allowed_ips, ac.whitelisted_ips, ac.callback_url,
              ac.complaint_callback_url, ac.dmt_callback_url,
              COALESCE(ac.is_api_enabled, 0) AS is_api_enabled, ac.last_used_at
       FROM users u
       LEFT JOIN api_credentials ac ON ac.user_id = u.id
       WHERE u.role IN ('RETAILER', 'DISTRIBUTOR', 'APIUSER')
         AND COALESCE(u.is_deleted, 0) = 0
       ORDER BY u.id ASC`
    );

    const apiUsers = rows.map((r) => ({
      user_id: r.user_id,
      name: r.name,
      email: r.email,
      phone: r.phone || '',
      username: r.username || '',
      role: r.role,
      package_plan: r.package_plan || 'Standard',
      block_amount: Number(r.block_amount || 0),
      credit_limit: Number(r.credit_limit || 0),
      assigned_vendor_id: r.assigned_vendor_id ? Number(r.assigned_vendor_id) : null,
      is_user_active: Boolean(r.is_user_active),
      is_locked: Boolean(r.is_locked),
      wallet_balance: Number(r.wallet_balance),
      has_credential: Boolean(r.cred_id),
      api_key_prefix: r.api_key ? `${r.api_key.slice(0, 14)}...` : 'Not Generated',
      h_key: r.h_key || '',
      whitelisted_ips: r.allowed_ips || r.whitelisted_ips || '',
      allowed_ips: r.allowed_ips || r.whitelisted_ips || '',
      callback_url: r.callback_url || '',
      complaint_callback_url: r.complaint_callback_url || '',
      dmt_callback_url: r.dmt_callback_url || '',
      is_api_enabled: Boolean(r.is_api_enabled),
      last_used_at: r.last_used_at || null,
    }));

    return res.status(200).json({ status: 'OK', api_users: apiUsers });
  } catch (err) {
    console.error('List admin API users error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.put('/admin/api-users/:userId/toggle', verifyToken, requireAdmin, async (req, res) => {
  const userId = Number(req.params.userId);
  if (!Number.isInteger(userId) || userId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid userId is required' });
  }

  try {
    const cred = await ensureUserApiCredential(userId);
    if (!cred) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'User not found' });
    }

    const nextEnabled =
      req.body?.is_api_enabled !== undefined
        ? req.body.is_api_enabled
          ? 1
          : 0
        : Number(cred.is_api_enabled) === 1
        ? 0
        : 1;

    await pool.execute('UPDATE api_credentials SET is_api_enabled = ? WHERE user_id = ?', [
      nextEnabled,
      userId,
    ]);

    return res.status(200).json({
      status: 'OK',
      user_id: userId,
      is_api_enabled: Boolean(nextEnabled),
      message: `API access ${nextEnabled ? 'enabled' : 'disabled'} for user #${userId}.`,
    });
  } catch (err) {
    console.error('Toggle admin API user error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/admin/api-users/:userId/reset-key', verifyToken, requireAdmin, async (req, res) => {
  const userId = Number(req.params.userId);
  if (!Number.isInteger(userId) || userId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid userId is required' });
  }

  try {
    const cred = await ensureUserApiCredential(userId);
    if (!cred) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'User not found' });
    }

    const nextKey = generateSecureApiKey();
    await pool.execute('UPDATE api_credentials SET api_key = ? WHERE user_id = ?', [nextKey, userId]);

    return res.status(200).json({
      status: 'OK',
      user_id: userId,
      api_key_prefix: `${nextKey.slice(0, 14)}...`,
      message: `Generated a new API key for user #${userId}.`,
    });
  } catch (err) {
    console.error('Reset admin API key error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

module.exports = {
  router,
  verifyApiKey,
  ensureUserApiCredential,
};
