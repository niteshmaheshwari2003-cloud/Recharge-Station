const express = require('express');
const pool = require('../config/db');
const { verifyToken, requireAdmin, requirePermission, requireKycApproved } = require('../middleware/auth');
const { creditUserWallet } = require('../services/settlement');
const { emitAdminNavCounts, emitToRoom } = require('../services/socketService');

const router = express.Router();

const VALID_PAYMENT_MODES = new Set(['UPI', 'IMPS', 'NEFT', 'RTGS']);
const VALID_FUND_STATUSES = new Set(['PENDING', 'APPROVED', 'REJECTED']);
const VALID_DECISIONS = new Set(['APPROVED', 'REJECTED']);

function formatBank(row) {
  return {
    id: row.id,
    bank_name: row.bank_name,
    account_name: row.account_name,
    account_number: row.account_number,
    ifsc_code: row.ifsc_code,
    upi_id: row.upi_id,
    is_active: Boolean(row.is_active),
    created_at: row.created_at,
  };
}

function formatFundRequest(row) {
  return {
    id: row.id,
    user_id: row.user_id,
    user_name: row.user_name || undefined,
    user_email: row.user_email !== undefined ? row.user_email : undefined,
    bank_account_id: row.bank_account_id,
    company_bank_id: row.company_bank_id ?? null,
    bank_name: row.bank_name || undefined,
    amount: Number(row.amount),
    utr_number: row.utr_number,
    payment_mode: row.payment_mode,
    status: row.status,
    admin_remark: row.admin_remark,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

router.get('/banks', verifyToken, requireKycApproved, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT id, bank_name, account_name, account_number, ifsc_code, upi_id, is_active, created_at
       FROM bank_accounts
       WHERE is_active = 1
       ORDER BY id ASC`
    );
    return res.status(200).json({
      status: 'OK',
      banks: rows.map(formatBank),
    });
  } catch (err) {
    console.error('List banks error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.post('/fund-requests', verifyToken, requireKycApproved, async (req, res) => {
  const parsedAmount = Number(req.body?.amount);
  const amount = Math.round(parsedAmount * 100) / 100;
  const utrNumber = typeof req.body?.utr_number === 'string' ? req.body.utr_number.trim() : '';
  const paymentMode =
    typeof req.body?.payment_mode === 'string' ? req.body.payment_mode.trim().toUpperCase() : '';
  const rawCompanyBankId = req.body?.company_bank_id;
  const companyBankId =
    rawCompanyBankId !== undefined && rawCompanyBankId !== null && String(rawCompanyBankId).trim() !== ''
      ? Number(rawCompanyBankId)
      : null;
  const rawBankId = req.body?.bank_account_id;
  const bankAccountId =
    rawBankId !== undefined && rawBankId !== null && String(rawBankId).trim() !== ''
      ? Number(rawBankId)
      : null;

  if (!Number.isFinite(amount) || amount <= 0 || !utrNumber || !VALID_PAYMENT_MODES.has(paymentMode)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid positive amount, utr_number, and payment_mode (UPI, IMPS, NEFT, RTGS) are required',
    });
  }

  if (companyBankId !== null && (!Number.isInteger(companyBankId) || companyBankId <= 0)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid company_bank_id is required',
    });
  }

  if (bankAccountId !== null && (!Number.isInteger(bankAccountId) || bankAccountId <= 0)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid bank_account_id is required',
    });
  }

  try {
    let resolvedCompanyBankId = companyBankId;
    let resolvedLegacyBankId = bankAccountId;

    if (resolvedCompanyBankId !== null) {
      const [cbRows] = await pool.execute(
        'SELECT id FROM company_banks WHERE id = ? AND is_active = 1 LIMIT 1',
        [resolvedCompanyBankId]
      );
      if (cbRows.length === 0) {
        return res.status(400).json({
          status: 'ERROR',
          message: 'Selected company bank account is not available',
        });
      }
      resolvedLegacyBankId = null;
    } else if (resolvedLegacyBankId !== null) {
      const [cbMatch] = await pool.execute(
        'SELECT id FROM company_banks WHERE id = ? AND is_active = 1 LIMIT 1',
        [resolvedLegacyBankId]
      );
      if (cbMatch.length > 0) {
        resolvedCompanyBankId = resolvedLegacyBankId;
        resolvedLegacyBankId = null;
      } else {
        const [bankRows] = await pool.execute(
          'SELECT id FROM bank_accounts WHERE id = ? AND is_active = 1 LIMIT 1',
          [resolvedLegacyBankId]
        );
        if (bankRows.length === 0) {
          return res.status(400).json({
            status: 'ERROR',
            message: 'Selected bank account is not available',
          });
        }
      }
    }

    const [insertResult] = await pool.execute(
      `INSERT INTO fund_requests (user_id, bank_account_id, company_bank_id, amount, utr_number, payment_mode, status)
       VALUES (?, ?, ?, ?, ?, ?, 'PENDING')`,
      [req.user.id, resolvedLegacyBankId, resolvedCompanyBankId, amount, utrNumber, paymentMode]
    );

    const [rows] = await pool.execute(
      `SELECT fr.*, u.name AS user_name, u.email AS user_email,
              COALESCE(cb.bank_name, ba.bank_name) AS bank_name
       FROM fund_requests fr
       JOIN users u ON u.id = fr.user_id
       LEFT JOIN company_banks cb ON cb.id = fr.company_bank_id
       LEFT JOIN bank_accounts ba ON ba.id = fr.bank_account_id
       WHERE fr.id = ?`,
      [insertResult.insertId]
    );

    emitAdminNavCounts();

    return res.status(201).json({
      status: 'OK',
      fund_request: formatFundRequest(rows[0]),
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'CONFLICT',
        message: 'UTR number has already been submitted',
      });
    }
    console.error('Create fund request error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.get('/fund-requests', verifyToken, requireKycApproved, async (req, res) => {
  const isAdmin = req.user.role === 'ADMIN';
  const statusFilter =
    typeof req.query.status === 'string' && req.query.status.trim() !== ''
      ? req.query.status.trim().toUpperCase()
      : null;

  if (statusFilter && statusFilter !== 'ALL' && !VALID_FUND_STATUSES.has(statusFilter)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Invalid fund request status filter',
    });
  }

  const conditions = [];
  const params = [];
  if (!isAdmin) {
    conditions.push('fr.user_id = ?');
    params.push(req.user.id);
  }
  if (statusFilter && statusFilter !== 'ALL') {
    conditions.push('fr.status = ?');
    params.push(statusFilter);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  try {
    const [rows] = await pool.execute(
      `SELECT fr.*, u.name AS user_name, u.email AS user_email,
              COALESCE(cb.bank_name, ba.bank_name) AS bank_name
       FROM fund_requests fr
       JOIN users u ON u.id = fr.user_id
       LEFT JOIN company_banks cb ON cb.id = fr.company_bank_id
       LEFT JOIN bank_accounts ba ON ba.id = fr.bank_account_id
       ${whereClause}
       ORDER BY fr.created_at DESC, fr.id DESC
       LIMIT 200`,
      params
    );

    return res.status(200).json({
      status: 'OK',
      fund_requests: rows.map(formatFundRequest),
    });
  } catch (err) {
    console.error('List fund requests error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.put('/admin/fund-requests/:id', verifyToken, requireAdmin, requirePermission('wallet', 'edit'), async (req, res) => {
  const requestId = Number(req.params.id);
  const nextStatus =
    typeof req.body?.status === 'string' ? req.body.status.trim().toUpperCase() : '';
  const adminRemark =
    typeof req.body?.admin_remark === 'string' && req.body.admin_remark.trim() !== ''
      ? req.body.admin_remark.trim().slice(0, 500)
      : null;

  if (!Number.isInteger(requestId) || requestId <= 0 || !VALID_DECISIONS.has(nextStatus)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid fund request ID and status (APPROVED or REJECTED) are required',
    });
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [reqRows] = await conn.execute(
      'SELECT * FROM fund_requests WHERE id = ? FOR UPDATE',
      [requestId]
    );
    if (reqRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Fund request not found',
      });
    }

    const fundReq = reqRows[0];
    if (fundReq.status !== 'PENDING') {
      await conn.rollback();
      return res.status(409).json({
        status: 'ALREADY_PROCESSED',
        message: `Fund request has already been ${fundReq.status}`,
      });
    }

    await conn.execute(
      'UPDATE fund_requests SET status = ?, admin_remark = ? WHERE id = ?',
      [nextStatus, adminRemark, requestId]
    );

    let creditResult = null;
    if (nextStatus === 'APPROVED') {
      creditResult = await creditUserWallet(conn, {
        userId: fundReq.user_id,
        txnId: null,
        type: 'CREDIT',
        txnType: 'FUND_LOAD',
        amount: fundReq.amount,
        remark: `Fund Request #${requestId} Approved`,
      });
    }

    await conn.commit();

    const [updatedRows] = await pool.execute(
      `SELECT fr.*, u.name AS user_name, u.email AS user_email,
              COALESCE(cb.bank_name, ba.bank_name) AS bank_name
       FROM fund_requests fr
       JOIN users u ON u.id = fr.user_id
       LEFT JOIN company_banks cb ON cb.id = fr.company_bank_id
       LEFT JOIN bank_accounts ba ON ba.id = fr.bank_account_id
       WHERE fr.id = ?`,
      [requestId]
    );

    emitAdminNavCounts();
    if (nextStatus === 'APPROVED' && creditResult?.closing_balance !== undefined) {
      emitToRoom(`retailer:${fundReq.user_id}`, 'wallet:updated', {
        user_id: fundReq.user_id,
        wallet_balance: creditResult.closing_balance,
      });
    }

    return res.status(200).json({
      status: 'OK',
      fund_request: formatFundRequest(updatedRows[0]),
      wallet_credited: nextStatus === 'APPROVED',
      closing_balance: creditResult?.closing_balance ?? null,
    });
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_) {
        // Ignore rollback errors
      }
    }
    console.error('Update fund request error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  } finally {
    if (conn) {
      conn.release();
    }
  }
});

module.exports = router;
