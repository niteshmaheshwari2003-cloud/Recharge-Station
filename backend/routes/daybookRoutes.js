const express = require('express');
const pool = require('../config/db');
const { verifyToken, requireAdmin, requireModulePermission } = require('../middleware/auth');

const router = express.Router();

router.use(verifyToken, requireAdmin, requireModulePermission('reports'));

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function round2(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function getTodayIst() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function parseDateRange(query) {
  const today = getTodayIst();
  const from =
    typeof query.from === 'string' && DATE_RE.test(query.from.trim()) ? query.from.trim() : today;
  const to =
    typeof query.to === 'string' && DATE_RE.test(query.to.trim()) ? query.to.trim() : from;

  if (from > to) {
    return { error: '"from" date cannot be after "to" date' };
  }

  return {
    from,
    to,
    fromTs: `${from} 00:00:00`,
    toTs: `${to} 23:59:59`,
  };
}

function sumTotals(rows, fields) {
  const totals = {};
  for (const field of fields) {
    totals[field] = 0;
  }
  for (const row of rows) {
    for (const field of fields) {
      totals[field] = round2(totals[field] + Number(row[field] || 0));
    }
  }
  return totals;
}

// 1. Operator DayBook
router.get('/operator', async (req, res) => {
  const range = parseDateRange(req.query);
  if (range.error) return res.status(400).json({ status: 'ERROR', message: range.error });

  try {
    const [rawRows] = await pool.execute(
      `SELECT UPPER(COALESCE(NULLIF(TRIM(operator), ''), 'UNKNOWN')) AS operator,
              COUNT(*) AS total_hits,
              SUM(CASE WHEN status = 'SUCCESS' THEN 1 ELSE 0 END) AS success_count,
              SUM(CASE WHEN status = 'SUCCESS' THEN amount ELSE 0 END) AS success_amt,
              SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) AS failed_count,
              SUM(CASE WHEN status = 'FAILED' THEN amount ELSE 0 END) AS failed_amt,
              SUM(CASE WHEN status IN ('PENDING', 'ACCEPTED') THEN 1 ELSE 0 END) AS pending_count,
              SUM(CASE WHEN status IN ('PENDING', 'ACCEPTED') THEN amount ELSE 0 END) AS pending_amt,
              SUM(CASE WHEN status = 'SUCCESS' THEN retailer_comm_amount ELSE 0 END) AS user_comm,
              SUM(CASE WHEN status = 'SUCCESS' THEN vendor_margin_amount ELSE 0 END) AS vendor_comm,
              SUM(CASE WHEN status = 'SUCCESS' THEN net_profit_amount ELSE 0 END) AS net_profit
       FROM transactions
       WHERE created_at >= ? AND created_at <= ?
       GROUP BY UPPER(COALESCE(NULLIF(TRIM(operator), ''), 'UNKNOWN'))
       ORDER BY success_amt DESC, total_hits DESC`,
      [range.fromTs, range.toTs]
    );

    const rows = rawRows.map((r) => ({
      operator: r.operator,
      total_hits: Number(r.total_hits || 0),
      success_count: Number(r.success_count || 0),
      success_amt: round2(r.success_amt),
      failed_count: Number(r.failed_count || 0),
      failed_amt: round2(r.failed_amt),
      pending_count: Number(r.pending_count || 0),
      pending_amt: round2(r.pending_amt),
      user_comm: round2(r.user_comm),
      vendor_comm: round2(r.vendor_comm),
      net_profit: round2(r.net_profit),
    }));

    return res.status(200).json({
      status: 'OK',
      from: range.from,
      to: range.to,
      rows,
      totals: sumTotals(rows, [
        'total_hits',
        'success_count',
        'success_amt',
        'failed_count',
        'failed_amt',
        'pending_count',
        'pending_amt',
        'user_comm',
        'vendor_comm',
        'net_profit',
      ]),
    });
  } catch (err) {
    console.error('Operator DayBook error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// 2. Circle-DayBook
router.get('/circle', async (req, res) => {
  const range = parseDateRange(req.query);
  if (range.error) return res.status(400).json({ status: 'ERROR', message: range.error });

  try {
    const [rawRows] = await pool.execute(
      `SELECT COALESCE(NULLIF(TRIM(circle), ''), 'Unspecified') AS circle,
              COUNT(*) AS total_hits,
              SUM(CASE WHEN status = 'SUCCESS' THEN 1 ELSE 0 END) AS success_count,
              SUM(CASE WHEN status = 'SUCCESS' THEN amount ELSE 0 END) AS success_amt,
              SUM(CASE WHEN status = 'FAILED' THEN amount ELSE 0 END) AS failed_amt,
              SUM(CASE WHEN status IN ('PENDING', 'ACCEPTED') THEN amount ELSE 0 END) AS pending_amt,
              SUM(CASE WHEN status = 'SUCCESS' THEN retailer_comm_amount ELSE 0 END) AS user_comm,
              SUM(CASE WHEN status = 'SUCCESS' THEN vendor_margin_amount ELSE 0 END) AS vendor_comm,
              SUM(CASE WHEN status = 'SUCCESS' THEN net_profit_amount ELSE 0 END) AS net_profit
       FROM transactions
       WHERE created_at >= ? AND created_at <= ?
       GROUP BY COALESCE(NULLIF(TRIM(circle), ''), 'Unspecified')
       ORDER BY success_amt DESC, total_hits DESC`,
      [range.fromTs, range.toTs]
    );

    const rows = rawRows.map((r) => ({
      circle: r.circle,
      total_hits: Number(r.total_hits || 0),
      success_count: Number(r.success_count || 0),
      success_amt: round2(r.success_amt),
      failed_amt: round2(r.failed_amt),
      pending_amt: round2(r.pending_amt),
      user_comm: round2(r.user_comm),
      vendor_comm: round2(r.vendor_comm),
      net_profit: round2(r.net_profit),
    }));

    return res.status(200).json({
      status: 'OK',
      from: range.from,
      to: range.to,
      rows,
      totals: sumTotals(rows, [
        'total_hits',
        'success_count',
        'success_amt',
        'failed_amt',
        'pending_amt',
        'user_comm',
        'vendor_comm',
        'net_profit',
      ]),
    });
  } catch (err) {
    console.error('Circle DayBook error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// 3. User Daybook
router.get('/user', async (req, res) => {
  const range = parseDateRange(req.query);
  if (range.error) return res.status(400).json({ status: 'ERROR', message: range.error });

  const filterUserId = req.query.userId ? Number(req.query.userId) : null;
  const userFilterSql = Number.isInteger(filterUserId) && filterUserId > 0 ? 'AND u.id = ?' : '';
  const userParams = Number.isInteger(filterUserId) && filterUserId > 0 ? [filterUserId] : [];

  try {
    const [userRows] = await pool.execute(
      `SELECT u.id, u.name, u.wallet_balance
       FROM users u
       WHERE u.role = 'RETAILER' ${userFilterSql}
       ORDER BY u.name ASC`,
      userParams
    );

    const [ledgerPeriodRows] = await pool.execute(
      `SELECT user_id,
              SUM(CASE WHEN type = 'CREDIT' THEN amount ELSE 0 END) AS wallet_load,
              SUM(CASE WHEN type IN ('DEBIT', 'RE_DEBIT') THEN amount ELSE 0 END) AS recharge_debit,
              SUM(CASE WHEN type = 'REFUND' THEN amount ELSE 0 END) AS refunds,
              SUM(CASE WHEN type = 'COMMISSION' THEN amount ELSE 0 END) AS commission_earned
       FROM wallet_ledger
       WHERE created_at >= ? AND created_at <= ?
       GROUP BY user_id`,
      [range.fromTs, range.toTs]
    );

    const [ledgerAfterRows] = await pool.execute(
      `SELECT user_id,
              SUM(CASE
                WHEN type IN ('CREDIT', 'REFUND', 'COMMISSION') THEN amount
                WHEN type IN ('DEBIT', 'RE_DEBIT') THEN -amount
                ELSE 0
              END) AS after_net
       FROM wallet_ledger
       WHERE created_at > ?
       GROUP BY user_id`,
      [range.toTs]
    );

    const [txnRows] = await pool.execute(
      `SELECT user_id,
              SUM(CASE WHEN status = 'SUCCESS' THEN 1 ELSE 0 END) AS success_count,
              SUM(CASE WHEN status = 'SUCCESS' THEN amount ELSE 0 END) AS success_amt
       FROM transactions
       WHERE created_at >= ? AND created_at <= ?
       GROUP BY user_id`,
      [range.fromTs, range.toTs]
    );

    const periodMap = new Map(ledgerPeriodRows.map((r) => [r.user_id, r]));
    const afterMap = new Map(ledgerAfterRows.map((r) => [r.user_id, Number(r.after_net || 0)]));
    const txnMap = new Map(txnRows.map((r) => [r.user_id, r]));

    const rows = userRows.map((u) => {
      const lp = periodMap.get(u.id) || {};
      const t = txnMap.get(u.id) || {};
      const afterNet = afterMap.get(u.id) || 0;

      const walletLoad = round2(lp.wallet_load);
      const rechargeDebit = round2(lp.recharge_debit);
      const refunds = round2(lp.refunds);
      const commissionEarned = round2(lp.commission_earned);
      const periodNet = round2(walletLoad + refunds + commissionEarned - rechargeDebit);

      const closingBal = round2(Number(u.wallet_balance || 0) - afterNet);
      const openingBal = round2(closingBal - periodNet);

      return {
        user_id: u.id,
        user_name: u.name,
        opening_bal: openingBal,
        wallet_load: walletLoad,
        recharge_debit: rechargeDebit,
        refunds,
        commission_earned: commissionEarned,
        closing_bal: closingBal,
        success_count: Number(t.success_count || 0),
        success_amt: round2(t.success_amt),
      };
    });

    return res.status(200).json({
      status: 'OK',
      from: range.from,
      to: range.to,
      rows,
      totals: sumTotals(rows, [
        'opening_bal',
        'wallet_load',
        'recharge_debit',
        'refunds',
        'commission_earned',
        'closing_bal',
        'success_count',
        'success_amt',
      ]),
    });
  } catch (err) {
    console.error('User Daybook error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// 4. Vendor DayBook
router.get('/vendor', async (req, res) => {
  const range = parseDateRange(req.query);
  if (range.error) return res.status(400).json({ status: 'ERROR', message: range.error });

  const filterVendorId = req.query.vendorId ? Number(req.query.vendorId) : null;
  const hasVendorFilter = Number.isInteger(filterVendorId) && filterVendorId > 0;
  const vendorFilterSql = hasVendorFilter ? 'WHERE v.id = ?' : '';
  const vendorParams = hasVendorFilter ? [filterVendorId] : [];
  const txnVendorSql = hasVendorFilter ? 'AND t.vendor_id = ?' : '';
  const txnParams = hasVendorFilter ? [range.fromTs, range.toTs, filterVendorId] : [range.fromTs, range.toTs];

  try {
    const [vendorRows] = await pool.execute(
      `SELECT v.id, v.name, v.balance_inr
       FROM vendors v
       ${vendorFilterSql}
       ORDER BY v.priority ASC, v.id ASC`,
      vendorParams
    );

    const [vtPeriodRows] = await pool.execute(
      `SELECT vendor_id,
              SUM(CASE WHEN txn_type = 'ADD_PAYMENT' THEN amount ELSE 0 END) AS payment_added,
              SUM(CASE WHEN txn_type = 'PULL_PAYMENT' THEN amount ELSE 0 END) AS payment_pulled,
              SUM(CASE WHEN txn_type = 'ADD_CREDIT' THEN amount ELSE 0 END) AS credit_added,
              SUM(CASE WHEN txn_type = 'RECHARGE_DEBIT' THEN amount ELSE 0 END) AS recharge_used,
              SUM(CASE WHEN txn_type = 'RECHARGE_REFUND' THEN amount ELSE 0 END) AS refunds
       FROM vendor_transactions
       WHERE created_at >= ? AND created_at <= ?
       GROUP BY vendor_id`,
      [range.fromTs, range.toTs]
    );

    const [vtAfterRows] = await pool.execute(
      `SELECT vendor_id,
              SUM(CASE
                WHEN txn_type IN ('ADD_PAYMENT', 'RECHARGE_REFUND') THEN amount
                WHEN txn_type IN ('PULL_PAYMENT', 'RECHARGE_DEBIT') THEN -amount
                ELSE 0
              END) AS after_net
       FROM vendor_transactions
       WHERE created_at > ?
       GROUP BY vendor_id`,
      [range.toTs]
    );

    const [txnRows] = await pool.execute(
      `SELECT t.vendor_id,
              COALESCE(v.name, CONCAT('Vendor #', COALESCE(t.vendor_id, 0))) AS vendor_name,
              SUM(CASE WHEN t.status = 'SUCCESS' THEN 1 ELSE 0 END) AS success_count,
              SUM(CASE WHEN t.status = 'SUCCESS' THEN t.amount ELSE 0 END) AS total_amount,
              SUM(CASE WHEN t.status = 'SUCCESS' THEN COALESCE(NULLIF(t.vendor_comm, 0), t.vendor_margin_amount, 0) ELSE 0 END) AS vendor_comm,
              SUM(CASE WHEN t.status = 'SUCCESS' THEN COALESCE(NULLIF(t.user_comm, 0), t.retailer_comm_amount, 0) ELSE 0 END) AS user_comm,
              SUM(CASE WHEN t.status = 'SUCCESS' THEN (t.amount - COALESCE(NULLIF(t.vendor_comm, 0), t.vendor_margin_amount, 0)) ELSE 0 END) AS net_vendor_debit,
              SUM(CASE WHEN t.status = 'SUCCESS' THEN (COALESCE(NULLIF(t.vendor_comm, 0), t.vendor_margin_amount, 0) - COALESCE(NULLIF(t.user_comm, 0), t.retailer_comm_amount, 0)) ELSE 0 END) AS profit
       FROM transactions t
       LEFT JOIN vendors v ON v.id = t.vendor_id
       WHERE t.created_at >= ? AND t.created_at <= ?
         ${txnVendorSql}
       GROUP BY t.vendor_id, vendor_name`,
      txnParams
    );

    const periodMap = new Map(vtPeriodRows.map((r) => [r.vendor_id, r]));
    const afterMap = new Map(vtAfterRows.map((r) => [r.vendor_id, Number(r.after_net || 0)]));
    const txnMap = new Map(txnRows.map((r) => [r.vendor_id ?? null, r]));
    const seenVendorIds = new Set();

    const buildVendorRow = (v, t) => {
      const vp = v.id ? periodMap.get(v.id) || {} : {};
      const afterNet = v.id ? afterMap.get(v.id) || 0 : 0;

      const paymentAdded = round2(vp.payment_added);
      const paymentPulled = round2(vp.payment_pulled);
      const creditAdded = round2(vp.credit_added);
      const rechargeUsed = round2(vp.recharge_used);
      const refunds = round2(vp.refunds);
      const balDelta = round2(paymentAdded - paymentPulled + refunds - rechargeUsed);

      const closingBal = v.id ? round2(Number(v.balance_inr || 0) - afterNet) : 0;
      const openingBal = v.id ? round2(closingBal - balDelta) : 0;

      const totalAmount = round2(t.total_amount);
      const vendorComm = round2(t.vendor_comm);
      const userComm = round2(t.user_comm);
      const netVendorDebit = round2(t.net_vendor_debit);
      const profit = round2(t.profit);
      const txns = Number(t.success_count || 0);

      return {
        vendor_id: v.id,
        vendor_name: v.name,
        opening_bal: openingBal,
        payment_added: paymentAdded,
        credit_added: creditAdded,
        recharge_used: rechargeUsed,
        refunds,
        closing_bal: closingBal,
        txns,
        success_count: txns,
        total_amount: totalAmount,
        success_amt: totalAmount,
        vendor_comm: vendorComm,
        net_vendor_debit: netVendorDebit,
        user_comm: userComm,
        profit,
        net_profit: profit,
      };
    };

    const rows = vendorRows.map((v) => {
      seenVendorIds.add(v.id);
      return buildVendorRow(v, txnMap.get(v.id) || {});
    });

    for (const [vid, t] of txnMap.entries()) {
      if (vid !== null && seenVendorIds.has(vid)) continue;
      if (Number(t.success_count || 0) === 0 && round2(t.total_amount) === 0) continue;
      rows.push(
        buildVendorRow(
          { id: vid, name: vid === null ? 'Unassigned Vendor' : t.vendor_name, balance_inr: 0 },
          t
        )
      );
    }

    return res.status(200).json({
      status: 'OK',
      from: range.from,
      to: range.to,
      rows,
      totals: sumTotals(rows, [
        'opening_bal',
        'payment_added',
        'credit_added',
        'recharge_used',
        'refunds',
        'closing_bal',
        'txns',
        'success_count',
        'total_amount',
        'success_amt',
        'vendor_comm',
        'net_vendor_debit',
        'user_comm',
        'profit',
        'net_profit',
      ]),
    });
  } catch (err) {
    console.error('Vendor DayBook error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// 5. Vendor Daybook- OpWise
router.get('/vendor-opwise', async (req, res) => {
  const range = parseDateRange(req.query);
  if (range.error) return res.status(400).json({ status: 'ERROR', message: range.error });

  const vendorId = req.query.vendorId ? Number(req.query.vendorId) : null;
  const operator =
    typeof req.query.operator === 'string' && req.query.operator.trim() !== '' && req.query.operator !== 'ALL'
      ? req.query.operator.trim().toUpperCase()
      : null;

  const conditions = ['t.created_at >= ?', 't.created_at <= ?'];
  const params = [range.fromTs, range.toTs];

  if (Number.isInteger(vendorId) && vendorId > 0) {
    conditions.push('t.vendor_id = ?');
    params.push(vendorId);
  }
  if (operator) {
    conditions.push('UPPER(t.operator) = ?');
    params.push(operator);
  }

  try {
    const [rawRows] = await pool.execute(
      `SELECT t.vendor_id,
              COALESCE(v.name, CONCAT('Vendor #', COALESCE(t.vendor_id, 0))) AS vendor_name,
              UPPER(COALESCE(NULLIF(TRIM(t.operator), ''), 'UNKNOWN')) AS operator,
              SUM(CASE WHEN t.status = 'SUCCESS' THEN 1 ELSE 0 END) AS success_count,
              SUM(CASE WHEN t.status = 'SUCCESS' THEN t.amount ELSE 0 END) AS success_amt,
              SUM(CASE WHEN t.status = 'FAILED' THEN 1 ELSE 0 END) AS failed_count,
              SUM(CASE WHEN t.status = 'SUCCESS' THEN COALESCE(NULLIF(t.vendor_comm, 0), t.vendor_margin_amount, 0) ELSE 0 END) AS vendor_comm,
              SUM(CASE WHEN t.status = 'SUCCESS' THEN COALESCE(NULLIF(t.admin_profit, 0), t.net_profit_amount, 0) ELSE 0 END) AS net_profit
       FROM transactions t
       LEFT JOIN vendors v ON v.id = t.vendor_id
       WHERE ${conditions.join(' AND ')}
       GROUP BY t.vendor_id, vendor_name, UPPER(COALESCE(NULLIF(TRIM(t.operator), ''), 'UNKNOWN'))
       ORDER BY vendor_name ASC, success_amt DESC`,
      params
    );

    const rows = rawRows.map((r) => ({
      vendor_id: r.vendor_id,
      vendor_name: r.vendor_name,
      operator: r.operator,
      success_count: Number(r.success_count || 0),
      success_amt: round2(r.success_amt),
      failed_count: Number(r.failed_count || 0),
      vendor_comm: round2(r.vendor_comm),
      net_profit: round2(r.net_profit),
    }));

    return res.status(200).json({
      status: 'OK',
      from: range.from,
      to: range.to,
      rows,
      totals: sumTotals(rows, [
        'success_count',
        'success_amt',
        'failed_count',
        'vendor_comm',
        'net_profit',
      ]),
    });
  } catch (err) {
    console.error('Vendor OpWise DayBook error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// 6. User Daybook- OpWise
router.get('/user-opwise', async (req, res) => {
  const range = parseDateRange(req.query);
  if (range.error) return res.status(400).json({ status: 'ERROR', message: range.error });

  const userId = req.query.userId ? Number(req.query.userId) : null;
  const operator =
    typeof req.query.operator === 'string' && req.query.operator.trim() !== '' && req.query.operator !== 'ALL'
      ? req.query.operator.trim().toUpperCase()
      : null;

  const conditions = ['t.created_at >= ?', 't.created_at <= ?'];
  const params = [range.fromTs, range.toTs];

  if (Number.isInteger(userId) && userId > 0) {
    conditions.push('t.user_id = ?');
    params.push(userId);
  }
  if (operator) {
    conditions.push('UPPER(t.operator) = ?');
    params.push(operator);
  }

  try {
    const [rawRows] = await pool.execute(
      `SELECT t.user_id,
              u.name AS user_name,
              UPPER(COALESCE(NULLIF(TRIM(t.operator), ''), 'UNKNOWN')) AS operator,
              SUM(CASE WHEN t.status = 'SUCCESS' THEN 1 ELSE 0 END) AS success_count,
              SUM(CASE WHEN t.status = 'SUCCESS' THEN t.amount ELSE 0 END) AS success_amt,
              SUM(CASE WHEN t.status = 'FAILED' THEN 1 ELSE 0 END) AS failed_count,
              SUM(CASE WHEN t.status = 'SUCCESS' THEN t.retailer_comm_amount ELSE 0 END) AS user_comm
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       WHERE ${conditions.join(' AND ')}
       GROUP BY t.user_id, u.name, UPPER(COALESCE(NULLIF(TRIM(t.operator), ''), 'UNKNOWN'))
       ORDER BY u.name ASC, success_amt DESC`,
      params
    );

    const rows = rawRows.map((r) => ({
      user_id: r.user_id,
      user_name: r.user_name,
      operator: r.operator,
      success_count: Number(r.success_count || 0),
      success_amt: round2(r.success_amt),
      failed_count: Number(r.failed_count || 0),
      user_comm: round2(r.user_comm),
    }));

    return res.status(200).json({
      status: 'OK',
      from: range.from,
      to: range.to,
      rows,
      totals: sumTotals(rows, ['success_count', 'success_amt', 'failed_count', 'user_comm']),
    });
  } catch (err) {
    console.error('User OpWise DayBook error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// 7. User Daybook-DateWise
router.get('/user-datewise', async (req, res) => {
  const range = parseDateRange(req.query);
  if (range.error) return res.status(400).json({ status: 'ERROR', message: range.error });

  const filterUserId = req.query.userId ? Number(req.query.userId) : null;
  const hasUserFilter = Number.isInteger(filterUserId) && filterUserId > 0;
  const userClause = hasUserFilter ? 'AND user_id = ?' : '';
  const userFilterParams = hasUserFilter ? [filterUserId] : [];

  try {
    const [txnDailyRows] = await pool.execute(
      `SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS dt,
              user_id,
              SUM(CASE WHEN status = 'SUCCESS' THEN 1 ELSE 0 END) AS success_count,
              SUM(CASE WHEN status = 'SUCCESS' THEN amount ELSE 0 END) AS success_amt,
              SUM(CASE WHEN status = 'FAILED' THEN amount ELSE 0 END) AS failed_amt
       FROM transactions
       WHERE created_at >= ? AND created_at <= ? ${userClause}
       GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d'), user_id`,
      [range.fromTs, range.toTs, ...userFilterParams]
    );

    const [ledgerAllFromRows] = await pool.execute(
      `SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS dt,
              user_id,
              SUM(CASE WHEN type = 'CREDIT' THEN amount ELSE 0 END) AS wallet_load,
              SUM(CASE WHEN type = 'REFUND' THEN amount ELSE 0 END) AS refunds,
              SUM(CASE WHEN type = 'COMMISSION' THEN amount ELSE 0 END) AS commission,
              SUM(CASE
                WHEN type IN ('CREDIT', 'REFUND', 'COMMISSION') THEN amount
                WHEN type IN ('DEBIT', 'RE_DEBIT') THEN -amount
                ELSE 0
              END) AS net_delta
       FROM wallet_ledger
       WHERE created_at >= ? ${userClause}
       GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d'), user_id`,
      [range.fromTs, ...userFilterParams]
    );

    const [usersRows] = await pool.execute(
      `SELECT id, name, wallet_balance
       FROM users
       WHERE role = 'RETAILER' ${hasUserFilter ? 'AND id = ?' : ''}`,
      userFilterParams
    );

    const userMap = new Map(usersRows.map((u) => [u.id, u]));
    const txnKeyMap = new Map(txnDailyRows.map((r) => [`${r.dt}:${r.user_id}`, r]));
    const ledgerKeyMap = new Map();
    const userLedgerEntries = new Map();
    const activeKeys = new Set();

    for (const r of txnDailyRows) {
      activeKeys.add(`${r.dt}:${r.user_id}`);
    }
    for (const r of ledgerAllFromRows) {
      const key = `${r.dt}:${r.user_id}`;
      ledgerKeyMap.set(key, r);
      if (r.dt >= range.from && r.dt <= range.to) {
        activeKeys.add(key);
      }
      if (!userLedgerEntries.has(r.user_id)) userLedgerEntries.set(r.user_id, []);
      userLedgerEntries.get(r.user_id).push({
        dt: r.dt,
        net_delta: round2(r.net_delta),
      });
    }

    const rows = [];
    for (const key of Array.from(activeKeys).sort().reverse()) {
      const [dt, rawUid] = key.split(':');
      const uid = Number(rawUid);
      const u = userMap.get(uid);
      if (!u) continue;

      const t = txnKeyMap.get(key) || {};
      const l = ledgerKeyMap.get(key) || {};
      const entries = userLedgerEntries.get(uid) || [];

      const afterNet = round2(
        entries.filter((e) => e.dt > dt).reduce((sum, e) => sum + e.net_delta, 0)
      );
      const dayDelta = round2(l.net_delta || 0);
      const closingBal = round2(Number(u.wallet_balance || 0) - afterNet);
      const openingBal = round2(closingBal - dayDelta);

      rows.push({
        date: dt,
        user_id: uid,
        user_name: u.name,
        opening_bal: openingBal,
        wallet_load: round2(l.wallet_load),
        success_count: Number(t.success_count || 0),
        success_amt: round2(t.success_amt),
        failed_amt: round2(t.failed_amt),
        refunds: round2(l.refunds),
        commission: round2(l.commission),
        closing_bal: closingBal,
      });
    }

    return res.status(200).json({
      status: 'OK',
      from: range.from,
      to: range.to,
      rows,
      totals: sumTotals(rows, [
        'opening_bal',
        'wallet_load',
        'success_count',
        'success_amt',
        'failed_amt',
        'refunds',
        'commission',
        'closing_bal',
      ]),
    });
  } catch (err) {
    console.error('User DateWise DayBook error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

module.exports = router;
