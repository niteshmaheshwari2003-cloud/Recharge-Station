const crypto = require('crypto');
const http = require('http');
const path = require('path');
const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });

const pool = require('./config/db');
const { rechargeQueue } = require('./config/queue');
const {
  finalizeTransaction,
  autoResolvePendingComplaints,
} = require('./services/settlement');
const { processLateSuccessReDebit } = require('./services/reDebitService');
const {
  RechargeRequestError,
  executeRechargeRequest,
} = require('./services/rechargeService');
const { validateExtRechargeAmount } = require('./services/planService');
const { ensureUserConfigSchema } = require('./services/userConfigService');

const MOBILE_NUMBER_REGEX = /^[6-9]\d{9}$/;
const { getJwtSecret, verifyToken, requireKycApproved } = require('./middleware/auth');
const kycRoutes = require('./routes/kycRoutes');
const { attachSocketServer, isOriginAllowed } = require('./services/socketService');
const authRoutes = require('./routes/authRoutes');
const adminRoutes = require('./routes/adminRoutes');
const analyticsRoutes = require('./routes/analyticsRoutes');
const vendorRoutes = require('./routes/vendorRoutes');
const invoiceRoutes = require('./routes/invoiceRoutes');
const switchRoutes = require('./routes/switchRoutes');
const complaintRoutes = require('./routes/complaintRoutes');
const marginRoutes = require('./routes/marginRoutes');
const fundRoutes = require('./routes/fundRoutes');
const walletRoutes = require('./routes/walletRoutes');
const bankRoutes = require('./routes/bankRoutes');
const vanRoutes = require('./routes/vanRoutes');
const twoFactorRoutes = require('./routes/twoFactorRoutes');
const whatsappRoutes = require('./routes/whatsappRoutes');
const settingsRoutes = require('./routes/settingsRoutes');
const daybookRoutes = require('./routes/daybookRoutes');
const webhookRoutes = require('./routes/webhookRoutes');
const retailerReportRoutes = require('./routes/retailerReportRoutes');
const adminReportsRoutes = require('./routes/adminReportsRoutes');
const aiAuditRoutes = require('./routes/aiAuditRoutes');
const stockRoutes = require('./routes/stockRoutes');
const planRoutes = require('./routes/planRoutes');
const demoVendorRoutes = require('./routes/demoVendorRoutes');
const roleRoutes = require('./routes/roleRoutes');
const { ensureDemoLiveVendor } = require('./services/vendorService');
const { ensureInvoiceSchema, generateMonthlyInvoices } = require('./services/invoiceService');
const cron = require('node-cron');
const { router: developerApiRoutes } = require('./routes/developerApiRoutes');

const app = express();
app.use(
  cors({
    origin(origin, callback) {
      if (isOriginAllowed(origin)) {
        return callback(null, true);
      }
      return callback(new Error(`Origin ${origin} not allowed by CORS`));
    },
    credentials: true,
    exposedHeaders: ['Content-Disposition'],
  })
);
app.use(express.json({ limit: '5mb' }));
app.use('/uploads/kyc', (_req, res) => {
  return res.status(403).json({
    status: 'FORBIDDEN',
    message: 'Direct access to KYC documents is disabled. Authentication required.',
  });
});
app.use('/uploads', express.static(path.resolve(__dirname, 'uploads')));

