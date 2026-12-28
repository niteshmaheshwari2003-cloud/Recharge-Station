const express = require('express');
const pool = require('../config/db');
const { verifyToken, requireAdmin, requireKycApproved } = require('../middleware/auth');
const { creditUserWallet } = require('../services/settlement');

const router = express.Router();

const VALID_PAYMENT_MODES = new Set(['IMPS', 'NEFT', 'RTGS', 'UPI', 'CASH', 'OTHER']);
const VALID_FUND_STATUSES = new Set(['PENDING', 'APPROVED', 'REJECTED']);

function formatFundRequestRow(row) {
  return {
    id: row.id,
    user_id: row.user_id,
    user_name: row.user_name || undefined,
    user_email: row.user_email !== undefined ? row.user_email : undefined,
    bank_id: row.company_bank_id ?? row.bank_account_id ?? null,
    company_bank_id: row.company_bank_id ?? null,
    bank_account_id: row.bank_account_id ?? null,
    bank_name: row.bank_name || undefined,
    amount: Number(row.amount),
    payment_mode: row.payment_mode,
    utr_number: row.utr_number,
    user_remark: row.user_remark || null,
    admin_remark: row.admin_remark || null,
    status: row.status,
    approved_by: row.approved_by || null,
    approved_at: row.approved_at || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

router.post('/retailer/fund-requests', verifyToken, requireKycApproved, async (req, res) => {
  const rawBankId = req.body?.bank_id ?? req.body?.company_bank_id ?? null;
  const bankId =
    rawBankId !== null && rawBankId !== undefined && String(rawBankId).trim() !== ''
      ? Number(rawBankId)
      : null;
  const parsedAmount = Number(req.body?.amount);
  const amount = Math.round(parsedAmount * 100) / 100;
  const paymentMode =
    typeof req.body?.payment_mode === 'string' && req.body.payment_mode.trim() !== ''
      ? req.body.payment_mode.trim().toUpperCase()
      : 'IMPS';
  const utrNumber =
    typeof req.body?.utr_number === 'string' ? req.body.utr_number.trim().slice(0, 100) : '';
  const userRemark =
    typeof req.body?.user_remark === 'string' && req.body.user_remark.trim() !== ''
      ? req.body.user_remark.trim().slice(0, 255)
      : null;

  if (!Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid positive amount is required',
    });
  }
  if (!VALID_PAYMENT_MODES.has(paymentMode)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'payment_mode must be IMPS, NEFT, RTGS, UPI, CASH, or OTHER',
    });
  }
  if (!utrNumber) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'UTR / Reference number is required',
    });
  }
  if (bankId !== null && (!Number.isInteger(bankId) || bankId <= 0)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid bank_id is required',
    });
  }

  try {
    if (bankId !== null) {
      const [bankRows] = await pool.execute(
        'SELECT id FROM company_banks WHERE id = ? AND is_active = 1 LIMIT 1',
        [bankId]
      );
      if (bankRows.length === 0) {
        return res.status(400).json({
          status: 'ERROR',
          message: 'Selected company bank account is not active or does not exist',
        });
      }
    }

    const [dupFundRows] = await pool.execute(
      'SELECT id FROM fund_requests WHERE utr_number = ? LIMIT 1',
      [utrNumber]
    );
    if (dupFundRows.length > 0) {
      return res.status(409).json({
        status: 'CONFLICT',
        message: 'UTR / Reference number has already been submitted',
      });
    }

    const [dupVanRows] = await pool.execute(
      'SELECT id FROM van_transactions WHERE utr = ? LIMIT 1',
      [utrNumber]
    );
    if (dupVanRows.length > 0) {
      return res.status(409).json({
        status: 'CONFLICT',
        message: 'UTR number was already processed via VAN Auto Wallet Load',
      });
    }

    const [insertResult] = await pool.execute(
      `INSERT INTO fund_requests
         (user_id, company_bank_id, amount, payment_mode, utr_number, user_remark, status)
       VALUES (?, ?, ?, ?, ?, ?, 'PENDING')`,
      [req.user.id, bankId, amount, paymentMode, utrNumber, userRemark]
    );

    const [rows] = await pool.execute(
      `SELECT fr.*, u.name AS user_name, u.email AS user_email,
              COALESCE(cb.bank_name, ba.bank_name) AS bank_name
       FROM fund_requests fr
       JOIN users u ON u.id = fr.user_id
       LEFT JOIN company_banks cb ON cb.id = fr.company_bank_id
       LEFT JOIN bank_accounts ba ON ba.id = fr.bank_account_id
       WHERE fr.id = ?
       LIMIT 1`,
      [insertResult.insertId]
    );

    return res.status(201).json({
      status: 'OK',
      fund_request: formatFundRequestRow(rows[0]),
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'CONFLICT',
        message: 'UTR / Reference number has already been submitted',
      });
    }
    console.error('Retailer create fund request error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/retailer/fund-requests', verifyToken, requireKycApproved, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT fr.*, u.name AS user_name, u.email AS user_email,
              COALESCE(cb.bank_name, ba.bank_name) AS bank_name
       FROM fund_requests fr
       JOIN users u ON u.id = fr.user_id
       LEFT JOIN company_banks cb ON cb.id = fr.company_bank_id
       LEFT JOIN bank_accounts ba ON ba.id = fr.bank_account_id
       WHERE fr.user_id = ?
       ORDER BY fr.created_at DESC, fr.id DESC
       LIMIT 200`,
      [req.user.id]
    );

    return res.status(200).json({
      status: 'OK',
      fund_requests: rows.map(formatFundRequestRow),
    });
  } catch (err) {
    console.error('Retailer list fund requests error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/admin/fund-requests', verifyToken, requireAdmin, async (req, res) => {
  const statusFilter =
    typeof req.query.status === 'string' && req.query.status.trim() !== ''
      ? req.query.status.trim().toUpperCase()
      : 'ALL';
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const dateFrom =
    typeof req.query.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from.trim())
      ? req.query.from.trim()
      : null;
  const dateTo =
    typeof req.query.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to.trim())
      ? req.query.to.trim()
      : null;

  if (statusFilter !== 'ALL' && !VALID_FUND_STATUSES.has(statusFilter)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Invalid status filter; expected ALL, PENDING, APPROVED, or REJECTED',
    });
  }

  const conditions = [];
  const params = [];
  if (statusFilter !== 'ALL') {
    conditions.push('fr.status = ?');
    params.push(statusFilter);
  }
  if (dateFrom) {
    conditions.push('fr.created_at >= ?');
    params.push(`${dateFrom} 00:00:00`);
  }
  if (dateTo) {
    conditions.push('fr.created_at <= ?');
    params.push(`${dateTo} 23:59:59`);
  }
  if (search) {
    conditions.push(
      '(fr.utr_number LIKE ? OR u.name LIKE ? OR u.email LIKE ? OR fr.user_remark LIKE ?)'
    );
    params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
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
      fund_requests: rows.map(formatFundRequestRow),
    });
  } catch (err) {
    console.error('Admin list fund requests error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/admin/fund-requests/:id/approve', verifyToken, requireAdmin, async (req, res) => {
  const requestId = Number(req.params.id);
  const adminRemark =
    typeof req.body?.admin_remark === 'string' && req.body.admin_remark.trim() !== ''
      ? req.body.admin_remark.trim().slice(0, 255)
      : null;

  if (!Number.isInteger(requestId) || requestId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid fund request ID is required' });
  }

  const approvedBy = String(req.user.name || req.user.email || `Admin #${req.user.id}`).slice(
    0,
    100
  );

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
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Fund request not found' });
    }

    const fundReq = reqRows[0];
    if (fundReq.status !== 'PENDING') {
      await conn.rollback();
      return res.status(409).json({
        status: 'ALREADY_PROCESSED',
        message: `Fund request #${requestId} has already been ${fundReq.status}`,
      });
    }

    await conn.execute('SELECT id FROM users WHERE id = ? FOR UPDATE', [fundReq.user_id]);

    await conn.execute(
      `UPDATE fund_requests
       SET status = 'APPROVED',
           admin_remark = COALESCE(?, admin_remark),
           approved_by = ?,
           approved_at = NOW()
       WHERE id = ?`,
      [adminRemark, approvedBy, requestId]
    );

    const creditRes = await creditUserWallet(conn, {
      userId: fundReq.user_id,
      txnId: null,
      type: 'CREDIT',
      txnType: 'FUND_LOAD',
      amount: fundReq.amount,
      remark: `Fund Request Approved | UTR: ${fundReq.utr_number}`,
    });

    await conn.commit();

    const [updatedRows] = await pool.execute(
      `SELECT fr.*, u.name AS user_name, u.email AS user_email,
              COALESCE(cb.bank_name, ba.bank_name) AS bank_name
       FROM fund_requests fr
       JOIN users u ON u.id = fr.user_id
       LEFT JOIN company_banks cb ON cb.id = fr.company_bank_id
       LEFT JOIN bank_accounts ba ON ba.id = fr.bank_account_id
       WHERE fr.id = ?
       LIMIT 1`,
      [requestId]
    );

    return res.status(200).json({
      status: 'OK',
      fund_request: formatFundRequestRow(updatedRows[0]),
      opening_balance: creditRes?.opening_balance ?? null,
      closing_balance: creditRes?.closing_balance ?? null,
    });
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_) {
        // Ignore rollback error
      }
    }
    console.error('Approve fund request error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  } finally {
    if (conn) {
      conn.release();
    }
  }
});

