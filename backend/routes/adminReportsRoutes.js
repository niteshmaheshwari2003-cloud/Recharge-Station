const express = require('express');
const pool = require('../config/db');
const { verifyToken, requireAdmin, requireModulePermission } = require('../middleware/auth');

const router = express.Router();
router.use(verifyToken, requireAdmin, requireModulePermission('reports'));

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_STATUSES = new Set(['ACCEPTED', 'PENDING', 'SUCCESS', 'FAILED']);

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

function getTodayIst() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function round2(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function sendCsv(res, filename, headers, rows) {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return res.status(200).send(`\uFEFF${lines.join('\r\n')}`);
}

function parseOptionalDateRange(query, defaultToToday = false) {
  const today = getTodayIst();
  const rawFrom = typeof query.date_from === 'string' ? query.date_from.trim() : '';
  const rawTo = typeof query.date_to === 'string' ? query.date_to.trim() : '';

  if (rawFrom && !DATE_RE.test(rawFrom)) {
    return { error: 'date_from must be YYYY-MM-DD' };
  }
  if (rawTo && !DATE_RE.test(rawTo)) {
    return { error: 'date_to must be YYYY-MM-DD' };
  }

  const dateFrom = rawFrom || (defaultToToday ? today : '');
  const dateTo = rawTo || (defaultToToday ? dateFrom || today : '');
  if (dateFrom && dateTo && dateFrom > dateTo) {
    return { error: 'date_from cannot be after date_to' };
  }

  return {
    dateFrom,
    dateTo,
    startSql: dateFrom ? `${dateFrom} 00:00:00` : null,
    endSql: dateTo ? `${dateTo} 23:59:59` : null,
  };
}

function parseCompanyId(query) {
  const raw = query.company_id;
  if (raw === undefined || raw === null || String(raw).trim() === '' || String(raw).trim().toUpperCase() === 'ALL') {
    return { companyId: null };
  }
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) {
    return { error: 'company_id must be a positive integer' };
  }
  return { companyId: num };
}

function parsePagination(query, defaultLimit = 25) {
  const rawPage = Number(query.page);
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const rawLimit = Number(query.limit);
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 200) : defaultLimit;
  return { page, limit, offset: (page - 1) * limit };
}

function isCsvFormat(query) {
  return String(query.format || query.export || '').trim().toLowerCase() === 'csv';
}

