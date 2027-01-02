const express = require('express');
const pool = require('../config/db');
const { verifyToken, requireKycApproved } = require('../middleware/auth');
const {
  getUserLiveOperatorStats,
  getUserRequiredMarginProfile,
  updateUserRequiredMarginProfile,
  listUserRequiredMargins,
  createUserRequiredMargin,
  updateUserRequiredMargin,
  deleteUserRequiredMargin,
} = require('../services/vendorMarginService');

const router = express.Router();

router.use(verifyToken, requireKycApproved);

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const VALID_TXN_STATUSES = new Set(['ACCEPTED', 'PENDING', 'SUCCESS', 'FAILED', 'REFUNDED']);
const VALID_LEDGER_TYPES = new Set([
  'ALL',
  'RECHARGE',
  'REFUND',
  'WALLET_LOAD',
  'COMMISSION',
  'ADJUSTMENT',
]);

const istFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
});

function formatIstDateTime(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return istFormatter.format(d);
}

function getTodayIstDate() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function round2(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function round4(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 10000) / 10000;
}

const SERVICE_NAME_MAP = {
  AIRTEL: 'Airtel',
  JIO: 'Reliance Jio',
  RELIANCE_JIO: 'Reliance Jio',
  VI: 'Vi',
  BSNL: 'BSNL',
  BSNL_TT: 'BSNL Talktime',
  BSNL_STV: 'BSNL Special',
  BSNL_SPECIAL: 'BSNL Special',
  TATASKY: 'Tata Play',
  TATA_PLAY: 'Tata Play',
  DISHTV: 'DishTV',
  D2H: 'Videocon d2h',
  VIDEOCON_D2H: 'Videocon d2h',
  AIRTEL_DTH: 'Airtel Digital TV',
  AIRTEL_DIGITAL_TV: 'Airtel Digital TV',
  SUN_DIRECT: 'Sun Direct',
  SUNDIRECT: 'Sun Direct',
};

function formatServiceDisplayName(operatorCode) {
  const raw = String(operatorCode || '').trim();
  if (!raw) return '-';
  const key = raw.toUpperCase();
  return SERVICE_NAME_MAP[key] || raw;
}

function resolveGstLabel(stockGstMode) {
  const mode = String(stockGstMode || '').trim().toUpperCase();
  if (mode === 'P2P' || mode === 'WITHOUT GST' || mode === 'NO_GST') {
    return 'WITHOUT GST';
  }
  return 'WITH GST';
}

function resolveCategoryLabel(stockType) {
  const raw = String(stockType || '').trim().toLowerCase();
  if (raw.includes('roffer') || raw.includes('r-offer')) {
    return 'Roffer';
  }
  return 'Non Roffer';
}

const reportDateFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  year: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
});

function formatReportCsvDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return reportDateFormatter.format(d).replace(',', '').replace(/\bam\b|\bpm\b/i, (m) => m.toUpperCase());
}

function parsePagination(query, defaultLimit = 25) {
  const rawPage = Number(query.page);
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const rawLimit = Number(query.limit);
  const limit =
    Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 200) : defaultLimit;
  return { page, limit, offset: (page - 1) * limit };
}

function validateDateRange(query) {
  const dateFrom = typeof query.date_from === 'string' ? query.date_from.trim() : '';
  const dateTo = typeof query.date_to === 'string' ? query.date_to.trim() : '';
  if (dateFrom && !DATE_PATTERN.test(dateFrom)) {
    return { error: 'date_from must be YYYY-MM-DD' };
  }
  if (dateTo && !DATE_PATTERN.test(dateTo)) {
    return { error: 'date_to must be YYYY-MM-DD' };
  }
  return { dateFrom, dateTo };
}