router.post('/admin/fund-requests/:id/reject', verifyToken, requireAdmin, async (req, res) => {
  const requestId = Number(req.params.id);
  const adminRemark =
    typeof req.body?.admin_remark === 'string' && req.body.admin_remark.trim() !== ''
      ? req.body.admin_remark.trim().slice(0, 255)
      : null;

  if (!Number.isInteger(requestId) || requestId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid fund request ID is required' });
  }

  const reviewedBy = String(req.user.name || req.user.email || `Admin #${req.user.id}`).slice(
    0,
    100
  );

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
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Fund request not found' });
    }

    const fundReq = reqRows[0];
    if (fundReq.status !== 'PENDING') {
      await conn.rollback();
      return res.status(409).json({
        status: 'ALREADY_PROCESSED',
        message: `Fund request #${requestId} has already been ${fundReq.status}`,
      });
    }

    await conn.execute(
      `UPDATE fund_requests
       SET status = 'REJECTED',
           admin_remark = COALESCE(?, admin_remark),
           approved_by = ?,
           approved_at = NOW()
       WHERE id = ?`,
      [adminRemark, reviewedBy, requestId]
    );

    await conn.commit();

    const [updatedRows] = await pool.execute(
      `SELECT fr.*, u.name AS user_name, u.email AS user_email,
              COALESCE(cb.bank_name, ba.bank_name) AS bank_name
       FROM fund_requests fr
       JOIN users u ON u.id = fr.user_id
       LEFT JOIN company_banks cb ON cb.id = fr.company_bank_id
       LEFT JOIN bank_accounts ba ON ba.id = fr.bank_account_id
       WHERE fr.id = ?
       LIMIT 1`,
      [requestId]
    );

    return res.status(200).json({
      status: 'OK',
      fund_request: formatFundRequestRow(updatedRows[0]),
    });
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_) {
        // Ignore rollback error
      }
    }
    console.error('Reject fund request error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  } finally {
    if (conn) {
      conn.release();
    }
  }
});