app.use('/api/v1/auth', authRoutes);
app.use('/api/v1', kycRoutes);
app.use('/api', kycRoutes);
app.use('/api/v1/admin/ai-audit', aiAuditRoutes);
app.use('/api/admin/ai-audit', aiAuditRoutes);
app.use('/api/v1/admin/reports', adminReportsRoutes);
app.use('/api/admin/reports', adminReportsRoutes);
app.use('/api/v1/admin/plans', planRoutes.adminRouter);
app.use('/api/admin/plans', planRoutes.adminRouter);
app.use('/api/v1/admin/roles', roleRoutes);
app.use('/api/admin/roles', roleRoutes);
app.use('/api/v1/admin', adminRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/webhooks', webhookRoutes);
app.use('/api/v1/callbacks', webhookRoutes.callbackRouter);
app.use('/api/callbacks', webhookRoutes.callbackRouter);
app.use('/api/v1/demo-vendor', demoVendorRoutes);
app.use('/api/v1/retailer', retailerReportRoutes);
app.use('/api/retailer', retailerReportRoutes);
app.use('/api/v1/partner', retailerReportRoutes);
app.use('/api/partner', retailerReportRoutes);
app.use('/api/v1/user', retailerReportRoutes);
app.use('/api/user', retailerReportRoutes);
app.use('/api/v1/admin', analyticsRoutes);
app.use('/api/v1/admin', switchRoutes);
app.use('/api/admin', switchRoutes);
app.use('/api/v1/admin/settings', settingsRoutes);
app.use('/api/v1/admin/daybook', daybookRoutes);
app.use('/api/v1/admin/vendors', vendorRoutes);
app.use('/api/v1', invoiceRoutes);
app.use('/api', invoiceRoutes);
app.use('/api/v1', complaintRoutes);
app.use('/api/v1', marginRoutes);
app.use('/api/v1', fundRoutes);
app.use('/api/v1', walletRoutes);
app.use('/api/v1', bankRoutes);
app.use('/api/v1', vanRoutes);
app.use('/api/v1', twoFactorRoutes);
app.use('/api/v1', whatsappRoutes);
app.use('/api/v1', stockRoutes);
app.use('/api', stockRoutes);
app.use('/api/v1/plans', planRoutes);
app.use('/api/plans', planRoutes);
app.use('/api/v1', developerApiRoutes);

/**
 * Resolve user record ({ id, is_active }) from API key, Bearer JWT, or user_id.
 * Returns null if credentials are missing or invalid.
 */
async function resolveUser(req) {
  await ensureUserConfigSchema();
  const apiKey = req.headers['x-api-key'] || req.body?.api_key;
  if (typeof apiKey === 'string' && apiKey.trim() !== '') {
    const [rows] = await pool.execute(
      'SELECT id, role, status, kyc_status, is_active, is_locked, can_use_new_recharge, block_amount, credit_limit, assigned_vendor_id FROM users WHERE api_key = ? LIMIT 1',
      [apiKey.trim()]
    );
    return rows.length > 0 ? { ...rows[0], authType: 'API_KEY' } : null;
  }

  const authHeader = req.headers.authorization || '';
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  if (bearerMatch) {
    try {
      const decoded = jwt.verify(bearerMatch[1].trim(), getJwtSecret());
      const [rows] = await pool.execute(
        'SELECT id, role, status, kyc_status, is_active, is_locked, can_use_new_recharge, block_amount, credit_limit, assigned_vendor_id FROM users WHERE id = ? LIMIT 1',
        [decoded.id]
      );
      return rows.length > 0 ? { ...rows[0], authType: 'JWT' } : null;
    } catch (_) {
      return null;
    }
  }

  const userId = Number(req.body?.user_id);
  if (Number.isInteger(userId) && userId > 0) {
    const [rows] = await pool.execute(
      'SELECT id, role, status, kyc_status, is_active, is_locked, can_use_new_recharge, block_amount, credit_limit, assigned_vendor_id FROM users WHERE id = ? LIMIT 1',
      [userId]
    );
    return rows.length > 0 ? { ...rows[0], authType: 'USER_ID' } : null;
  }

  return null;
}

async function handleRechargeSubmit(req, res) {
  const mobile = typeof req.body?.mobile === 'string' ? req.body.mobile.trim() : '';
  const operator = typeof req.body?.operator === 'string' ? req.body.operator.trim() : '';
  const circle =
    typeof req.body?.circle === 'string' && req.body.circle.trim() !== ''
      ? req.body.circle.trim()
      : 'ALL';
  const parsedAmount = Number(req.body?.amount);
  const amount = Math.round(parsedAmount * 100) / 100;

  if (!MOBILE_NUMBER_REGEX.test(mobile)) {
    return res.status(400).json({
      status: 'FAILED',
      error_code: 'INVALID_MOBILE',
      message: 'Please enter a valid 10-digit mobile number',
    });
  }

  if (!operator) {
    return res.status(400).json({
      status: 'FAILED',
      error_code: 'INVALID_PARAMETERS',
      message: 'Operator is required.',
    });
  }

  if (!Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({
      status: 'FAILED',
      error_code: 'INVALID_PLAN_AMOUNT',
      message: 'Please select a valid recharge plan amount',
    });
  }

  try {
    const user = await resolveUser(req);
    if (!user) {
      return res.status(401).json({
        status: 'UNAUTHORIZED',
        message: 'Valid x-api-key or user_id is required',
      });
    }

    if (
      String(user.role || '').toUpperCase() !== 'ADMIN' &&
      String(user.kyc_status || 'PENDING').toUpperCase() !== 'APPROVED'
    ) {
      return res.status(403).json({
        status: 'FAILED',
        error_code: 'KYC_PENDING',
        message: 'KYC verification pending. Please complete KYC and wait for Admin approval.',
      });
    }

    if (user.authType !== 'API_KEY' && Number(user.can_use_new_recharge ?? 1) === 0) {
      return res.status(403).json({
        status: 'FORBIDDEN',
        error_code: 'NEW_RECHARGE_DISABLED',
        message: 'New Recharge feature is disabled for your account',
      });
    }

    const planCheck = await validateExtRechargeAmount({ operator, circle, amount });
    if (!planCheck.valid) {
      return res.status(400).json({
        status: 'FAILED',
        error_code: planCheck.errorCode || 'INVALID_PLAN_AMOUNT',
        message: planCheck.message || 'Please select a valid recharge plan amount',
      });
    }

    const rawClientTxnId =
      req.body?.client_txn_id ??
      req.body?.client_id ??
      req.body?.client_req_id ??
      req.body?.req_id ??
      req.body?.requester_txn_id ??
      req.body?.user_req_id ??
      null;

    const minMarginParam =
      req.body?.min_margin ?? req.body?.req_margin ?? req.body?.required_margin ?? null;

    const outcome = await executeRechargeRequest({
      userId: user.id,
      isUserActive: Boolean(user.is_active),
      isUserLocked: Boolean(user.is_locked),
      blockAmount: Number(user.block_amount || 0),
      creditLimit: Number(user.credit_limit || 0),
      mobile,
      operator,
      circle: req.body?.circle || null,
      amount,
      minMargin: minMarginParam,
      userReqId: rawClientTxnId,
      clientTxnId: rawClientTxnId,
    });

    return res.status(202).json({
      status: outcome.status || 'PROCESSING',
      message: 'Recharge submitted for processing.',
      ...outcome,
    });
  } catch (err) {
    if (err instanceof RechargeRequestError) {
      return res.status(err.statusCode).json({
        status: err.status,
        error_code: err.errorCode || err.status,
        message: err.message,
        ...err.extra,
      });
    }
    console.error('Recharge API error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
}

app.post('/api/v1/recharge', handleRechargeSubmit);
app.post('/api/recharge', handleRechargeSubmit);

app.get('/api/v1/transactions', verifyToken, requireKycApproved, async (req, res) => {
  const statusFilter =
    typeof req.query.status === 'string' && req.query.status.trim() !== ''
      ? req.query.status.trim().toUpperCase()
      : null;

  const validStatuses = new Set(['ACCEPTED', 'PENDING', 'SUCCESS', 'FAILED']);
  if (statusFilter && !validStatuses.has(statusFilter)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Invalid status filter; expected ACCEPTED, PENDING, SUCCESS, or FAILED',
    });
  }

  const rawLimit = Number(req.query.limit);
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 200) : 50;

  try {
    let statusWhere = '';
    const params = [req.user.id];
    if (statusFilter === 'PENDING') {
      statusWhere = "AND status IN ('PENDING', 'ACCEPTED')";
    } else if (statusFilter) {
      statusWhere = 'AND status = ?';
      params.push(statusFilter);
    }
    params.push(limit);

    const query = `
      SELECT id, txn_id, user_id, mobile, operator, circle, amount, status, op_ref_id,
             req_time, res_time, status_msg, our_txn_id, vendor_txn_id, op_txn_id,
             user_req_id, client_txn_id, resend_count, resend_time, resend_by, created_at, updated_at
      FROM transactions
      WHERE user_id = ?
      ${statusWhere}
      ORDER BY created_at DESC
      LIMIT ?
    `;
    const [rows] = await pool.query(query, params);
    const isAdminUser = req.user?.role === 'ADMIN';

    return res.status(200).json({
      status: 'OK',
      transactions: rows.map((row) => {
        const rawStatus = String(row.status || '').toUpperCase();
        return {
          ...row,
          client_txn_id: row.client_txn_id || row.user_req_id || null,
          status: !isAdminUser && rawStatus === 'ACCEPTED' ? 'PENDING' : row.status,
          amount: Number(row.amount),
        };
      }),
    });
  } catch (err) {
    console.error('List user transactions error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

app.post('/api/v1/callback/supplier', async (req, res) => {
  const txnId = String(req.body?.txn_id || req.body?.order_id || '').trim();
  const finalStatus = String(req.body?.status || '').trim().toUpperCase();
  const opRefId =
    typeof req.body?.op_ref_id === 'string' && req.body.op_ref_id.trim() !== ''
      ? req.body.op_ref_id.trim()
      : null;
  const opTxnId =
    typeof req.body?.op_txn_id === 'string' && req.body.op_txn_id.trim() !== ''
      ? req.body.op_txn_id.trim()
      : opRefId;
  const vendorTxnId =
    typeof req.body?.vendor_txn_id === 'string' && req.body.vendor_txn_id.trim() !== ''
      ? req.body.vendor_txn_id.trim()
      : opRefId;

  if (!txnId || (finalStatus !== 'SUCCESS' && finalStatus !== 'FAILED')) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid txn_id (or order_id) and status (SUCCESS or FAILED) are required',
    });
  }

  try {
    const [lookupRows] = await pool.execute(
      'SELECT txn_id FROM transactions WHERE txn_id = ? OR our_txn_id = ? LIMIT 1',
      [txnId, txnId]
    );
    const targetTxnId = lookupRows.length > 0 ? lookupRows[0].txn_id : txnId;

    const result = await finalizeTransaction(
      targetTxnId,
      finalStatus,
      opRefId,
      ['PENDING', 'ACCEPTED'],
      null,
      {
        setResTime: true,
        statusMsg: `|callback-status=${finalStatus}${opTxnId ? ` ref=${opTxnId}` : ''}`,
        vendorTxnId,
        opTxnId,
        autoResolveComplaintsSource: 'callback',
      }
    );
    if (!result.found) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: `Transaction ${txnId} not found`,
      });
    }

    let resolvedComplaints = result.resolved_complaints || 0;
    if (result.skipped) {
      if (result.status === 'FAILED' && finalStatus === 'SUCCESS') {
        const reDebitResult = await processLateSuccessReDebit(
          targetTxnId,
          opTxnId,
          'Vendor webhook callback pushed SUCCESS after FAILED',
          { vendorTxnId }
        );
        if (reDebitResult.re_debited) {
          return res.status(200).json({
            status: 'OK',
            re_debited: true,
            txn_id: reDebitResult.txn_id,
            final_status: 'SUCCESS',
            op_txn_id: reDebitResult.op_txn_id,
            wallet_before: reDebitResult.wallet_before,
            wallet_after: reDebitResult.wallet_after,
            is_negative_balance: reDebitResult.is_negative_balance,
            resolved_complaints: reDebitResult.resolved_complaints,
          });
        }
      }

      if (result.status === 'SUCCESS' || result.status === 'FAILED') {
        resolvedComplaints = await autoResolvePendingComplaints(
          targetTxnId,
          result.status,
          opTxnId || result.op_ref_id,
          'callback'
        );
      }
      return res.status(200).json({
        status: 'IGNORED',
        message: `Transaction already in ${result.status} state`,
        txn_id: targetTxnId,
        current_status: result.status,
        resolved_complaints: resolvedComplaints,
      });
    }

    return res.status(200).json({
      status: 'OK',
      txn_id: targetTxnId,
      final_status: result.status,
      op_ref_id: result.op_ref_id,
      op_txn_id: result.op_txn_id,
      refunded: result.refunded,
      resolved_complaints: resolvedComplaints,
    });
  } catch (err) {
    console.error('Supplier callback error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

const PORT = Number(process.env.PORT) || 5000;
const httpServer = http.createServer(app);
attachSocketServer(httpServer);

httpServer.listen(PORT, () => {
  console.log(`Recharge Station API + Socket.io listening on port ${PORT}`);
  ensureDemoLiveVendor().catch(() => {});
  ensureInvoiceSchema().catch((err) => {
    console.error('Invoice schema initialization warning:', err.message);
  });
  if (process.env.ENABLE_MONTHLY_INVOICE_CRON !== 'false') {
    cron.schedule('5 0 1 * *', () => {
      generateMonthlyInvoices().catch((err) => {
        console.error('[MonthlyInvoiceCron] Error:', err.message);
      });
    });
  }
});