function buildRechargeFilters(userId, query) {
  const dateRange = validateDateRange(query);
  if (dateRange.error) return { error: dateRange.error };

  const conditions = ['t.user_id = ?'];
  const params = [userId];

  if (dateRange.dateFrom) {
    conditions.push('t.created_at >= ?');
    params.push(`${dateRange.dateFrom} 00:00:00`);
  }
  if (dateRange.dateTo) {
    conditions.push('t.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(`${dateRange.dateTo} 00:00:00`);
  }

  const operator =
    typeof query.operator === 'string' ? query.operator.trim().toUpperCase() : '';
  if (operator && operator !== 'ALL') {
    conditions.push('t.operator = ?');
    params.push(operator);
  }

  const status = typeof query.status === 'string' ? query.status.trim().toUpperCase() : '';
  if (status && status !== 'ALL') {
    if (!VALID_TXN_STATUSES.has(status)) {
      return { error: 'status must be ALL, ACCEPTED, PENDING, SUCCESS, FAILED, or REFUNDED' };
    }
    if (status === 'PENDING') {
      conditions.push("t.status IN ('PENDING', 'ACCEPTED')");
    } else if (status === 'REFUNDED') {
      conditions.push(
        "(t.status = 'FAILED' OR EXISTS (SELECT 1 FROM wallet_ledger wl WHERE wl.txn_id = t.txn_id AND wl.user_id = t.user_id AND wl.type = 'REFUND'))"
      );
    } else {
      conditions.push('t.status = ?');
      params.push(status);
    }
  }

  const mobile =
    typeof (query.number ?? query.mobile) === 'string'
      ? String(query.number ?? query.mobile).trim()
      : '';
  if (mobile) {
    conditions.push('t.mobile LIKE ?');
    params.push(`%${mobile}%`);
  }

  const txnId =
    typeof (query.txn_id ?? query.order_id ?? query.ref) === 'string'
      ? String(query.txn_id ?? query.order_id ?? query.ref).trim()
      : '';
  if (txnId) {
    conditions.push(
      '(t.txn_id LIKE ? OR t.our_txn_id LIKE ? OR t.client_txn_id LIKE ? OR t.user_req_id LIKE ? OR t.op_ref_id LIKE ? OR t.op_txn_id LIKE ?)'
    );
    params.push(`%${txnId}%`, `%${txnId}%`, `%${txnId}%`, `%${txnId}%`, `%${txnId}%`, `%${txnId}%`);
  }

  const clientTxnId =
    typeof (query.client_txn_id ?? query.client_id ?? query.req_id ?? query.requester_txn_id) === 'string'
      ? String(query.client_txn_id ?? query.client_id ?? query.req_id ?? query.requester_txn_id).trim()
      : '';
  if (clientTxnId) {
    conditions.push('(t.client_txn_id LIKE ? OR t.user_req_id LIKE ?)');
    params.push(`%${clientTxnId}%`, `%${clientTxnId}%`);
  }

  const search = typeof query.search === 'string' ? query.search.trim() : '';
  if (search) {
    conditions.push(
      '(t.mobile LIKE ? OR t.txn_id LIKE ? OR t.our_txn_id LIKE ? OR t.client_txn_id LIKE ? OR t.user_req_id LIKE ? OR t.op_ref_id LIKE ? OR t.op_txn_id LIKE ?)'
    );
    params.push(
      `%${search}%`,
      `%${search}%`,
      `%${search}%`,
      `%${search}%`,
      `%${search}%`,
      `%${search}%`,
      `%${search}%`
    );
  }

  return {
    whereClause: `WHERE ${conditions.join(' AND ')}`,
    params,
  };
}

function formatRechargeRow(row, options = {}) {
  const { includeLedgerBalances = false } = options;
  const amount = round2(row.amount);
  const rawComm =
    Number.parseFloat(row.commission_amt || 0) !== 0
      ? Number.parseFloat(row.commission_amt)
      : Number.parseFloat(row.user_comm || 0) !== 0
      ? Number.parseFloat(row.user_comm)
      : Number.parseFloat(row.retailer_comm_amount || 0);
  const commission = round4(rawComm);
  const rawStatus = String(row.status || '').toUpperCase();
  const displayStatus = rawStatus === 'ACCEPTED' ? 'PENDING' : rawStatus || row.status;

  const rawChargedAmt = Number.parseFloat(row.charged_amt || 0);
  const rawNetDebit = Number.parseFloat(row.net_debit || 0);
  const chargedAmount =
    rawStatus === 'FAILED'
      ? 0
      : rawChargedAmt > 0
      ? round4(rawChargedAmt)
      : rawNetDebit > 0 && (rawComm <= 0 || Math.abs(rawNetDebit - amount) > 0.0001)
      ? round4(rawNetDebit)
      : round4(Math.max(0, amount - rawComm));

  const storedUserMargin = Number.parseFloat(row.user_margin || 0);
  const storedPct = Number.parseFloat(row.retailer_comm_percent || 0);
  const marginPercent =
    storedUserMargin > 0
      ? Number(storedUserMargin.toFixed(4))
      : storedPct > 0
      ? Number(storedPct.toFixed(4))
      : amount > 0 && rawComm > 0
      ? round2((rawComm / amount) * 100)
      : 0;

  const effectiveCommissionAmt =
    commission > 0
      ? commission
      : rawStatus !== 'FAILED' && chargedAmount > 0
      ? Math.max(0, round4(amount - chargedAmount))
      : 0;

  const cleanOpId = row.op_txn_id || row.op_ref_id || null;

  const rawGstMode = row.txn_gst_mode || row.gst_mode || row.stock_gst_mode;
  const resolvedGstMode = rawGstMode ? String(rawGstMode).trim().toUpperCase() : null;

  const payload = {
    id: row.id,
    txn_id: row.txn_id,
    our_txn_id: row.our_txn_id || row.txn_id,
    client_txn_id: row.client_txn_id || row.user_req_id || null,
    date: row.req_time || row.created_at,
    req_time: row.req_time || row.created_at,
    res_time: row.res_time || null,
    created_at: row.created_at,
    service: formatServiceDisplayName(row.operator),
    operator: row.operator,
    account: row.mobile,
    mobile: row.mobile,
    amount,
    charged_amount: chargedAmount,
    net_debit: chargedAmount,
    commission_amt: round2(effectiveCommissionAmt),
    commission: round2(effectiveCommissionAmt),
    margin_percent: marginPercent,
    state: row.circle || '-',
    circle: row.circle || '-',
    gst_mode: resolvedGstMode,
    gst: resolveGstLabel(resolvedGstMode),
    category: resolveCategoryLabel(row.stock_type),
    status: displayStatus,
    op_ref_id: cleanOpId,
    remarks_opid: cleanOpId,
    active_complaint_id: row.active_complaint_id ? Number(row.active_complaint_id) : null,
    active_complaint_status: row.active_complaint_status || null,
  };

  if (includeLedgerBalances) {
    payload.opening_bal =
      row.opening_bal !== null && row.opening_bal !== undefined ? round2(row.opening_bal) : null;
    payload.closing_bal =
      row.closing_bal !== null && row.closing_bal !== undefined ? round2(row.closing_bal) : null;
  }

  return payload;
}

// ============================================================================
// 0. PARTNER SEARCH TRANSACTIONS (STRICTLY SCOPED TO req.user.id)
// ============================================================================
router.get('/transactions/search', async (req, res) => {
  const filter = buildRechargeFilters(req.user.id, req.query);
  if (filter.error) {
    return res.status(400).json({ status: 'ERROR', message: filter.error });
  }

  const { page, limit, offset } = parsePagination(req.query, 25);

  try {
    const [[summaryRows], [rows]] = await Promise.all([
      pool.query(
        `SELECT COUNT(*) AS total_count,
                SUM(CASE WHEN t.status = 'SUCCESS' THEN 1 ELSE 0 END) AS success_count,
                SUM(CASE WHEN t.status IN ('PENDING', 'ACCEPTED') THEN 1 ELSE 0 END) AS pending_count,
                SUM(CASE WHEN t.status = 'FAILED' THEN 1 ELSE 0 END) AS failed_count,
                COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN t.amount ELSE 0 END), 0) AS total_success_amount,
                COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN COALESCE(NULLIF(t.user_comm, 0), t.retailer_comm_amount, 0) ELSE 0 END), 0) AS total_commission_earned
         FROM transactions t
         ${filter.whereClause}`,
        filter.params
      ),
      pool.query(
        `SELECT t.id, t.txn_id, t.our_txn_id, t.client_txn_id, t.user_req_id, t.req_time, t.res_time, t.created_at,
                t.mobile, t.operator, t.circle, t.gst_mode AS txn_gst_mode, t.amount, t.status, t.op_ref_id, t.op_txn_id,
                t.status_msg, t.user_comm, t.retailer_comm_amount, t.net_debit,
                (SELECT wl.opening_balance
                 FROM wallet_ledger wl
                 WHERE wl.txn_id = t.txn_id AND wl.user_id = t.user_id AND wl.type = 'DEBIT'
                 ORDER BY wl.id ASC LIMIT 1) AS opening_bal,
                (SELECT wl.closing_balance
                 FROM wallet_ledger wl
                 WHERE wl.txn_id = t.txn_id AND wl.user_id = t.user_id AND wl.type = 'DEBIT'
                 ORDER BY wl.id ASC LIMIT 1) AS closing_bal,
                EXISTS (
                  SELECT 1 FROM wallet_ledger wl_ref
                  WHERE wl_ref.txn_id = t.txn_id AND wl_ref.user_id = t.user_id AND wl_ref.type = 'REFUND'
                ) AS is_refunded,
                (SELECT c.id
                 FROM complaints c
                 WHERE c.transaction_id = t.id
                   AND c.user_id = t.user_id
                   AND c.status IN ('OPEN', 'PENDING', 'IN_PROGRESS')
                 ORDER BY c.id DESC LIMIT 1) AS active_complaint_id
         FROM transactions t
         ${filter.whereClause}
         ORDER BY t.created_at DESC, t.id DESC
         LIMIT ? OFFSET ?`,
        [...filter.params, limit, offset]
      ),
    ]);

    const agg = summaryRows[0] || {};
    const total = Number(agg.total_count || 0);

    return res.status(200).json({
      status: 'OK',
      total,
      page,
      limit,
      summary: {
        total_count: total,
        success_count: Number(agg.success_count || 0),
        pending_count: Number(agg.pending_count || 0),
        failed_count: Number(agg.failed_count || 0),
        total_success_amount: round2(agg.total_success_amount),
        total_commission_earned: round2(agg.total_commission_earned),
      },
      transactions: rows.map((row) => ({
        ...formatRechargeRow(row, { includeLedgerBalances: true }),
        user_req_id: row.user_req_id || null,
        is_refunded: Boolean(row.is_refunded),
        active_complaint_id: row.active_complaint_id ? Number(row.active_complaint_id) : null,
      })),
    });
  } catch (err) {
    console.error('Partner search transactions error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// ============================================================================
// 1. RETAILER RECHARGE REPORT & CSV EXPORT
// ============================================================================
router.get('/reports/recharges', async (req, res) => {
  const filter = buildRechargeFilters(req.user.id, req.query);
  if (filter.error) {
    return res.status(400).json({ status: 'ERROR', message: filter.error });
  }

  const { page, limit, offset } = parsePagination(req.query, 25);

  try {
    const [[summaryRows], [rows]] = await Promise.all([
      pool.query(
        `SELECT COUNT(*) AS total_count,
                SUM(CASE WHEN t.status = 'SUCCESS' THEN 1 ELSE 0 END) AS success_count,
                SUM(CASE WHEN t.status IN ('PENDING', 'ACCEPTED') THEN 1 ELSE 0 END) AS pending_count,
                SUM(CASE WHEN t.status = 'FAILED' THEN 1 ELSE 0 END) AS failed_count,
                COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN t.amount ELSE 0 END), 0) AS total_success_amount,
                COALESCE(SUM(CASE WHEN t.status IN ('PENDING', 'ACCEPTED') THEN t.amount ELSE 0 END), 0) AS total_pending_amount,
                COALESCE(SUM(CASE WHEN t.status = 'FAILED' THEN t.amount ELSE 0 END), 0) AS total_failed_amount,
                COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN COALESCE(NULLIF(t.user_comm, 0), t.retailer_comm_amount, 0) ELSE 0 END), 0) AS total_commission_earned
         FROM transactions t
         ${filter.whereClause}`,
        filter.params
      ),
      pool.query(
        `SELECT t.id, t.txn_id, t.our_txn_id, t.client_txn_id, t.user_req_id, t.req_time, t.res_time, t.created_at,
                t.mobile, t.operator, t.circle, t.gst_mode AS txn_gst_mode, t.amount, t.status, t.op_ref_id, t.op_txn_id,
                t.user_comm, t.retailer_comm_amount, t.retailer_comm_percent, t.net_debit,
                t.user_margin, t.commission_amt, t.charged_amt,
                os.gst_mode AS stock_gst_mode, os.type AS stock_type,
                (SELECT c.id
                 FROM complaints c
                 WHERE (c.transaction_id = t.id OR c.txn_id = t.txn_id)
                   AND c.user_id = t.user_id
                   AND c.status IN ('OPEN', 'PENDING', 'IN_PROGRESS')
                 ORDER BY c.id DESC LIMIT 1) AS active_complaint_id,
                (SELECT c.status
                 FROM complaints c
                 WHERE (c.transaction_id = t.id OR c.txn_id = t.txn_id)
                   AND c.user_id = t.user_id
                   AND c.status IN ('OPEN', 'PENDING', 'IN_PROGRESS')
                 ORDER BY c.id DESC LIMIT 1) AS active_complaint_status
         FROM transactions t
         LEFT JOIN operator_stocks os ON os.id = t.stock_id
         ${filter.whereClause}
         ORDER BY t.created_at DESC, t.id DESC
         LIMIT ? OFFSET ?`,
        [...filter.params, limit, offset]
      ),
    ]);

    const agg = summaryRows[0] || {};
    const total = Number(agg.total_count || 0);

    return res.status(200).json({
      status: 'OK',
      total,
      page,
      limit,
      summary: {
        total_count: total,
        success_count: Number(agg.success_count || 0),
        pending_count: Number(agg.pending_count || 0),
        failed_count: Number(agg.failed_count || 0),
        total_success_amount: round2(agg.total_success_amount),
        total_pending_amount: round2(agg.total_pending_amount),
        total_failed_amount: round2(agg.total_failed_amount),
        total_commission_earned: round2(agg.total_commission_earned),
      },
      transactions: rows.map((r) => formatRechargeRow(r)),
    });
  } catch (err) {
    console.error('Retailer recharge report error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/reports/recharges/export', async (req, res) => {
  const filter = buildRechargeFilters(req.user.id, req.query);
  if (filter.error) {
    return res.status(400).json({ status: 'ERROR', message: filter.error });
  }

  try {
    const [rows] = await pool.query(
      `SELECT t.id, t.txn_id, t.our_txn_id, t.client_txn_id, t.user_req_id, t.req_time, t.res_time, t.created_at,
              t.mobile, t.operator, t.circle, t.gst_mode AS txn_gst_mode, t.amount, t.status, t.op_ref_id, t.op_txn_id,
              t.user_comm, t.retailer_comm_amount, t.retailer_comm_percent, t.net_debit,
              os.gst_mode AS stock_gst_mode, os.type AS stock_type
       FROM transactions t
       LEFT JOIN operator_stocks os ON os.id = t.stock_id
       ${filter.whereClause}
       ORDER BY t.created_at DESC, t.id DESC
       LIMIT 5000`,
      filter.params
    );

    const headers = [
      'Date',
      'TransId',
      'Client TransId',
      'Service',
      'Account',
      'Amount',
      'Charged Amt',
      'Commission (INR)',
      'State',
      'Gst',
      'Category',
      'Status',
      'Remarks / OPID',
    ];

    const lines = [headers.map(escapeCsvCell).join(',')];
    for (const r of rows.map((row) => formatRechargeRow(row))) {
      const commInr =
        Number(r.commission_amt ?? r.commission ?? 0) > 0
          ? Number(r.commission_amt ?? r.commission ?? 0)
          : Math.max(0, Number(r.amount || 0) - Number(r.charged_amount || 0));
      lines.push(
        [
          formatReportCsvDate(r.date),
          r.our_txn_id || r.txn_id,
          r.client_txn_id || '',
          r.service,
          r.account,
          r.amount.toFixed(2),
          String(r.charged_amount),
          commInr.toFixed(2),
          r.state,
          r.gst,
          r.category,
          r.status === 'SUCCESS' ? 'Success' : r.status === 'FAILED' ? 'Failed' : 'Pending',
          r.remarks_opid || '',
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="retailer-recharge-report-${getTodayIstDate()}.csv"`
    );
    return res.status(200).send(`\uFEFF${lines.join('\r\n')}`);
  } catch (err) {
    console.error('Retailer recharge export error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// ============================================================================
// 2. RETAILER COMMISSION REPORT (SLABS + EARNED HISTORY)
// ============================================================================
router.get('/reports/commission', async (req, res) => {
  const dateRange = validateDateRange(req.query);
  if (dateRange.error) {
    return res.status(400).json({ status: 'ERROR', message: dateRange.error });
  }

  const { page, limit, offset } = parsePagination(req.query, 25);
  const operator =
    typeof req.query.operator === 'string' ? req.query.operator.trim().toUpperCase() : '';

  const conditions = ['t.user_id = ?', "t.status = 'SUCCESS'"];
  const params = [req.user.id];

  if (dateRange.dateFrom) {
    conditions.push('t.created_at >= ?');
    params.push(`${dateRange.dateFrom} 00:00:00`);
  }
  if (dateRange.dateTo) {
    conditions.push('t.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(`${dateRange.dateTo} 00:00:00`);
  }
  if (operator && operator !== 'ALL') {
    conditions.push('t.operator = ?');
    params.push(operator);
  }

  const whereClause = `WHERE ${conditions.join(' AND ')}`;

  try {
    const [[slabRows], [aggRows], [rows]] = await Promise.all([
      pool.execute(
        'SELECT id, operator_code, commission_percent, updated_at FROM operator_margins ORDER BY operator_code ASC'
      ),
      pool.query(
        `SELECT COUNT(*) AS total_txns,
                COALESCE(SUM(t.amount), 0) AS total_success_amount,
                COALESCE(SUM(COALESCE(NULLIF(t.user_comm, 0), t.retailer_comm_amount, 0)), 0) AS total_commission_earned
         FROM transactions t
         ${whereClause}`,
        params
      ),
      pool.query(
        `SELECT t.id, t.txn_id, t.our_txn_id, t.mobile, t.operator, t.circle, t.amount,
                t.retailer_comm_percent, t.retailer_comm_amount, t.user_comm,
                t.req_time, t.created_at
         FROM transactions t
         ${whereClause}
         ORDER BY t.created_at DESC, t.id DESC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      ),
    ]);

    const agg = aggRows[0] || {};
    const totalSuccessAmt = round2(agg.total_success_amount);
    const totalComm = round2(agg.total_commission_earned);
    const avgPercent = totalSuccessAmt > 0 ? round2((totalComm / totalSuccessAmt) * 100) : 0;

    return res.status(200).json({
      status: 'OK',
      total: Number(agg.total_txns || 0),
      page,
      limit,
      slabs: slabRows.map((s) => ({
        id: s.id,
        operator_code: s.operator_code,
        commission_percent: round2(s.commission_percent),
        margin_type: 'PERCENT',
        updated_at: s.updated_at,
      })),
      summary: {
        total_txns: Number(agg.total_txns || 0),
        total_success_amount: totalSuccessAmt,
        total_commission_earned: totalComm,
        avg_margin_percent: avgPercent,
      },
      history: rows.map((r) => {
        const amt = round2(r.amount);
        const comm = round2(
          Number(r.user_comm || 0) !== 0 ? r.user_comm : r.retailer_comm_amount || 0
        );
        const pct =
          Number(r.retailer_comm_percent || 0) !== 0
            ? round2(r.retailer_comm_percent)
            : amt > 0
            ? round2((comm / amt) * 100)
            : 0;
        return {
          id: r.id,
          txn_id: r.our_txn_id || r.txn_id,
          raw_txn_id: r.txn_id,
          mobile: r.mobile,
          operator: r.operator,
          circle: r.circle || '-',
          amount: amt,
          margin_percent: pct,
          commission_earned: comm,
          date: r.req_time || r.created_at,
        };
      }),
    });
  } catch (err) {
    console.error('Retailer commission report error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// ============================================================================
// 3. RETAILER WALLET LEDGER / STATEMENT & CSV EXPORT
// ============================================================================
const CATEGORY_SQL_EXPR = `
  CASE
    WHEN wl.type = 'COMMISSION' OR wl.txn_type = 'COMMISSION' THEN 'COMMISSION'
    WHEN wl.type = 'REFUND' OR wl.txn_type = 'RECHARGE_REFUND' THEN 'REFUND'
    WHEN wl.txn_type IN ('FUND_LOAD', 'VAN_LOAD')
      OR (wl.type = 'CREDIT' AND wl.txn_id IS NULL AND (
        wl.remark LIKE '%Fund%' OR wl.remark LIKE '%VAN%' OR wl.remark LIKE '%IMPS%'
        OR wl.remark LIKE '%NEFT%' OR wl.remark LIKE '%RTGS%'
      )) THEN 'WALLET_LOAD'
    WHEN wl.type = 'DEBIT' AND (wl.txn_type = 'RECHARGE_DEBIT' OR wl.txn_id IS NOT NULL) THEN 'RECHARGE'
    ELSE 'ADJUSTMENT'
  END
`;

function buildLedgerFilters(userId, query) {
  const dateRange = validateDateRange(query);
  if (dateRange.error) return { error: dateRange.error };

  const typeFilter =
    typeof query.type === 'string' && query.type.trim() !== ''
      ? query.type.trim().toUpperCase()
      : 'ALL';
  if (!VALID_LEDGER_TYPES.has(typeFilter)) {
    return {
      error: 'type must be ALL, RECHARGE, REFUND, WALLET_LOAD, COMMISSION, or ADJUSTMENT',
    };
  }

  const conditions = ['wl.user_id = ?'];
  const params = [userId];

  if (dateRange.dateFrom) {
    conditions.push('wl.created_at >= ?');
    params.push(`${dateRange.dateFrom} 00:00:00`);
  }
  if (dateRange.dateTo) {
    conditions.push('wl.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(`${dateRange.dateTo} 00:00:00`);
  }
  if (typeFilter !== 'ALL') {
    conditions.push(`(${CATEGORY_SQL_EXPR}) = ?`);
    params.push(typeFilter);
  }

  const search = typeof query.search === 'string' ? query.search.trim() : '';
  if (search) {
    conditions.push('(wl.txn_id LIKE ? OR wl.remark LIKE ? OR CAST(wl.id AS CHAR) LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }

  return {
    whereClause: `WHERE ${conditions.join(' AND ')}`,
    params,
  };
}

function formatLedgerEntry(row) {
  const amt = round2(row.amount);
  const isCredit = row.type === 'CREDIT' || row.type === 'REFUND' || row.type === 'COMMISSION';
  return {
    id: row.id,
    created_at: row.created_at,
    category: row.entry_category,
    raw_type: row.type,
    txn_type: row.txn_type || row.type,
    reference_id: row.txn_id || `LED-${row.id}`,
    opening_balance: round2(row.opening_balance),
    credit: isCredit ? amt : 0,
    debit: !isCredit ? amt : 0,
    closing_balance: round2(row.closing_balance),
    remark: row.remark || '-',
  };
}

router.get('/reports/ledger', async (req, res) => {
  const filter = buildLedgerFilters(req.user.id, req.query);
  if (filter.error) {
    return res.status(400).json({ status: 'ERROR', message: filter.error });
  }

  const { page, limit, offset } = parsePagination(req.query, 25);

  try {
    const [[aggRows], [rows]] = await Promise.all([
      pool.query(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(CASE WHEN wl.type IN ('CREDIT', 'REFUND', 'COMMISSION') THEN wl.amount ELSE 0 END), 0) AS total_credit,
                COALESCE(SUM(CASE WHEN wl.type IN ('DEBIT', 'RE_DEBIT') THEN wl.amount ELSE 0 END), 0) AS total_debit
         FROM wallet_ledger wl
         ${filter.whereClause}`,
        filter.params
      ),
      pool.query(
        `SELECT wl.id, wl.txn_id, wl.type, wl.txn_type, wl.amount,
                wl.opening_balance, wl.closing_balance, wl.remark, wl.created_at,
                (${CATEGORY_SQL_EXPR}) AS entry_category
         FROM wallet_ledger wl
         ${filter.whereClause}
         ORDER BY wl.created_at DESC, wl.id DESC
         LIMIT ? OFFSET ?`,
        [...filter.params, limit, offset]
      ),
    ]);

    const agg = aggRows[0] || {};
    return res.status(200).json({
      status: 'OK',
      total: Number(agg.total || 0),
      page,
      limit,
      summary: {
        total_credit: round2(agg.total_credit),
        total_debit: round2(agg.total_debit),
      },
      entries: rows.map(formatLedgerEntry),
    });
  } catch (err) {
    console.error('Retailer wallet ledger error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/reports/ledger/export', async (req, res) => {
  const filter = buildLedgerFilters(req.user.id, req.query);
  if (filter.error) {
    return res.status(400).json({ status: 'ERROR', message: filter.error });
  }

  try {
    const [rows] = await pool.query(
      `SELECT wl.id, wl.txn_id, wl.type, wl.txn_type, wl.amount,
              wl.opening_balance, wl.closing_balance, wl.remark, wl.created_at,
              (${CATEGORY_SQL_EXPR}) AS entry_category
       FROM wallet_ledger wl
       ${filter.whereClause}
       ORDER BY wl.created_at DESC, wl.id DESC
       LIMIT 5000`,
      filter.params
    );

    const headers = [
      'Date/Time (IST)',
      'Type',
      'Reference ID',
      'Opening Balance (INR)',
      'Credit (+) (INR)',
      'Debit (-) (INR)',
      'Closing Balance (INR)',
      'Remarks',
    ];

    const lines = [headers.map(escapeCsvCell).join(',')];
    for (const e of rows.map(formatLedgerEntry)) {
      lines.push(
        [
          formatIstDateTime(e.created_at),
          e.category,
          e.reference_id,
          e.opening_balance.toFixed(2),
          e.credit > 0 ? e.credit.toFixed(2) : '0.00',
          e.debit > 0 ? e.debit.toFixed(2) : '0.00',
          e.closing_balance.toFixed(2),
          e.remark,
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="retailer-wallet-ledger-${getTodayIstDate()}.csv"`
    );
    return res.status(200).send(`\uFEFF${lines.join('\r\n')}`);
  } catch (err) {
    console.error('Retailer wallet ledger export error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// ============================================================================
// 4. RETAILER DAYBOOK / DAILY SUMMARY
// ============================================================================
router.get('/reports/daybook', async (req, res) => {
  const dateRange = validateDateRange(req.query);
  if (dateRange.error) {
    return res.status(400).json({ status: 'ERROR', message: dateRange.error });
  }

  const today = getTodayIstDate();
  const dateFrom = dateRange.dateFrom || today;
  const dateTo = dateRange.dateTo || today;
  const startDt = `${dateFrom} 00:00:00`;

  try {
    const [
      [userRows],
      [beforeRows],
      [firstInRangeRows],
      [lastInRangeRows],
      [ledgerDailyRows],
      [txnDailyRows],
    ] = await Promise.all([
      pool.execute('SELECT wallet_balance FROM users WHERE id = ? LIMIT 1', [req.user.id]),
      pool.execute(
        `SELECT closing_balance
         FROM wallet_ledger
         WHERE user_id = ? AND created_at < ?
         ORDER BY created_at DESC, id DESC
         LIMIT 1`,
        [req.user.id, startDt]
      ),
      pool.execute(
        `SELECT opening_balance
         FROM wallet_ledger
         WHERE user_id = ? AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         ORDER BY created_at ASC, id ASC
         LIMIT 1`,
        [req.user.id, startDt, `${dateTo} 00:00:00`]
      ),
      pool.execute(
        `SELECT closing_balance
         FROM wallet_ledger
         WHERE user_id = ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         ORDER BY created_at DESC, id DESC
         LIMIT 1`,
        [req.user.id, `${dateTo} 00:00:00`]
      ),
      pool.execute(
        `SELECT DATE_FORMAT(wl.created_at, '%Y-%m-%d') AS day,
                SUBSTRING_INDEX(GROUP_CONCAT(wl.opening_balance ORDER BY wl.created_at ASC, wl.id ASC), ',', 1) AS first_opening,
                SUBSTRING_INDEX(GROUP_CONCAT(wl.closing_balance ORDER BY wl.created_at DESC, wl.id DESC), ',', 1) AS last_closing,
                COALESCE(SUM(CASE
                  WHEN wl.txn_type IN ('FUND_LOAD', 'VAN_LOAD', 'CREDIT_GIVEN')
                    OR (wl.type = 'CREDIT' AND wl.txn_id IS NULL)
                  THEN wl.amount ELSE 0 END), 0) AS wallet_loaded,
                COALESCE(SUM(CASE WHEN wl.type = 'REFUND' OR wl.txn_type = 'RECHARGE_REFUND' THEN wl.amount ELSE 0 END), 0) AS refunds,
                COALESCE(SUM(CASE WHEN wl.type = 'COMMISSION' OR wl.txn_type = 'COMMISSION' THEN wl.amount ELSE 0 END), 0) AS commission_earned
         FROM wallet_ledger wl
         WHERE wl.user_id = ?
           AND wl.created_at >= ?
           AND wl.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY DATE_FORMAT(wl.created_at, '%Y-%m-%d')`,
        [req.user.id, startDt, `${dateTo} 00:00:00`]
      ),
      pool.execute(
        `SELECT DATE_FORMAT(t.created_at, '%Y-%m-%d') AS day,
                SUM(CASE WHEN t.status = 'SUCCESS' THEN 1 ELSE 0 END) AS success_count,
                SUM(CASE WHEN t.status IN ('PENDING', 'ACCEPTED') THEN 1 ELSE 0 END) AS pending_count,
                SUM(CASE WHEN t.status = 'FAILED' THEN 1 ELSE 0 END) AS failed_count,
                COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN t.amount ELSE 0 END), 0) AS recharge_sales
         FROM transactions t
         WHERE t.user_id = ?
           AND t.created_at >= ?
           AND t.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY DATE_FORMAT(t.created_at, '%Y-%m-%d')`,
        [req.user.id, startDt, `${dateTo} 00:00:00`]
      ),
    ]);

    const currentBal = round2(userRows[0]?.wallet_balance || 0);
    const openingBalance =
      beforeRows.length > 0
        ? round2(beforeRows[0].closing_balance)
        : firstInRangeRows.length > 0
        ? round2(firstInRangeRows[0].opening_balance)
        : currentBal;
    const closingBalance =
      lastInRangeRows.length > 0 ? round2(lastInRangeRows[0].closing_balance) : openingBalance;

    const dayMap = new Map();
    for (const l of ledgerDailyRows) {
      dayMap.set(l.day, {
        date: l.day,
        opening_balance: round2(l.first_opening),
        closing_balance: round2(l.last_closing),
        wallet_loaded: round2(l.wallet_loaded),
        recharge_sales: 0,
        refunds: round2(l.refunds),
        commission_earned: round2(l.commission_earned),
        success_count: 0,
        pending_count: 0,
        failed_count: 0,
      });
    }

    for (const t of txnDailyRows) {
      const existing = dayMap.get(t.day) || {
        date: t.day,
        opening_balance: openingBalance,
        closing_balance: openingBalance,
        wallet_loaded: 0,
        recharge_sales: 0,
        refunds: 0,
        commission_earned: 0,
        success_count: 0,
        pending_count: 0,
        failed_count: 0,
      };
      existing.recharge_sales = round2(t.recharge_sales);
      existing.success_count = Number(t.success_count || 0);
      existing.pending_count = Number(t.pending_count || 0);
      existing.failed_count = Number(t.failed_count || 0);
      dayMap.set(t.day, existing);
    }

    const dailyRows = Array.from(dayMap.values()).sort((a, b) => b.date.localeCompare(a.date));

    const summary = dailyRows.reduce(
      (acc, d) => ({
        opening_balance: openingBalance,
        total_wallet_loaded: round2(acc.total_wallet_loaded + d.wallet_loaded),
        total_recharge_sales: round2(acc.total_recharge_sales + d.recharge_sales),
        total_refunds: round2(acc.total_refunds + d.refunds),
        total_commission_earned: round2(acc.total_commission_earned + d.commission_earned),
        closing_balance: closingBalance,
        success_count: acc.success_count + d.success_count,
        pending_count: acc.pending_count + d.pending_count,
        failed_count: acc.failed_count + d.failed_count,
      }),
      {
        opening_balance: openingBalance,
        total_wallet_loaded: 0,
        total_recharge_sales: 0,
        total_refunds: 0,
        total_commission_earned: 0,
        closing_balance: closingBalance,
        success_count: 0,
        pending_count: 0,
        failed_count: 0,
      }
    );

    return res.status(200).json({
      status: 'OK',
      date_from: dateFrom,
      date_to: dateTo,
      summary,
      daily_rows: dailyRows,
    });
  } catch (err) {
    console.error('Retailer daybook error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// ============================================================================
// 5. RETAILER PRINTABLE RECEIPTS (RECHARGES + WALLET LOADS)
// ============================================================================
router.get('/reports/receipts', async (req, res) => {
  try {
    const [txnRows, fundRows, vanRows] = await Promise.all([
      pool.execute(
        `SELECT txn_id, our_txn_id, mobile, operator, circle, amount,
                COALESCE(NULLIF(user_comm, 0), retailer_comm_amount, 0) AS commission,
                op_ref_id, op_txn_id, status, req_time, created_at
         FROM transactions
         WHERE user_id = ? AND status IN ('SUCCESS', 'FAILED')
         ORDER BY created_at DESC, id DESC
         LIMIT 50`,
        [req.user.id]
      ),
      pool
        .execute(
          `SELECT id, amount, payment_mode, utr_number, status, approved_at, created_at
           FROM fund_requests
           WHERE user_id = ? AND status = 'APPROVED'
           ORDER BY created_at DESC, id DESC
           LIMIT 25`,
          [req.user.id]
        )
        .catch(() => [[]]),
      pool
        .execute(
          `SELECT id, van_number, utr, mode, amount, sender_name, created_at
           FROM van_transactions
           WHERE user_id = ?
           ORDER BY created_at DESC, id DESC
           LIMIT 25`,
          [req.user.id]
        )
        .catch(() => [[]]),
    ]);

    const rechargeReceipts = txnRows[0].map((r) => ({
      receipt_type: 'RECHARGE',
      receipt_no: r.our_txn_id || r.txn_id,
      txn_id: r.txn_id,
      title: `${r.operator} Recharge · ${r.mobile}`,
      subtitle: `${r.circle || 'All India'} · OpRef: ${r.op_txn_id || r.op_ref_id || '-'}`,
      amount: round2(r.amount),
      commission: round2(r.commission),
      status: r.status,
      date: r.req_time || r.created_at,
    }));

    const walletLoadReceipts = [
      ...fundRows[0].map((f) => ({
        receipt_type: 'WALLET_LOAD',
        receipt_no: `FR-${f.id}`,
        txn_id: f.utr_number,
        title: `Manual Wallet Load (${f.payment_mode})`,
        subtitle: `UTR: ${f.utr_number}`,
        amount: round2(f.amount),
        commission: 0,
        status: f.status,
        date: f.approved_at || f.created_at,
      })),
      ...vanRows[0].map((v) => ({
        receipt_type: 'WALLET_LOAD',
        receipt_no: `VAN-${v.id}`,
        txn_id: v.utr,
        title: `VAN Auto Load (${v.mode})`,
        subtitle: `VAN: ${v.van_number} · UTR: ${v.utr}`,
        amount: round2(v.amount),
        commission: 0,
        status: 'CREDITED',
        date: v.created_at,
      })),
    ];

    const receipts = [...rechargeReceipts, ...walletLoadReceipts].sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
    );

    return res.status(200).json({
      status: 'OK',
      receipts: receipts.slice(0, 60),
    });
  } catch (err) {
    console.error('Retailer receipts error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// ============================================================================
// 6. RETAILER DASHBOARD SUMMARY (BALANCE, PURCHASE & COMMISSION)
// ============================================================================
function getDashboardRangeStart(rangeKey) {
  const today = getTodayIstDate();
  if (rangeKey === 'all') return null;

  let daysBack = 0;
  if (rangeKey === '7d') daysBack = 6;
  else if (rangeKey === '30d') daysBack = 29;

  if (daysBack === 0) {
    return `${today} 00:00:00`;
  }

  const [y, m, d] = today.split('-').map(Number);
  const startYmd = new Date(Date.UTC(y, m - 1, d - daysBack)).toISOString().slice(0, 10);
  return `${startYmd} 00:00:00`;
}

router.get('/dashboard-summary', async (req, res) => {
  const rawRange = String(req.query.range || 'today').trim().toLowerCase();
  const range = ['today', '7d', '30d', 'all'].includes(rawRange) ? rawRange : 'today';
  const startDt = getDashboardRangeStart(range);
  const todayIst = getTodayIstDate();
  const todayStart = `${todayIst} 00:00:00`;
  const todayEnd = `${todayIst} 23:59:59`;
  const sevenDaysStart = getDashboardRangeStart('7d');

  try {
    const [
      [userRows],
      [txnRows],
      [loadSumRows],
      [beforeRows],
      [firstInRangeRows],
      [slabRows],
      [fundRows],
      [vanRows],
      [adminLoadRows],
      [todayTxnRows],
      [todayLoadRows],
      [todayBeforeRows],
      [todayFirstRows],
      [openComplaintRows],
      [pendingFundRows],
      [salesByOpRows],
      [daybookTxnRows],
      [daybookLoadRows],
      [activeStockRows],
    ] = await Promise.all([
      pool.execute('SELECT wallet_balance FROM users WHERE id = ? LIMIT 1', [req.user.id]),
      pool.execute(
        `SELECT SUM(CASE WHEN status = 'SUCCESS' THEN 1 ELSE 0 END) AS success_count,
                COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN amount ELSE 0 END), 0) AS total_recharge_sales,
                SUM(CASE WHEN status IN ('PENDING', 'ACCEPTED') THEN 1 ELSE 0 END) AS pending_count,
                COALESCE(SUM(CASE WHEN status IN ('PENDING', 'ACCEPTED') THEN amount ELSE 0 END), 0) AS total_pending_amount,
                SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) AS failed_count,
                COALESCE(SUM(CASE WHEN status = 'FAILED' THEN amount ELSE 0 END), 0) AS total_failed_refunded,
                COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN COALESCE(NULLIF(user_comm, 0), retailer_comm_amount, 0) ELSE 0 END), 0) AS total_commission_earned
         FROM transactions
         WHERE user_id = ?
           ${startDt ? 'AND created_at >= ?' : ''}`,
        startDt ? [req.user.id, startDt] : [req.user.id]
      ),
      pool.execute(
        `SELECT COALESCE(SUM(CASE
                  WHEN txn_type IN ('FUND_LOAD', 'VAN_LOAD', 'CREDIT_GIVEN')
                    OR (type = 'CREDIT' AND txn_id IS NULL)
                  THEN amount ELSE 0 END), 0) AS total_wallet_loaded
         FROM wallet_ledger
         WHERE user_id = ?
           ${startDt ? 'AND created_at >= ?' : ''}`,
        startDt ? [req.user.id, startDt] : [req.user.id]
      ),
      startDt
        ? pool.execute(
            `SELECT closing_balance
             FROM wallet_ledger
             WHERE user_id = ? AND created_at < ?
             ORDER BY created_at DESC, id DESC
             LIMIT 1`,
            [req.user.id, startDt]
          )
        : Promise.resolve([[]]),
      pool.execute(
        `SELECT opening_balance
         FROM wallet_ledger
         WHERE user_id = ?
           ${startDt ? 'AND created_at >= ?' : ''}
         ORDER BY created_at ASC, id ASC
         LIMIT 1`,
        startDt ? [req.user.id, startDt] : [req.user.id]
      ),
      pool.execute(
        'SELECT operator_code, commission_percent, updated_at FROM operator_margins ORDER BY operator_code ASC'
      ),
      pool
        .execute(
          `SELECT id, amount, payment_mode, utr_number, status, approved_at, created_at
           FROM fund_requests
           WHERE user_id = ?
           ORDER BY created_at DESC, id DESC
           LIMIT 5`,
          [req.user.id]
        )
        .catch(() => [[]]),
      pool
        .execute(
          `SELECT id, van_number, utr, mode, amount, created_at
           FROM van_transactions
           WHERE user_id = ?
           ORDER BY created_at DESC, id DESC
           LIMIT 5`,
          [req.user.id]
        )
        .catch(() => [[]]),
      pool
        .execute(
          `SELECT id, amount, txn_type, remark, created_at
           FROM wallet_ledger
           WHERE user_id = ?
             AND type = 'CREDIT'
             AND txn_id IS NULL
             AND (txn_type IS NULL OR txn_type NOT IN ('FUND_LOAD', 'VAN_LOAD'))
           ORDER BY created_at DESC, id DESC
           LIMIT 5`,
          [req.user.id]
        )
        .catch(() => [[]]),
      // Partner-scoped today KPI totals (always filtered strictly by req.user.id)
      pool.execute(
        `SELECT SUM(CASE WHEN status = 'SUCCESS' THEN 1 ELSE 0 END) AS today_success_count,
                COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN amount ELSE 0 END), 0) AS today_sales_total,
                COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN COALESCE(NULLIF(user_comm, 0), retailer_comm_amount, 0) ELSE 0 END), 0) AS today_commission_earned,
                SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) AS today_failed_count,
                COALESCE(SUM(CASE WHEN status = 'FAILED' THEN amount ELSE 0 END), 0) AS today_failed_refunded
         FROM transactions
         WHERE user_id = ? AND created_at >= ? AND created_at <= ?`,
        [req.user.id, todayStart, todayEnd]
      ),
      pool.execute(
        `SELECT COALESCE(SUM(CASE
                  WHEN txn_type IN ('FUND_LOAD', 'VAN_LOAD', 'CREDIT_GIVEN')
                    OR (type = 'CREDIT' AND txn_id IS NULL)
                  THEN amount ELSE 0 END), 0) AS today_wallet_loaded
         FROM wallet_ledger
         WHERE user_id = ? AND created_at >= ? AND created_at <= ?`,
        [req.user.id, todayStart, todayEnd]
      ),
      pool.execute(
        `SELECT closing_balance
         FROM wallet_ledger
         WHERE user_id = ? AND created_at < ?
         ORDER BY created_at DESC, id DESC
         LIMIT 1`,
        [req.user.id, todayStart]
      ),
      pool.execute(
        `SELECT opening_balance
         FROM wallet_ledger
         WHERE user_id = ? AND created_at >= ?
         ORDER BY created_at ASC, id ASC
         LIMIT 1`,
        [req.user.id, todayStart]
      ),
      pool
        .execute(
          `SELECT COUNT(*) AS cnt
           FROM complaints
           WHERE user_id = ? AND UPPER(status) IN ('PENDING', 'OPEN', 'IN_PROGRESS')`,
          [req.user.id]
        )
        .catch(() => [[{ cnt: 0 }]]),
      pool
        .execute(
          `SELECT COUNT(*) AS cnt, COALESCE(SUM(amount), 0) AS amt
           FROM fund_requests
           WHERE user_id = ? AND UPPER(status) = 'PENDING'`,
          [req.user.id]
        )
        .catch(() => [[{ cnt: 0, amt: 0 }]]),
      pool.execute(
        `SELECT UPPER(COALESCE(NULLIF(TRIM(operator), ''), 'UNKNOWN')) AS operator,
                COALESCE(SUM(amount), 0) AS amount,
                COUNT(*) AS cnt,
                COALESCE(SUM(COALESCE(NULLIF(user_comm, 0), retailer_comm_amount, 0)), 0) AS commission
         FROM transactions
         WHERE user_id = ? AND status = 'SUCCESS' AND created_at >= ? AND created_at <= ?
         GROUP BY UPPER(COALESCE(NULLIF(TRIM(operator), ''), 'UNKNOWN'))
         ORDER BY amount DESC`,
        [req.user.id, todayStart, todayEnd]
      ),
      pool.execute(
        `SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS day_date,
                COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN amount ELSE 0 END), 0) AS sales_amount,
                SUM(CASE WHEN status = 'SUCCESS' THEN 1 ELSE 0 END) AS sales_count,
                COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN COALESCE(NULLIF(user_comm, 0), retailer_comm_amount, 0) ELSE 0 END), 0) AS commission_amount,
                COALESCE(SUM(CASE WHEN status = 'FAILED' THEN amount ELSE 0 END), 0) AS refund_amount
         FROM transactions
         WHERE user_id = ? AND created_at >= ?
         GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d')
         ORDER BY day_date DESC
         LIMIT 7`,
        [req.user.id, sevenDaysStart]
      ),
      pool.execute(
        `SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS day_date,
                COALESCE(SUM(CASE
                  WHEN txn_type IN ('FUND_LOAD', 'VAN_LOAD', 'CREDIT_GIVEN')
                    OR (type = 'CREDIT' AND txn_id IS NULL)
                  THEN amount ELSE 0 END), 0) AS load_amount
         FROM wallet_ledger
         WHERE user_id = ? AND created_at >= ?
         GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d')`,
        [req.user.id, sevenDaysStart]
      ),
      pool
        .execute(
          `SELECT UPPER(TRIM(operator)) AS operator,
                  COALESCE(SUM(available_stock), 0) AS available_stock
           FROM operator_stocks
           WHERE status = 'ACTIVE'
           GROUP BY UPPER(TRIM(operator))`
        )
        .catch(() => [[]]),
    ]);

    const currentWalletBalance = round2(userRows[0]?.wallet_balance || 0);
    const creditDues = currentWalletBalance < 0 ? round2(Math.abs(currentWalletBalance)) : 0;
    const agg = txnRows[0] || {};
    const openingBalance =
      beforeRows.length > 0
        ? round2(beforeRows[0].closing_balance)
        : firstInRangeRows.length > 0
        ? round2(firstInRangeRows[0].opening_balance)
        : currentWalletBalance;
    const closingBalance = currentWalletBalance;

    const todayAgg = todayTxnRows[0] || {};
    const todayOpeningBalance =
      todayBeforeRows.length > 0
        ? round2(todayBeforeRows[0].closing_balance)
        : todayFirstRows.length > 0
        ? round2(todayFirstRows[0].opening_balance)
        : currentWalletBalance;

    // Live pending / lock strictly for this partner across all open txns
    const [[allPendingRows]] = await pool.execute(
      `SELECT COUNT(*) AS cnt, COALESCE(SUM(amount), 0) AS amt
       FROM transactions
       WHERE user_id = ? AND status IN ('PENDING', 'ACCEPTED')`,
      [req.user.id]
    );

    const todaySalesByOp = salesByOpRows.map((r) => {
      const amount = round2(r.amount);
      const commission = round2(r.commission);
      return {
        operator: r.operator,
        amount,
        count: Number(r.cnt || 0),
        commission,
        avgPercent: amount > 0 ? round2((commission / amount) * 100) : 0,
      };
    });
    const salesTotAmt = round2(todaySalesByOp.reduce((s, r) => s + r.amount, 0));
    const salesTotCnt = todaySalesByOp.reduce((s, r) => s + r.count, 0);
    const salesTotComm = round2(todaySalesByOp.reduce((s, r) => s + r.commission, 0));

    const loadByDate = new Map(
      (daybookLoadRows || []).map((r) => [String(r.day_date), round2(r.load_amount)])
    );
    const txnByDate = new Map((daybookTxnRows || []).map((r) => [String(r.day_date), r]));
    const allDayDates = Array.from(
      new Set([...Array.from(txnByDate.keys()), ...Array.from(loadByDate.keys())])
    )
      .sort()
      .reverse()
      .slice(0, 7);

    const personalDaybookRows = allDayDates.map((d) => {
      const tx = txnByDate.get(d);
      return {
        date: d,
        loads: loadByDate.get(d) || 0,
        sales: round2(tx?.sales_amount || 0),
        salesCount: Number(tx?.sales_count || 0),
        commission: round2(tx?.commission_amount || 0),
        refunds: round2(tx?.refund_amount || 0),
      };
    });
    const personalDaybookTotals = {
      loads: round2(personalDaybookRows.reduce((s, r) => s + r.loads, 0)),
      sales: round2(personalDaybookRows.reduce((s, r) => s + r.sales, 0)),
      salesCount: personalDaybookRows.reduce((s, r) => s + r.salesCount, 0),
      commission: round2(personalDaybookRows.reduce((s, r) => s + r.commission, 0)),
      refunds: round2(personalDaybookRows.reduce((s, r) => s + r.refunds, 0)),
    };

    const marginByOp = new Map(
      slabRows.map((s) => [String(s.operator_code || '').trim().toUpperCase(), round2(s.commission_percent)])
    );
    const stockMap = new Map(
      (activeStockRows || []).map((s) => [String(s.operator || '').trim().toUpperCase(), round2(s.available_stock)])
    );
    const STOCK_OPERATORS = [
      { key: 'D2H', name: 'Videocon d2h', aliases: ['D2H', 'VIDEOCON_D2H', 'VIDEOCON'] },
      { key: 'VI', name: 'Vi', aliases: ['VI', 'VODAFONE', 'IDEA'] },
      { key: 'DISHTV', name: 'DishTV', aliases: ['DISHTV', 'DISH_TV'] },
      { key: 'BSNL_TT', name: 'BSNL Talktime', aliases: ['BSNL_TT', 'BSNL'] },
      { key: 'AIRTEL', name: 'Airtel', aliases: ['AIRTEL'] },
      { key: 'JIO', name: 'Jio', aliases: ['JIO', 'RELIANCE_JIO'] },
      { key: 'TATASKY', name: 'Tata Sky', aliases: ['TATASKY', 'TATA_PLAY', 'TATA_SKY'] },
      { key: 'BSNL_STV', name: 'BSNL Special', aliases: ['BSNL_STV', 'BSNL_SPECIAL'] },
      { key: 'SUN_DIRECT', name: 'Sun Direct', aliases: ['SUN_DIRECT', 'SUNDIRECT'] },
      { key: 'AIRTEL_DTH', name: 'Airtel Digital TV', aliases: ['AIRTEL_DTH', 'AIRTEL_DIGITAL_TV'] },
    ];
    const partnerStockByOp = STOCK_OPERATORS.map((op) => {
      const stockKey = op.aliases.find((a) => stockMap.has(a));
      const marginKey = op.aliases.find((a) => marginByOp.has(a));
      return {
        key: op.key,
        operator: op.name,
        code: stockKey || op.key,
        myCommissionPercent: marginKey ? marginByOp.get(marginKey) : 0,
        availableAmount: stockKey ? stockMap.get(stockKey) : 0,
      };
    });
    const partnerStockTotal = round2(
      partnerStockByOp.reduce((s, r) => s + Number(r.availableAmount || 0), 0)
    );

    const combinedLoads = [
      ...(Array.isArray(fundRows) ? fundRows : []).map((f) => ({
        id: `fr-${f.id}`,
        date: f.approved_at || f.created_at,
        amount: round2(f.amount),
        mode: f.payment_mode || 'IMPS',
        utr_ref: f.utr_number,
        status: f.status,
      })),
      ...(Array.isArray(vanRows) ? vanRows : []).map((v) => ({
        id: `van-${v.id}`,
        date: v.created_at,
        amount: round2(v.amount),
        mode: v.mode || 'VAN',
        utr_ref: v.utr,
        status: 'APPROVED',
      })),
      ...(Array.isArray(adminLoadRows) ? adminLoadRows : []).map((a) => ({
        id: `adm-${a.id}`,
        date: a.created_at,
        amount: round2(a.amount),
        mode: a.txn_type === 'CREDIT_GIVEN' ? 'CREDIT' : 'ADMIN',
        utr_ref: `LED-${a.id}`,
        status: 'APPROVED',
      })),
    ]
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      .slice(0, 5);

    return res.status(200).json({
      status: 'OK',
      range,
      date: todayIst,
      currentWalletBalance,
      creditDues,
      totalWalletLoaded: round2(loadSumRows[0]?.total_wallet_loaded),
      totalRechargeSales: round2(agg.total_recharge_sales),
      successCount: Number(agg.success_count || 0),
      totalPendingAmount: round2(agg.total_pending_amount),
      pendingCount: Number(agg.pending_count || 0),
      totalFailedRefunded: round2(agg.total_failed_refunded),
      failedCount: Number(agg.failed_count || 0),
      totalCommissionEarned: round2(agg.total_commission_earned),
      openingBalance,
      closingBalance,
      recentWalletLoads: combinedLoads,
      myCommissionSlabs: slabRows.map((s) => ({
        operator_code: s.operator_code,
        commission_percent: round2(s.commission_percent),
        margin_type: 'PERCENT',
      })),
      // Partner-scoped fields mirroring Admin Dashboard layout
      pendingRecharges: Number(allPendingRows[0]?.cnt || 0),
      lockAmount: round2(allPendingRows[0]?.amt || 0),
      openComplaints: Number(openComplaintRows[0]?.cnt || 0),
      pendingFundRequests: Number(pendingFundRows[0]?.cnt || 0),
      pendingFundRequestsAmount: round2(pendingFundRows[0]?.amt || 0),
      todaySuccessCount: Number(todayAgg.today_success_count || 0),
      todaySalesTotal: round2(todayAgg.today_sales_total || 0),
      todayCommissionEarned: round2(todayAgg.today_commission_earned || 0),
      todayWalletLoaded: round2(todayLoadRows[0]?.today_wallet_loaded || 0),
      todayFailedCount: Number(todayAgg.today_failed_count || 0),
      todayFailedRefunded: round2(todayAgg.today_failed_refunded || 0),
      todayOpeningBalance,
      todaySalesByOp,
      todaySalesTotals: {
        amount: salesTotAmt,
        count: salesTotCnt,
        commission: salesTotComm,
        avgPercent: salesTotAmt > 0 ? round2((salesTotComm / salesTotAmt) * 100) : 0,
      },
      personalDaybookRows,
      personalDaybookTotals,
      partnerStockByOp,
      partnerStockTotal,
    });
  } catch (err) {
    console.error('Retailer dashboard summary error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// ============================================================================
// 7. USER REQUIRED MARGIN RULES (user_required_margins CRUD + GLOBAL SETTINGS)
// ============================================================================
async function handleListRequiredMargins(req, res) {
  try {
    const data = await listUserRequiredMargins(req.user.id);
    return res.status(200).json({
      status: 'OK',
      ...data,
    });
  } catch (err) {
    console.error('List required margins error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
}

async function handleCreateRequiredMargin(req, res) {
  try {
    const operatorId = req.body?.operator_id ?? req.body?.operator_code ?? req.body?.operator;
    const marginPercent = req.body?.margin_percent ?? req.body?.required_margin;
    const isActive =
      req.body?.is_active !== undefined
        ? req.body.is_active === true || req.body.is_active === 1 || req.body.is_active === '1' || req.body.is_active === 'true'
        : true;
    const fixMargin =
      req.body?.fix_margin !== undefined
        ? req.body.fix_margin === true || req.body.fix_margin === 1 || req.body.fix_margin === '1' || req.body.fix_margin === 'true'
        : false;

    const result = await createUserRequiredMargin({
      userId: req.user.id,
      operatorId,
      marginPercent,
      isActive,
      fixMargin,
    });
    return res.status(201).json({
      status: 'OK',
      message: `Saved required margin rule for ${result.rule?.operator_id || operatorId}.`,
      ...result,
    });
  } catch (err) {
    if (err.message && (err.message.includes('required') || err.message.includes('between 0 and 100'))) {
      return res.status(400).json({ status: 'ERROR', message: err.message });
    }
    console.error('Create required margin error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
}

async function handleUpdateRequiredMarginById(req, res) {
  const ruleId = Number(req.params.id);
  if (!Number.isInteger(ruleId) || ruleId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid margin rule ID is required' });
  }

  try {
    const operatorId = req.body?.operator_id ?? req.body?.operator_code ?? req.body?.operator;
    const marginPercent = req.body?.margin_percent ?? req.body?.required_margin;
    const isActive =
      req.body?.is_active !== undefined
        ? req.body.is_active === true || req.body.is_active === 1 || req.body.is_active === '1' || req.body.is_active === 'true'
        : undefined;
    const fixMargin =
      req.body?.fix_margin !== undefined
        ? req.body.fix_margin === true || req.body.fix_margin === 1 || req.body.fix_margin === '1' || req.body.fix_margin === 'true'
        : undefined;

    const result = await updateUserRequiredMargin({
      userId: req.user.id,
      ruleId,
      operatorId,
      marginPercent,
      isActive,
      fixMargin,
    });
    if (!result) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Margin rule not found' });
    }
    return res.status(200).json({
      status: 'OK',
      message: `Updated required margin for ${result.rule?.operator_id || 'operator'}.`,
      ...result,
    });
  } catch (err) {
    if (err.message && err.message.includes('between 0 and 100')) {
      return res.status(400).json({ status: 'ERROR', message: err.message });
    }
    console.error('Update required margin error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
}

async function handleDeleteRequiredMarginById(req, res) {
  const ruleId = Number(req.params.id);
  if (!Number.isInteger(ruleId) || ruleId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid margin rule ID is required' });
  }

  try {
    const deleted = await deleteUserRequiredMargin({
      userId: req.user.id,
      ruleId,
    });
    if (!deleted) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Margin rule not found' });
    }
    const list = await listUserRequiredMargins(req.user.id);
    return res.status(200).json({
      status: 'OK',
      message: 'Required margin rule deleted.',
      ...list,
    });
  } catch (err) {
    console.error('Delete required margin error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
}

async function handleGetMarginSettings(req, res) {
  try {
    const profile = await getUserRequiredMarginProfile(req.user.id);
    const rulesData = await listUserRequiredMargins(req.user.id);
    return res.status(200).json({
      status: 'OK',
      global_required_margin: profile.default_required_margin,
      ...profile,
      rules: rulesData.rules,
      catalog_operators: rulesData.operators,
    });
  } catch (err) {
    console.error('Get margin settings error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
}

async function handlePutMarginSettings(req, res) {
  if (req.body?.gst_mode !== undefined && req.user?.role !== 'ADMIN') {
    return res.status(403).json({
      status: 'FORBIDDEN',
      message: 'GST Mode is managed strictly by Admin and cannot be modified by users.',
    });
  }
  try {
    const defaultRequiredMargin =
      req.body?.global_required_margin ??
      req.body?.default_required_margin ??
      req.body?.required_margin;
    let operators = Array.isArray(req.body?.operators) ? req.body.operators : [];
    if (
      operators.length === 0 &&
      typeof req.body?.operator_code === 'string' &&
      req.body.operator_code.trim() !== ''
    ) {
      operators = [
        {
          operator_code: req.body.operator_code,
          required_margin: req.body.operator_required_margin ?? req.body.required_margin,
        },
      ];
    }

    const profile = await updateUserRequiredMarginProfile({
      userId: req.user.id,
      defaultRequiredMargin,
      operators,
    });
    return res.status(200).json({
      status: 'OK',
      message: 'Required margin settings saved.',
      global_required_margin: profile.default_required_margin,
      ...profile,
    });
  } catch (err) {
    if (err.message && err.message.includes('between 0 and 100')) {
      return res.status(400).json({ status: 'ERROR', message: err.message });
    }
    console.error('Update margin settings error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
}

router.get('/required-margins', handleListRequiredMargins);
router.post('/required-margins', handleCreateRequiredMargin);
router.put('/required-margins', handlePutMarginSettings);
router.put('/required-margins/:id', handleUpdateRequiredMarginById);
router.delete('/required-margins/:id', handleDeleteRequiredMarginById);
router.get('/margin-settings', handleGetMarginSettings);
router.put('/margin-settings', handlePutMarginSettings);
router.get('/live-operator-stats', async (req, res) => {
  const op = req.query.operator_id ?? req.query.operator ?? '';
  const circleId = req.query.circle_id ?? req.query.circle ?? null;
  const amount = Number(req.query.amount || 0);
  try {
    const stats = await getUserLiveOperatorStats({
      userId: req.user.id,
      operatorId: op,
      circleId,
      amount: Number.isFinite(amount) && amount > 0 ? amount : 0,
    });
    return res.status(200).json({
      status: 'OK',
      stats: {
        operator_id: stats.operator_id,
        operator_name: stats.operator_name,
        circle_id: stats.circle_id,
        available_margin: stats.available_margin,
        min_available_margin: stats.min_available_margin,
        max_available_margin: stats.max_available_margin,
        available_margin_min: stats.available_margin_min,
        available_margin_max: stats.available_margin_max,
        has_circle_margin_range: stats.has_circle_margin_range,
        available_stock: stats.available_stock,
        admin_status: stats.admin_status,
        min_amount: stats.min_amount,
        max_amount: stats.max_amount,
      },
    });
  } catch (err) {
    console.error('Get live operator stats error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

module.exports = router;
