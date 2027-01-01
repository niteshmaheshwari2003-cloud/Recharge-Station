const crypto = require('crypto');
const express = require('express');
const pool = require('../config/db');
const {
  normalizeCallbackStatus,
  handleVendorCallbackUpdate,
} = require('../services/vendorCallbackService');

const router = express.Router();

function normalizeIp(rawIp) {
  let ip = String(rawIp || '').trim();
  if (ip.includes(',')) {
    ip = ip.split(',')[0].trim();
  }
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  return ip;
}

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'] || req.headers['cf-connecting-ip'];
  return normalizeIp(forwarded || req.ip || req.socket?.remoteAddress || '');
}

function safeSecretEqual(supplied, expected) {
  const a = Buffer.from(String(supplied || ''), 'utf8');
  const b = Buffer.from(String(expected || ''), 'utf8');
  if (a.length === 0 || b.length === 0 || a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

async function resolveVendorByCode(vendorCode) {
  const raw = String(vendorCode || '').trim();
  if (!raw) return null;

  const normalizedSlug = raw.toLowerCase().replace(/[\s-]+/g, '_');
  const numericId = /^\d+$/.test(raw) ? Number(raw) : null;

  const [rows] = await pool.execute(
    `SELECT id, name, vendor_code, api_key, webhook_secret, is_active
     FROM vendors
     WHERE LOWER(COALESCE(vendor_code, '')) = ?
        OR LOWER(REPLACE(REPLACE(name, ' ', '_'), '-', '_')) = ?
        ${numericId ? 'OR id = ?' : ''}
     ORDER BY is_active DESC, id ASC
     LIMIT 1`,
    numericId ? [raw.toLowerCase(), normalizedSlug, numericId] : [raw.toLowerCase(), normalizedSlug]
  );

  return rows.length > 0 ? rows[0] : null;
}

function parseWhitelistIps() {
  const raw = String(process.env.VENDOR_WEBHOOK_IP_WHITELIST || '').trim();
  if (!raw) return [];
  return raw
    .split(',')
    .map((entry) => normalizeIp(entry))
    .filter(Boolean);
}

function extractSuppliedToken(req, payload) {
  const authHeader = String(req.headers.authorization || '').trim();
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  if (bearerMatch) return bearerMatch[1].trim();

  const candidates = [
    req.headers['x-webhook-secret'],
    req.headers['x-vendor-secret'],
    req.headers['x-api-key'],
    payload.secret,
    payload.token,
    payload.webhook_secret,
    payload.api_key,
  ];
  for (const val of candidates) {
    if (typeof val === 'string' && val.trim() !== '') {
      return val.trim();
    }
  }
  return '';
}

function verifyWebhookAuthenticity(req, payload, vendor, vendorCode) {
  const whitelist = parseWhitelistIps();
  const clientIp = getClientIp(req);

  const envVendorSecretKey = `VENDOR_WEBHOOK_SECRET_${String(vendorCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '_')}`;

  const expectedSecrets = [
    process.env[envVendorSecretKey],
    vendor?.webhook_secret,
    process.env.VENDOR_WEBHOOK_SECRET,
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean);

  if (whitelist.length > 0 && !whitelist.includes(clientIp)) {
    return {
      ok: false,
      statusCode: 403,
      message: `Webhook caller IP ${clientIp || 'unknown'} is not in VENDOR_WEBHOOK_IP_WHITELIST`,
    };
  }

  if (expectedSecrets.length > 0) {
    const supplied = extractSuppliedToken(req, payload);
    const matchesSecret = expectedSecrets.some((secret) => safeSecretEqual(supplied, secret));
    if (!matchesSecret) {
      return {
        ok: false,
        statusCode: 401,
        message: 'Invalid or missing vendor webhook secret token',
      };
    }
  } else if (whitelist.length === 0 && process.env.NODE_ENV === 'production') {
    return {
      ok: false,
      statusCode: 401,
      message: 'Webhook secret or IP whitelist must be configured in production',
    };
  }

  return { ok: true, clientIp };
}

async function handleVendorWebhook(req, res) {
  const vendorCode = String(req.params.vendorCode || '').trim();
  const mergedPayload = {
    ...(req.query && typeof req.query === 'object' ? req.query : {}),
    ...(req.body && typeof req.body === 'object' ? req.body : {}),
  };

  try {
    const vendor = await resolveVendorByCode(vendorCode);

    const authCheck = verifyWebhookAuthenticity(req, mergedPayload, vendor, vendorCode);
    if (!authCheck.ok) {
      return res.status(authCheck.statusCode).json({
        status: authCheck.statusCode === 403 ? 'FORBIDDEN' : 'UNAUTHORIZED',
        message: authCheck.message,
      });
    }

    const txnIdentifier = String(
      mergedPayload.txnId ||
        mergedPayload.txn_id ||
        mergedPayload.client_id ||
        mergedPayload.client_req_id ||
        mergedPayload.our_txn_id ||
        mergedPayload.order_id ||
        mergedPayload.vendor_txn_id ||
        ''
    ).trim();

    const rawStatus =
      mergedPayload.status || mergedPayload.txn_status || mergedPayload.result || '';
    const normalizedStatus = normalizeCallbackStatus(rawStatus);

    const rawOpRef =
      mergedPayload.opRefId ||
      mergedPayload.op_ref_id ||
      mergedPayload.op_txn_id ||
      mergedPayload.opid ||
      mergedPayload.ref_id ||
      mergedPayload.utr ||
      null;
    const opRefId =
      typeof rawOpRef === 'string' && rawOpRef.trim() !== ''
        ? rawOpRef.trim()
        : rawOpRef !== null && rawOpRef !== undefined && String(rawOpRef).trim() !== ''
        ? String(rawOpRef).trim()
        : null;

    const rawVendorTxnId = mergedPayload.vendorTxnId || mergedPayload.vendor_txn_id || null;
    const vendorTxnId =
      typeof rawVendorTxnId === 'string' && rawVendorTxnId.trim() !== ''
        ? rawVendorTxnId.trim()
        : opRefId;

    if (!txnIdentifier || !normalizedStatus) {
      return res.status(400).json({
        status: 'ERROR',
        message:
          'Valid txnId (or client_id / order_id) and status (SUCCESS, FAILED, or PENDING) are required',
      });
    }

    const outcome = await handleVendorCallbackUpdate({
      txnIdentifier,
      status: normalizedStatus,
      opRefId,
      vendorTxnId,
      opTxnId: opRefId,
      vendorId: vendor?.id ?? null,
      source: `webhook:${vendorCode || 'vendor'}`,
      rawMessage: mergedPayload.message || mergedPayload.msg || null,
      allowLateSuccessReDebit: false,
    });

    if (!outcome.found) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: outcome.message || `Transaction ${txnIdentifier} not found`,
      });
    }

    if (outcome.duplicate || outcome.skipped) {
      return res.status(200).json({
        status: 'IGNORED',
        duplicate: true,
        message: `Transaction ${outcome.txn_id} is already finalized in ${outcome.status} state`,
        txn_id: outcome.txn_id,
        current_status: outcome.status,
        op_ref_id: outcome.op_ref_id,
        refunded: false,
        resolved_complaints: outcome.resolved_complaints || 0,
      });
    }

    if (outcome.status === 'PENDING' && !outcome.settled) {
      return res.status(200).json({
        status: 'PENDING',
        txn_id: outcome.txn_id,
        current_status: outcome.status,
        vendor_id: vendor?.id ?? null,
      });
    }

    return res.status(200).json({
      status: 'OK',
      vendor_code: vendor?.vendor_code || vendorCode,
      txn_id: outcome.txn_id,
      final_status: outcome.status,
      op_ref_id: outcome.op_ref_id,
      op_txn_id: outcome.op_txn_id,
      refunded: Boolean(outcome.refunded),
      commission_credited: Number(outcome.commission_credited || 0),
      resolved_complaints: outcome.resolved_complaints || 0,
    });
  } catch (err) {
    console.error(`Vendor webhook (${vendorCode}) error:`, err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
}

router.post('/vendor/:vendorCode', handleVendorWebhook);
router.get('/vendor/:vendorCode', handleVendorWebhook);

const callbackRouter = express.Router();
callbackRouter.post('/:vendorCode', handleVendorWebhook);
callbackRouter.get('/:vendorCode', handleVendorWebhook);

router.callbackRouter = callbackRouter;

module.exports = router;