router.post('/admin/users/:id/wallet-adjust', verifyToken, requireAdmin, async (req, res) => {
  const targetUserId = Number(req.params.id);
  const type = typeof req.body?.type === 'string' ? req.body.type.trim().toUpperCase() : '';
  const parsedAmount = Number(req.body?.amount);
  const amount = Math.round(parsedAmount * 100) / 100;
  const userRemark =
    typeof req.body?.remark === 'string' && req.body.remark.trim() !== ''
      ? req.body.remark.trim().slice(0, 180)
      : '';

  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid user ID is required' });
  }
  if ((type !== 'CREDIT' && type !== 'DEBIT') || !Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid type (CREDIT or DEBIT) and positive amount are required',
    });
  }

  const adminName = String(req.user.name || req.user.email || `Admin #${req.user.id}`);
  const ledgerRemark = `Manual ${type} by ${adminName}${
    userRemark ? ` | ${userRemark}` : ''
  }`.slice(0, 255);

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [userRows] = await conn.execute(
      'SELECT id, name, wallet_balance FROM users WHERE id = ? FOR UPDATE',
      [targetUserId]
    );
    if (userRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ status: 'NOT_FOUND', message: 'User not found' });
    }

    const openingBalance = Number(userRows[0].wallet_balance);

    if (type === 'CREDIT') {
      await conn.execute(
        'UPDATE users SET wallet_balance = wallet_balance + ? WHERE id = ?',
        [amount, targetUserId]
      );
    } else {
      const [deductRes] = await conn.execute(
        'UPDATE users SET wallet_balance = wallet_balance - ? WHERE id = ? AND wallet_balance >= ?',
        [amount, targetUserId, amount]
      );
      if (deductRes.affectedRows === 0) {
        await conn.rollback();
        return res.status(400).json({
          status: 'FAILED',
          message: 'Insufficient wallet balance for debit',
        });
      }
    }

    const [updatedRows] = await conn.execute('SELECT wallet_balance FROM users WHERE id = ?', [
      targetUserId,
    ]);
    const closingBalance = Number(updatedRows[0].wallet_balance);

    const ledgerTxnType = type === 'CREDIT' ? 'CREDIT_GIVEN' : 'RECHARGE_DEBIT';
    await conn.execute(
      `INSERT INTO wallet_ledger
         (user_id, txn_id, type, txn_type, amount, opening_balance, closing_balance, remark)
       VALUES (?, NULL, ?, ?, ?, ?, ?, ?)`,
      [targetUserId, type, ledgerTxnType, amount, openingBalance, closingBalance, ledgerRemark]
    );

    await conn.commit();

    return res.status(200).json({
      status: 'OK',
      user_id: targetUserId,
      type,
      amount,
      opening_balance: openingBalance,
      closing_balance: closingBalance,
      remark: ledgerRemark,
      adjusted_by: adminName,
    });
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_) {
        // Ignore rollback error
      }
    }
    console.error('Admin wallet adjust error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  } finally {
    if (conn) {
      conn.release();
    }
  }
});

router.get('/retailer/wallet-summary', verifyToken, requireKycApproved, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      'SELECT id, wallet_balance FROM users WHERE id = ? LIMIT 1',
      [req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'User not found' });
    }
    const walletBalance = Math.round(Number(rows[0].wallet_balance || 0) * 100) / 100;
    const creditDues =
      walletBalance < 0 ? Math.round(Math.abs(walletBalance) * 100) / 100 : 0;

    return res.status(200).json({
      status: 'OK',
      wallet_balance: walletBalance,
      credit_limit: 0,
      credit_dues: creditDues,
    });
  } catch (err) {
    console.error('Retailer wallet summary error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

module.exports = router;