router.get('/meta', async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT company_id,
              MAX(NULLIF(TRIM(company_name), '')) AS company_name,
              COUNT(*) AS user_count
       FROM users
       GROUP BY company_id
       ORDER BY company_id ASC`
    );
    return res.status(200).json({
      status: 'OK',
      companies: rows.map((r) => ({
        company_id: Number(r.company_id || 1),
        company_name: r.company_name || `Company #${r.company_id || 1}`,
        user_count: Number(r.user_count || 0),
      })),
    });
  } catch (err) {
    console.error('Admin reports meta error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// ============================================================================
// 1. OPERATOR-WISE PROFIT & LOSS REPORT (/api/admin/reports/operator-pnl)
// ============================================================================
router.get('/operator-pnl', async (req, res) => {
  const range = parseOptionalDateRange(req.query, false);
  if (range.error) return res.status(400).json({ status: 'ERROR', message: range.error });

  const comp = parseCompanyId(req.query);
  if (comp.error) return res.status(400).json({ status: 'ERROR', message: comp.error });

  const { page, limit, offset } = parsePagination(req.query, 50);
  const conditions = [];
  const params = [];

  if (range.startSql) {
    conditions.push('t.created_at >= ?');
    params.push(range.startSql);
  }
  if (range.endSql) {
    conditions.push('t.created_at <= ?');
    params.push(range.endSql);
  }
  if (comp.companyId !== null) {
    conditions.push('u.company_id = ?');
    params.push(comp.companyId);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  try {
    const [grouped] = await pool.query(
      `SELECT UPPER(COALESCE(NULLIF(TRIM(t.operator), ''), 'UNKNOWN')) AS operator,
              COUNT(*) AS total_txns,
              SUM(CASE WHEN t.status = 'SUCCESS' THEN 1 ELSE 0 END) AS success_count,
              COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN t.amount ELSE 0 END), 0) AS success_volume,
              COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN COALESCE(NULLIF(t.vendor_comm, 0), t.vendor_margin_amount, 0) ELSE 0 END), 0) AS vendor_margin_earned,
              COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN COALESCE(NULLIF(t.user_comm, 0), t.retailer_comm_amount, 0) ELSE 0 END), 0) AS retailer_comm_paid
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       ${whereClause}
       GROUP BY UPPER(COALESCE(NULLIF(TRIM(t.operator), ''), 'UNKNOWN'))
       ORDER BY success_volume DESC, total_txns DESC`,
      params
    );

    const allRows = grouped.map((r) => {
      const successVol = round2(r.success_volume);
      const vendorMargin = round2(r.vendor_margin_earned);
      const retailerComm = round2(r.retailer_comm_paid);
      const netProfit = round2(vendorMargin - retailerComm);
      return {
        operator: r.operator,
        total_txns: Number(r.total_txns || 0),
        success_count: Number(r.success_count || 0),
        success_volume: successVol,
        vendor_margin_earned: vendorMargin,
        retailer_comm_paid: retailerComm,
        net_profit: netProfit,
        avg_margin_percent: successVol > 0 ? round2((netProfit / successVol) * 100) : 0,
      };
    });

    const summary = allRows.reduce(
      (acc, r) => ({
        total_txns: acc.total_txns + r.total_txns,
        success_count: acc.success_count + r.success_count,
        total_volume: round2(acc.total_volume + r.success_volume),
        total_vendor_commission: round2(acc.total_vendor_commission + r.vendor_margin_earned),
        total_retailer_commission: round2(acc.total_retailer_commission + r.retailer_comm_paid),
        net_profit: round2(acc.net_profit + r.net_profit),
      }),
      {
        total_txns: 0,
        success_count: 0,
        total_volume: 0,
        total_vendor_commission: 0,
        total_retailer_commission: 0,
        net_profit: 0,
      }
    );
    summary.avg_margin_percent =
      summary.total_volume > 0 ? round2((summary.net_profit / summary.total_volume) * 100) : 0;

    if (isCsvFormat(req.query)) {
      return sendCsv(
        res,
        `operator-pnl-report-${getTodayIst()}.csv`,
        [
          'Operator',
          'Total Txns',
          'Success Count',
          'Success Volume (INR)',
          'Vendor Margin Earned (INR)',
          'Retailer Commission Paid (INR)',
          'Net Profit (INR)',
          'Avg Margin (%)',
        ],
        allRows.map((r) => [
          r.operator,
          r.total_txns,
          r.success_count,
          r.success_volume.toFixed(2),
          r.vendor_margin_earned.toFixed(2),
          r.retailer_comm_paid.toFixed(2),
          r.net_profit.toFixed(2),
          r.avg_margin_percent.toFixed(2),
        ])
      );
    }

    const total = allRows.length;
    const pagedRows = allRows.slice(offset, offset + limit);

    return res.status(200).json({
      status: 'OK',
      date_from: range.dateFrom || null,
      date_to: range.dateTo || null,
      company_id: comp.companyId,
      total,
      page,
      limit,
      summary,
      rows: pagedRows,
    });
  } catch (err) {
    console.error('Admin Operator P&L report error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// ============================================================================
// 2. RETAILER-WISE SALES & PERFORMANCE REPORT (/api/admin/reports/retailer-sales)
// ============================================================================
router.get('/retailer-sales', async (req, res) => {
  const range = parseOptionalDateRange(req.query, false);
  if (range.error) return res.status(400).json({ status: 'ERROR', message: range.error });

  const comp = parseCompanyId(req.query);
  if (comp.error) return res.status(400).json({ status: 'ERROR', message: comp.error });

  const { page, limit, offset } = parsePagination(req.query, 25);
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  const sortBy = typeof req.query.sort_by === 'string' ? req.query.sort_by.trim() : 'highest_sales';

  const txnDateConds = [];
  const txnDateParams = [];
  const ledDateConds = [];
  const ledDateParams = [];

  if (range.startSql) {
    txnDateConds.push('created_at >= ?');
    txnDateParams.push(range.startSql);
    ledDateConds.push('created_at >= ?');
    ledDateParams.push(range.startSql);
  }
  if (range.endSql) {
    txnDateConds.push('created_at <= ?');
    txnDateParams.push(range.endSql);
    ledDateConds.push('created_at <= ?');
    ledDateParams.push(range.endSql);
  }

  const txnWhere = txnDateConds.length > 0 ? `WHERE ${txnDateConds.join(' AND ')}` : '';
  const ledWhere = ledDateConds.length > 0 ? `WHERE ${ledDateConds.join(' AND ')}` : '';

  const userConds = ["u.role = 'RETAILER'"];
  const userParams = [];
  if (comp.companyId !== null) {
    userConds.push('u.company_id = ?');
    userParams.push(comp.companyId);
  }
  if (search) {
    const like = `%${search}%`;
    userConds.push(
      '(LOWER(u.name) LIKE ? OR LOWER(COALESCE(u.company_name, "")) LIKE ? OR LOWER(COALESCE(u.email, "")) LIKE ? OR LOWER(COALESCE(u.phone, "")) LIKE ?)'
    );
    userParams.push(like, like, like, like);
  }

  try {
    const [[userRows], [txnAggRows], [ledAggRows]] = await Promise.all([
      pool.execute(
        `SELECT u.id, u.name, u.company_id, u.company_name, u.email, u.phone, u.wallet_balance, u.is_active
         FROM users u
         WHERE ${userConds.join(' AND ')}
         ORDER BY u.id ASC`,
        userParams
      ),
      pool.execute(
        `SELECT user_id,
                COUNT(*) AS total_txns,
                SUM(CASE WHEN status = 'SUCCESS' THEN 1 ELSE 0 END) AS success_count,
                COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN amount ELSE 0 END), 0) AS success_volume,
                COALESCE(SUM(CASE WHEN status IN ('PENDING', 'ACCEPTED') THEN amount ELSE 0 END), 0) AS pending_volume,
                COALESCE(SUM(CASE WHEN status = 'FAILED' THEN amount ELSE 0 END), 0) AS failed_volume,
                COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN COALESCE(NULLIF(user_comm, 0), retailer_comm_amount, 0) ELSE 0 END), 0) AS commission_earned
         FROM transactions
         ${txnWhere}
         GROUP BY user_id`,
        txnDateParams
      ),
      pool.execute(
        `SELECT user_id,
                COALESCE(SUM(CASE
                  WHEN txn_type IN ('FUND_LOAD', 'VAN_LOAD', 'CREDIT_GIVEN')
                    OR (type = 'CREDIT' AND txn_id IS NULL)
                  THEN amount ELSE 0 END), 0) AS total_wallet_loaded
         FROM wallet_ledger
         ${ledWhere}
         GROUP BY user_id`,
        ledDateParams
      ),
    ]);

    const txnMap = new Map(txnAggRows.map((r) => [r.user_id, r]));
    const ledMap = new Map(ledAggRows.map((r) => [r.user_id, r]));

    const allRows = userRows.map((u) => {
      const t = txnMap.get(u.id) || {};
      const l = ledMap.get(u.id) || {};
      const totalTxns = Number(t.total_txns || 0);
      const successCount = Number(t.success_count || 0);
      return {
        user_id: u.id,
        company_id: Number(u.company_id || 1),
        name: u.name,
        company_name: u.company_name || null,
        email: u.email || null,
        phone: u.phone || null,
        is_active: Boolean(u.is_active),
        wallet_balance: round2(u.wallet_balance),
        total_wallet_loaded: round2(l.total_wallet_loaded),
        success_volume: round2(t.success_volume),
        pending_volume: round2(t.pending_volume),
        failed_volume: round2(t.failed_volume),
        commission_earned: round2(t.commission_earned),
        total_txns: totalTxns,
        success_count: successCount,
        success_rate_percent: totalTxns > 0 ? round2((successCount / totalTxns) * 100) : 0,
      };
    });

    allRows.sort((a, b) => {
      if (sortBy === 'lowest_balance') return a.wallet_balance - b.wallet_balance;
      if (sortBy === 'highest_commission') return b.commission_earned - a.commission_earned;
      if (sortBy === 'lowest_success_rate') return a.success_rate_percent - b.success_rate_percent;
      return b.success_volume - a.success_volume || b.wallet_balance - a.wallet_balance;
    });

    const summary = allRows.reduce(
      (acc, r) => ({
        total_retailers: acc.total_retailers + 1,
        total_wallet_balance: round2(acc.total_wallet_balance + r.wallet_balance),
        total_wallet_loaded: round2(acc.total_wallet_loaded + r.total_wallet_loaded),
        total_success_volume: round2(acc.total_success_volume + r.success_volume),
        total_pending_volume: round2(acc.total_pending_volume + r.pending_volume),
        total_failed_volume: round2(acc.total_failed_volume + r.failed_volume),
        total_commission_earned: round2(acc.total_commission_earned + r.commission_earned),
      }),
      {
        total_retailers: 0,
        total_wallet_balance: 0,
        total_wallet_loaded: 0,
        total_success_volume: 0,
        total_pending_volume: 0,
        total_failed_volume: 0,
        total_commission_earned: 0,
      }
    );

    if (isCsvFormat(req.query)) {
      return sendCsv(
        res,
        `retailer-sales-report-${getTodayIst()}.csv`,
        [
          'Retailer ID',
          'Company ID',
          'Retailer Name',
          'Shop / Company Name',
          'Email',
          'Mobile',
          'Wallet Balance (INR)',
          'Wallet Loaded (INR)',
          'Success Volume (INR)',
          'Pending Volume (INR)',
          'Failed Volume (INR)',
          'Commission Earned (INR)',
          'Success Rate (%)',
        ],
        allRows.map((r) => [
          r.user_id,
          r.company_id,
          r.name,
          r.company_name || '',
          r.email || '',
          r.phone || '',
          r.wallet_balance.toFixed(2),
          r.total_wallet_loaded.toFixed(2),
          r.success_volume.toFixed(2),
          r.pending_volume.toFixed(2),
          r.failed_volume.toFixed(2),
          r.commission_earned.toFixed(2),
          r.success_rate_percent.toFixed(2),
        ])
      );
    }

    const total = allRows.length;
    const pagedRows = allRows.slice(offset, offset + limit);

    return res.status(200).json({
      status: 'OK',
      date_from: range.dateFrom || null,
      date_to: range.dateTo || null,
      company_id: comp.companyId,
      total,
      page,
      limit,
      summary,
      rows: pagedRows,
    });
  } catch (err) {
    console.error('Admin Retailer Sales report error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// ============================================================================
// 3. VENDOR BALANCE & USAGE SUMMARY (/api/admin/reports/vendor-summary)
// ============================================================================
router.get('/vendor-summary', async (req, res) => {
  const range = parseOptionalDateRange(req.query, false);
  if (range.error) return res.status(400).json({ status: 'ERROR', message: range.error });

  const comp = parseCompanyId(req.query);
  if (comp.error) return res.status(400).json({ status: 'ERROR', message: comp.error });

  const rawThreshold = req.query.low_threshold;
  const hasOverrideThreshold =
    rawThreshold !== undefined && rawThreshold !== null && String(rawThreshold).trim() !== '';
  const overrideThreshold = hasOverrideThreshold ? Number(rawThreshold) : null;
  if (hasOverrideThreshold && (!Number.isFinite(overrideThreshold) || overrideThreshold < 0)) {
    return res.status(400).json({ status: 'ERROR', message: 'low_threshold must be non-negative' });
  }

  const { page, limit, offset } = parsePagination(req.query, 50);
  const today = getTodayIst();
  const todayStart = `${today} 00:00:00`;
  const todayEnd = `${today} 23:59:59`;

  const rangeConds = [];
  const rangeParams = [];
  if (range.startSql) {
    rangeConds.push('t.created_at >= ?');
    rangeParams.push(range.startSql);
  }
  if (range.endSql) {
    rangeConds.push('t.created_at <= ?');
    rangeParams.push(range.endSql);
  }
  if (comp.companyId !== null) {
    rangeConds.push('u.company_id = ?');
    rangeParams.push(comp.companyId);
  }
  const rangeWhere = rangeConds.length > 0 ? `WHERE ${rangeConds.join(' AND ')}` : '';

  const todayConds = ['t.created_at >= ?', 't.created_at <= ?'];
  const todayParams = [todayStart, todayEnd];
  if (comp.companyId !== null) {
    todayConds.push('u.company_id = ?');
    todayParams.push(comp.companyId);
  }

  try {
    const [[vendorRows], [usageRows], [todayRows]] = await Promise.all([
      pool.execute(
        `SELECT id, vendor_code, name, priority, is_active, balance_inr, v_bal_inr, credit_bal, low_bal_alert
         FROM vendors
         ORDER BY priority ASC, id ASC`
      ),
      pool.execute(
        `SELECT t.vendor_id,
                COUNT(*) AS total_txns,
                SUM(CASE WHEN t.status = 'SUCCESS' THEN 1 ELSE 0 END) AS success_count,
                SUM(CASE WHEN t.status IN ('PENDING', 'ACCEPTED') THEN 1 ELSE 0 END) AS pending_count,
                SUM(CASE WHEN t.status = 'FAILED' THEN 1 ELSE 0 END) AS failed_count,
                COALESCE(SUM(t.amount), 0) AS total_volume_routed,
                COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN t.amount ELSE 0 END), 0) AS success_volume,
                COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN COALESCE(NULLIF(t.vendor_comm, 0), t.vendor_margin_amount, 0) ELSE 0 END), 0) AS total_vendor_commission
         FROM transactions t
         JOIN users u ON u.id = t.user_id
         ${rangeWhere}
         GROUP BY t.vendor_id`,
        rangeParams
      ),
      pool.execute(
        `SELECT t.vendor_id, COUNT(*) AS today_txns
         FROM transactions t
         JOIN users u ON u.id = t.user_id
         WHERE ${todayConds.join(' AND ')}
         GROUP BY t.vendor_id`,
        todayParams
      ),
    ]);

    const usageMap = new Map(usageRows.map((r) => [r.vendor_id, r]));
    const todayMap = new Map(todayRows.map((r) => [r.vendor_id, Number(r.today_txns || 0)]));

    const allRows = vendorRows.map((v) => {
      const u = usageMap.get(v.id) || {};
      const ledgerBal = round2(v.balance_inr);
      const apiBal = round2(v.v_bal_inr);
      const currentBalance = apiBal > 0 ? apiBal : ledgerBal;
      const threshold = hasOverrideThreshold ? round2(overrideThreshold) : round2(v.low_bal_alert || 1000);
      const totalTxns = Number(u.total_txns || 0);
      const successCount = Number(u.success_count || 0);

      return {
        id: v.id,
        vendor_code: v.vendor_code || null,
        name: v.name,
        priority: Number(v.priority || 1),
        is_active: Boolean(v.is_active),
        balance_inr: ledgerBal,
        v_bal_inr: apiBal,
        current_api_balance: currentBalance,
        credit_bal: round2(v.credit_bal),
        low_bal_threshold: threshold,
        is_low_balance: currentBalance < threshold,
        today_txns: todayMap.get(v.id) || 0,
        total_txns: totalTxns,
        success_count: successCount,
        pending_count: Number(u.pending_count || 0),
        failed_count: Number(u.failed_count || 0),
        success_rate_percent: totalTxns > 0 ? round2((successCount / totalTxns) * 100) : 0,
        total_volume_routed: round2(u.total_volume_routed),
        success_volume: round2(u.success_volume),
        total_vendor_commission: round2(u.total_vendor_commission),
      };
    });

    const summary = allRows.reduce(
      (acc, r) => ({
        total_vendors: acc.total_vendors + 1,
        active_vendors: acc.active_vendors + (r.is_active ? 1 : 0),
        low_balance_vendors: acc.low_balance_vendors + (r.is_low_balance ? 1 : 0),
        total_api_balance: round2(acc.total_api_balance + r.current_api_balance),
        today_txns: acc.today_txns + r.today_txns,
        total_volume_routed: round2(acc.total_volume_routed + r.total_volume_routed),
        total_vendor_commission: round2(acc.total_vendor_commission + r.total_vendor_commission),
      }),
      {
        total_vendors: 0,
        active_vendors: 0,
        low_balance_vendors: 0,
        total_api_balance: 0,
        today_txns: 0,
        total_volume_routed: 0,
        total_vendor_commission: 0,
      }
    );

    if (isCsvFormat(req.query)) {
      return sendCsv(
        res,
        `vendor-usage-summary-${getTodayIst()}.csv`,
        [
          'Vendor ID',
          'Vendor Name',
          'Priority',
          'Status',
          'Current API Balance (INR)',
          'Ledger Balance (INR)',
          'Low Alert Threshold (INR)',
          'Low Balance Alert',
          "Today's Txns",
          'Success Count',
          'Pending Count',
          'Failed Count',
          'Success Rate (%)',
          'Total Volume Routed (INR)',
          'Total Vendor Commission (INR)',
        ],
        allRows.map((r) => [
          r.id,
          r.name,
          r.priority,
          r.is_active ? 'Active' : 'Inactive',
          r.current_api_balance.toFixed(2),
          r.balance_inr.toFixed(2),
          r.low_bal_threshold.toFixed(2),
          r.is_low_balance ? 'LOW' : 'OK',
          r.today_txns,
          r.success_count,
          r.pending_count,
          r.failed_count,
          r.success_rate_percent.toFixed(2),
          r.total_volume_routed.toFixed(2),
          r.total_vendor_commission.toFixed(2),
        ])
      );
    }

    const total = allRows.length;
    const pagedRows = allRows.slice(offset, offset + limit);

    return res.status(200).json({
      status: 'OK',
      date_from: range.dateFrom || null,
      date_to: range.dateTo || null,
      company_id: comp.companyId,
      total,
      page,
      limit,
      summary,
      rows: pagedRows,
    });
  } catch (err) {
    console.error('Admin Vendor Summary report error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// ============================================================================
// 4. ADMIN MASTER DAYBOOK & LEDGER (/api/admin/reports/daybook)
// ============================================================================
router.get('/daybook', async (req, res) => {
  const range = parseOptionalDateRange(req.query, true);
  if (range.error) return res.status(400).json({ status: 'ERROR', message: range.error });

  const comp = parseCompanyId(req.query);
  if (comp.error) return res.status(400).json({ status: 'ERROR', message: comp.error });

  const compSql = comp.companyId !== null ? 'AND u.company_id = ?' : '';
  const compParam = comp.companyId !== null ? [comp.companyId] : [];

  try {
    const [
      [floatNowRows],
      [afterRows],
      [periodLedgerRows],
      [dailyLedgerRows],
      [dailyTxnRows],
      [approvedFundsRows],
    ] = await Promise.all([
      pool.execute(
        `SELECT COALESCE(SUM(u.wallet_balance), 0) AS total_float
         FROM users u
         WHERE u.role = 'RETAILER' ${compSql}`,
        compParam
      ),
      pool.execute(
        `SELECT COALESCE(SUM(CASE
                  WHEN wl.type IN ('CREDIT', 'REFUND', 'COMMISSION') THEN wl.amount
                  WHEN wl.type IN ('DEBIT', 'RE_DEBIT') THEN -wl.amount
                  ELSE 0
                END), 0) AS after_net
         FROM wallet_ledger wl
         JOIN users u ON u.id = wl.user_id
         WHERE u.role = 'RETAILER'
           AND wl.created_at > ? ${compSql}`,
        [range.endSql, ...compParam]
      ),
      pool.execute(
        `SELECT COALESCE(SUM(CASE
                  WHEN wl.txn_type IN ('FUND_LOAD', 'VAN_LOAD', 'CREDIT_GIVEN')
                    OR (wl.type = 'CREDIT' AND wl.txn_id IS NULL)
                  THEN wl.amount ELSE 0 END), 0) AS wallet_loads_approved,
                COALESCE(SUM(CASE WHEN wl.type = 'REFUND' OR wl.txn_type = 'RECHARGE_REFUND' THEN wl.amount ELSE 0 END), 0) AS refunds,
                COALESCE(SUM(CASE WHEN wl.type = 'COMMISSION' OR wl.txn_type = 'COMMISSION' THEN wl.amount ELSE 0 END), 0) AS ledger_comm,
                COALESCE(SUM(CASE
                  WHEN wl.type IN ('CREDIT', 'REFUND', 'COMMISSION') THEN wl.amount
                  WHEN wl.type IN ('DEBIT', 'RE_DEBIT') THEN -wl.amount
                  ELSE 0
                END), 0) AS period_net
         FROM wallet_ledger wl
         JOIN users u ON u.id = wl.user_id
         WHERE u.role = 'RETAILER'
           AND wl.created_at >= ? AND wl.created_at <= ? ${compSql}`,
        [range.startSql, range.endSql, ...compParam]
      ),
      pool.execute(
        `SELECT DATE_FORMAT(wl.created_at, '%Y-%m-%d') AS day,
                COALESCE(SUM(CASE
                  WHEN wl.txn_type IN ('FUND_LOAD', 'VAN_LOAD', 'CREDIT_GIVEN')
                    OR (wl.type = 'CREDIT' AND wl.txn_id IS NULL)
                  THEN wl.amount ELSE 0 END), 0) AS wallet_loads,
                COALESCE(SUM(CASE WHEN wl.type = 'REFUND' OR wl.txn_type = 'RECHARGE_REFUND' THEN wl.amount ELSE 0 END), 0) AS refunds
         FROM wallet_ledger wl
         JOIN users u ON u.id = wl.user_id
         WHERE u.role = 'RETAILER'
           AND wl.created_at >= ? AND wl.created_at <= ? ${compSql}
         GROUP BY DATE_FORMAT(wl.created_at, '%Y-%m-%d')`,
        [range.startSql, range.endSql, ...compParam]
      ),
      pool.execute(
        `SELECT DATE_FORMAT(t.created_at, '%Y-%m-%d') AS day,
                COUNT(*) AS total_txns,
                SUM(CASE WHEN t.status = 'SUCCESS' THEN 1 ELSE 0 END) AS success_count,
                SUM(CASE WHEN t.status IN ('PENDING', 'ACCEPTED') THEN 1 ELSE 0 END) AS pending_count,
                SUM(CASE WHEN t.status = 'FAILED' THEN 1 ELSE 0 END) AS failed_count,
                COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN t.amount ELSE 0 END), 0) AS recharge_sales,
                COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN COALESCE(NULLIF(t.user_comm, 0), t.retailer_comm_amount, 0) ELSE 0 END), 0) AS retailer_comm_paid,
                COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN COALESCE(NULLIF(t.vendor_comm, 0), t.vendor_margin_amount, 0) ELSE 0 END), 0) AS vendor_comm_earned
         FROM transactions t
         JOIN users u ON u.id = t.user_id
         WHERE t.created_at >= ? AND t.created_at <= ? ${compSql}
         GROUP BY DATE_FORMAT(t.created_at, '%Y-%m-%d')`,
        [range.startSql, range.endSql, ...compParam]
      ),
      pool
        .execute(
          `SELECT COALESCE(SUM(fr.amount), 0) AS approved_sum, COUNT(*) AS approved_count
           FROM fund_requests fr
           JOIN users u ON u.id = fr.user_id
           WHERE fr.status = 'APPROVED'
             AND COALESCE(fr.approved_at, fr.created_at) >= ?
             AND COALESCE(fr.approved_at, fr.created_at) <= ? ${compSql}`,
          [range.startSql, range.endSql, ...compParam]
        )
        .catch(() => [[{ approved_sum: 0, approved_count: 0 }]]),
    ]);

    const currentFloat = round2(floatNowRows[0]?.total_float);
    const afterNet = round2(afterRows[0]?.after_net);
    const pl = periodLedgerRows[0] || {};
    const periodNet = round2(pl.period_net);
    const closingFloat = round2(currentFloat - afterNet);
    const openingFloat = round2(closingFloat - periodNet);

    const dayMap = new Map();
    for (const l of dailyLedgerRows) {
      dayMap.set(l.day, {
        date: l.day,
        wallet_loads_approved: round2(l.wallet_loads),
        recharge_sales: 0,
        refunds: round2(l.refunds),
        retailer_comm_paid: 0,
        vendor_comm_earned: 0,
        net_platform_profit: 0,
        total_txns: 0,
        success_count: 0,
        pending_count: 0,
        failed_count: 0,
      });
    }

    for (const t of dailyTxnRows) {
      const entry = dayMap.get(t.day) || {
        date: t.day,
        wallet_loads_approved: 0,
        recharge_sales: 0,
        refunds: 0,
        retailer_comm_paid: 0,
        vendor_comm_earned: 0,
        net_platform_profit: 0,
        total_txns: 0,
        success_count: 0,
        pending_count: 0,
        failed_count: 0,
      };
      entry.recharge_sales = round2(t.recharge_sales);
      entry.retailer_comm_paid = round2(t.retailer_comm_paid);
      entry.vendor_comm_earned = round2(t.vendor_comm_earned);
      entry.net_platform_profit = round2(entry.vendor_comm_earned - entry.retailer_comm_paid);
      entry.total_txns = Number(t.total_txns || 0);
      entry.success_count = Number(t.success_count || 0);
      entry.pending_count = Number(t.pending_count || 0);
      entry.failed_count = Number(t.failed_count || 0);
      dayMap.set(t.day, entry);
    }

    const dailyRows = Array.from(dayMap.values()).sort((a, b) => b.date.localeCompare(a.date));

    const totalsFromTxns = dailyRows.reduce(
      (acc, d) => ({
        recharge_sales: round2(acc.recharge_sales + d.recharge_sales),
        retailer_comm_paid: round2(acc.retailer_comm_paid + d.retailer_comm_paid),
        vendor_comm_earned: round2(acc.vendor_comm_earned + d.vendor_comm_earned),
        success_count: acc.success_count + d.success_count,
        pending_count: acc.pending_count + d.pending_count,
        failed_count: acc.failed_count + d.failed_count,
      }),
      {
        recharge_sales: 0,
        retailer_comm_paid: 0,
        vendor_comm_earned: 0,
        success_count: 0,
        pending_count: 0,
        failed_count: 0,
      }
    );

    const summary = {
      opening_total_retailer_float: openingFloat,
      total_wallet_loads_approved: round2(
        Math.max(Number(pl.wallet_loads_approved || 0), Number(approvedFundsRows[0]?.approved_sum || 0))
      ),
      approved_fund_requests_count: Number(approvedFundsRows[0]?.approved_count || 0),
      total_recharge_sales: totalsFromTxns.recharge_sales,
      total_refunds: round2(pl.refunds),
      total_retailer_commission_paid: totalsFromTxns.retailer_comm_paid,
      total_vendor_commission_earned: totalsFromTxns.vendor_comm_earned,
      net_platform_profit: round2(
        totalsFromTxns.vendor_comm_earned - totalsFromTxns.retailer_comm_paid
      ),
      closing_total_retailer_float: closingFloat,
      success_count: totalsFromTxns.success_count,
      pending_count: totalsFromTxns.pending_count,
      failed_count: totalsFromTxns.failed_count,
    };

    if (isCsvFormat(req.query)) {
      return sendCsv(
        res,
        `admin-master-daybook-${getTodayIst()}.csv`,
        [
          'Date',
          'Wallet Loads Approved (INR)',
          'Recharge Sales Success (INR)',
          'Refunds (INR)',
          'Retailer Comm Paid (INR)',
          'Vendor Comm Earned (INR)',
          'Net Platform Profit (INR)',
          'Success Count',
          'Pending Count',
          'Failed Count',
        ],
        dailyRows.map((d) => [
          d.date,
          d.wallet_loads_approved.toFixed(2),
          d.recharge_sales.toFixed(2),
          d.refunds.toFixed(2),
          d.retailer_comm_paid.toFixed(2),
          d.vendor_comm_earned.toFixed(2),
          d.net_platform_profit.toFixed(2),
          d.success_count,
          d.pending_count,
          d.failed_count,
        ])
      );
    }

    return res.status(200).json({
      status: 'OK',
      date_from: range.dateFrom,
      date_to: range.dateTo,
      company_id: comp.companyId,
      summary,
      daily_rows: dailyRows,
    });
  } catch (err) {
    console.error('Admin Master DayBook error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// ============================================================================
// 5. ALL TRANSACTIONS & STUCK PENDING REPORT (/api/admin/reports/transactions)
// ============================================================================
router.get('/transactions', async (req, res) => {
  const range = parseOptionalDateRange(req.query, false);
  if (range.error) return res.status(400).json({ status: 'ERROR', message: range.error });

  const comp = parseCompanyId(req.query);
  if (comp.error) return res.status(400).json({ status: 'ERROR', message: comp.error });

  const { page, limit, offset } = parsePagination(req.query, 25);

  const conditions = [];
  const params = [];

  if (range.startSql) {
    conditions.push('t.created_at >= ?');
    params.push(range.startSql);
  }
  if (range.endSql) {
    conditions.push('t.created_at <= ?');
    params.push(range.endSql);
  }
  if (comp.companyId !== null) {
    conditions.push('u.company_id = ?');
    params.push(comp.companyId);
  }

  const retailerId = req.query.user_id || req.query.retailer_id;
  if (retailerId !== undefined && String(retailerId).trim() !== '' && String(retailerId).trim() !== 'ALL') {
    const uid = Number(retailerId);
    if (!Number.isInteger(uid) || uid <= 0) {
      return res.status(400).json({ status: 'ERROR', message: 'Invalid retailer/user_id filter' });
    }
    conditions.push('t.user_id = ?');
    params.push(uid);
  }

  const vendorId = req.query.vendor_id;
  if (vendorId !== undefined && String(vendorId).trim() !== '' && String(vendorId).trim() !== 'ALL') {
    const vid = Number(vendorId);
    if (!Number.isInteger(vid) || vid <= 0) {
      return res.status(400).json({ status: 'ERROR', message: 'Invalid vendor_id filter' });
    }
    conditions.push('t.vendor_id = ?');
    params.push(vid);
  }

  const operator =
    typeof req.query.operator === 'string' ? req.query.operator.trim().toUpperCase() : '';
  if (operator && operator !== 'ALL') {
    conditions.push('t.operator = ?');
    params.push(operator);
  }

  const status = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
  if (status && status !== 'ALL') {
    if (!VALID_STATUSES.has(status)) {
      return res.status(400).json({ status: 'ERROR', message: 'Invalid status filter' });
    }
    conditions.push('t.status = ?');
    params.push(status);
  }

  const mobile = typeof req.query.mobile === 'string' ? req.query.mobile.trim() : '';
  if (mobile) {
    conditions.push('t.mobile LIKE ?');
    params.push(`%${mobile}%`);
  }

  const txnId = typeof req.query.txn_id === 'string' ? req.query.txn_id.trim() : '';
  if (txnId) {
    conditions.push(
      '(t.txn_id LIKE ? OR t.our_txn_id LIKE ? OR t.vendor_txn_id LIKE ? OR t.op_ref_id LIKE ? OR CAST(t.id AS CHAR) = ?)'
    );
    params.push(`%${txnId}%`, `%${txnId}%`, `%${txnId}%`, `%${txnId}%`, txnId);
  }

  const pendingOver5m =
    req.query.pending_over_5m === '1' || req.query.pending_over_5m === 'true';
  if (pendingOver5m) {
    conditions.push(
      "t.status IN ('PENDING', 'ACCEPTED') AND COALESCE(t.req_time, t.created_at) <= DATE_SUB(NOW(), INTERVAL 5 MINUTE)"
    );
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  try {
    const [[aggRows], [stuckRows], [rows]] = await Promise.all([
      pool.query(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN t.amount ELSE 0 END), 0) AS success_volume,
                COALESCE(SUM(CASE WHEN t.status IN ('PENDING', 'ACCEPTED') THEN t.amount ELSE 0 END), 0) AS pending_volume
         FROM transactions t
         JOIN users u ON u.id = t.user_id
         ${whereClause}`,
        params
      ),
      pool.execute(
        `SELECT COUNT(*) AS stuck_count
         FROM transactions t
         JOIN users u ON u.id = t.user_id
         WHERE t.status IN ('PENDING', 'ACCEPTED')
           AND COALESCE(t.req_time, t.created_at) <= DATE_SUB(NOW(), INTERVAL 5 MINUTE)
           ${comp.companyId !== null ? 'AND u.company_id = ?' : ''}`,
        comp.companyId !== null ? [comp.companyId] : []
      ),
      pool.query(
        `SELECT t.id, t.txn_id, t.our_txn_id, t.user_id, u.name AS user_name, u.company_id, u.company_name,
                t.vendor_id, v.name AS vendor_name, t.mobile, t.operator, t.circle, t.amount, t.status,
                t.op_ref_id, t.op_txn_id, t.vendor_txn_id, t.status_msg, t.req_time, t.res_time, t.created_at,
                t.status_check_count, t.manual_review_required,
                COALESCE(NULLIF(t.user_comm, 0), t.retailer_comm_amount, 0) AS user_comm,
                COALESCE(NULLIF(t.vendor_comm, 0), t.vendor_margin_amount, 0) AS vendor_comm,
                TIMESTAMPDIFF(MINUTE, COALESCE(t.req_time, t.created_at), NOW()) AS age_minutes
         FROM transactions t
         JOIN users u ON u.id = t.user_id
         LEFT JOIN vendors v ON v.id = t.vendor_id
         ${whereClause}
         ORDER BY t.created_at DESC, t.id DESC
         ${isCsvFormat(req.query) ? 'LIMIT 5000' : 'LIMIT ? OFFSET ?'}`,
        isCsvFormat(req.query) ? params : [...params, limit, offset]
      ),
    ]);

    const formatted = rows.map((r) => {
      const userComm = round2(r.user_comm);
      const vendorComm = round2(r.vendor_comm);
      return {
        ...r,
        company_id: Number(r.company_id || 1),
        amount: round2(r.amount),
        user_comm: userComm,
        vendor_comm: vendorComm,
        profit: round2(vendorComm - userComm),
        age_minutes: Number(r.age_minutes || 0),
        status_check_count: Number(r.status_check_count || 0),
        manual_review_required: Boolean(r.manual_review_required),
      };
    });

    if (isCsvFormat(req.query)) {
      return sendCsv(
        res,
        `admin-all-transactions-${getTodayIst()}.csv`,
        [
          'RecId',
          'Txn ID',
          'Company ID',
          'Retailer',
          'Vendor',
          'Mobile',
          'Operator',
          'Circle',
          'Amount (INR)',
          'Status',
          'Op Ref ID',
          'User Comm (INR)',
          'Vendor Comm (INR)',
          'Profit (INR)',
          'Age (mins)',
          'Req Time (IST)',
          'Res Time (IST)',
          'Status Msg',
        ],
        formatted.map((r) => [
          r.id,
          r.our_txn_id || r.txn_id,
          r.company_id,
          r.user_name,
          r.vendor_name || '-',
          r.mobile,
          r.operator,
          r.circle || '-',
          r.amount.toFixed(2),
          r.status,
          r.op_txn_id || r.op_ref_id || '',
          r.user_comm.toFixed(2),
          r.vendor_comm.toFixed(2),
          r.profit.toFixed(2),
          r.age_minutes,
          formatIstDateTime(r.req_time || r.created_at),
          formatIstDateTime(r.res_time),
          r.status_msg || '',
        ])
      );
    }

    const agg = aggRows[0] || {};
    return res.status(200).json({
      status: 'OK',
      total: Number(agg.total || 0),
      page,
      limit,
      summary: {
        total_count: Number(agg.total || 0),
        success_volume: round2(agg.success_volume),
        pending_volume: round2(agg.pending_volume),
        stuck_pending_5m_count: Number(stuckRows[0]?.stuck_count || 0),
      },
      transactions: formatted,
    });
  } catch (err) {
    console.error('Admin Master Transactions report error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

module.exports = router;
