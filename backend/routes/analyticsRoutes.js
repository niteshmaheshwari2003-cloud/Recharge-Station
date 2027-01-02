const express = require('express');
const pool = require('../config/db');
const { verifyToken, requireAdmin, requireModulePermission } = require('../middleware/auth');

const router = express.Router();
router.use(verifyToken, requireAdmin, requireModulePermission('reports'));

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const VALID_PRESETS = new Set(['TODAY', 'YESTERDAY', 'LAST_7_DAYS', 'THIS_MONTH', 'CUSTOM']);

function round2(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

function getLocalTodayStr() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

function addDaysYmd(ymd, delta) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

function resolveDateRange(query) {
  const today = getLocalTodayStr();
  const rawPreset =
    typeof query.preset === 'string' && query.preset.trim() !== ''
      ? query.preset.trim().toUpperCase()
      : '';
  const preset = VALID_PRESETS.has(rawPreset) ? rawPreset : query.fromDate || query.toDate ? 'CUSTOM' : 'TODAY';

  let fromDate = today;
  let toDate = today;

  if (preset === 'YESTERDAY') {
    fromDate = addDaysYmd(today, -1);
    toDate = fromDate;
  } else if (preset === 'LAST_7_DAYS') {
    fromDate = addDaysYmd(today, -6);
    toDate = today;
  } else if (preset === 'THIS_MONTH') {
    fromDate = `${today.slice(0, 8)}01`;
    toDate = today;
  } else if (preset === 'CUSTOM') {
    const qFrom = typeof query.fromDate === 'string' ? query.fromDate.trim() : '';
    const qTo = typeof query.toDate === 'string' ? query.toDate.trim() : '';
    if ((qFrom && !DATE_PATTERN.test(qFrom)) || (qTo && !DATE_PATTERN.test(qTo))) {
      return { error: 'fromDate and toDate must be in YYYY-MM-DD format' };
    }
    fromDate = qFrom || qTo || today;
    toDate = qTo || qFrom || today;
    if (fromDate > toDate) {
      [fromDate, toDate] = [toDate, fromDate];
    }
  }

  return {
    preset,
    fromDate,
    toDate,
    startSql: `${fromDate} 00:00:00`,
    endExclusiveSql: `${addDaysYmd(toDate, 1)} 00:00:00`,
  };
}

function buildTrendWindow(fromDate, toDate) {
  const min7Start = addDaysYmd(toDate, -6);
  const max30Start = addDaysYmd(toDate, -29);
  let trendStart = fromDate < min7Start ? fromDate : min7Start;
  if (trendStart < max30Start) {
    trendStart = max30Start;
  }
  return {
    trendStart,
    trendEnd: toDate,
    trendStartSql: `${trendStart} 00:00:00`,
    trendEndExclusiveSql: `${addDaysYmd(toDate, 1)} 00:00:00`,
  };
}

function escapeCsvCell(value) {
  if (value === null || value === undefined) return '""';
  return `"${String(value).replace(/"/g, '""')}"`;
}

router.get('/analytics/profit-roi', async (req, res) => {
  const range = resolveDateRange(req.query);
  if (range.error) {
    return res.status(400).json({ status: 'ERROR', message: range.error });
  }

  const { preset, fromDate, toDate, startSql, endExclusiveSql } = range;
  const { trendStart, trendEnd, trendStartSql, trendEndExclusiveSql } = buildTrendWindow(
    fromDate,
    toDate
  );

  try {
    const [summaryRows] = await pool.execute(
      `SELECT
         COUNT(*) AS total_txns,
         COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN 1 ELSE 0 END), 0) AS success_count,
         COALESCE(SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END), 0) AS failed_count,
         COALESCE(SUM(CASE WHEN status IN ('PENDING', 'ACCEPTED') THEN 1 ELSE 0 END), 0) AS pending_count,
         COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN amount ELSE 0 END), 0) AS total_turnover,
         COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN vendor_margin_amount ELSE 0 END), 0) AS total_vendor_margin,
         COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN retailer_comm_amount ELSE 0 END), 0) AS total_retailer_commission,
         COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN net_profit_amount ELSE 0 END), 0) AS net_profit,
         COALESCE(SUM(CASE WHEN status IN ('PENDING', 'ACCEPTED') THEN amount ELSE 0 END), 0) AS pending_volume
       FROM transactions
       WHERE created_at >= ? AND created_at < ?`,
      [startSql, endExclusiveSql]
    );

    const s = summaryRows[0] || {};
    const totalTxns = Number(s.total_txns || 0);
    const successCount = Number(s.success_count || 0);
    const failedCount = Number(s.failed_count || 0);
    const pendingCount = Number(s.pending_count || 0);
    const totalTurnover = round2(s.total_turnover);
    const totalVendorMargin = round2(s.total_vendor_margin);
    const totalRetailerCommission = round2(s.total_retailer_commission);
    const netProfit = round2(s.net_profit);
    const pendingVolume = round2(s.pending_volume);

    const summary = {
      total_turnover: totalTurnover,
      total_txns: totalTxns,
      success_count: successCount,
      failed_count: failedCount,
      pending_count: pendingCount,
      total_vendor_margin: totalVendorMargin,
      total_retailer_commission: totalRetailerCommission,
      net_profit: netProfit,
      net_margin_percent: totalTurnover > 0 ? round2((netProfit / totalTurnover) * 100) : 0,
      success_rate_percent: totalTxns > 0 ? round2((successCount / totalTxns) * 100) : 0,
      pending_volume: pendingVolume,
    };

    const [opRows] = await pool.execute(
      `SELECT
         operator,
         COUNT(*) AS total_count,
         COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN 1 ELSE 0 END), 0) AS txn_count,
         COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN amount ELSE 0 END), 0) AS turnover,
         COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN vendor_margin_amount ELSE 0 END), 0) AS vendor_margin,
         COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN retailer_comm_amount ELSE 0 END), 0) AS retailer_comm,
         COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN net_profit_amount ELSE 0 END), 0) AS net_profit
       FROM transactions
       WHERE created_at >= ? AND created_at < ?
       GROUP BY operator
       ORDER BY turnover DESC, total_count DESC`,
      [startSql, endExclusiveSql]
    );

    const operators = opRows.map((r) => {
      const turnover = round2(r.turnover);
      const opNetProfit = round2(r.net_profit);
      const txnCount = Number(r.txn_count || 0);
      const totalCount = Number(r.total_count || 0);
      return {
        operator: r.operator,
        txn_count: txnCount,
        total_count: totalCount,
        turnover,
        vendor_margin: round2(r.vendor_margin),
        retailer_comm: round2(r.retailer_comm),
        net_profit: opNetProfit,
        margin_percent: turnover > 0 ? round2((opNetProfit / turnover) * 100) : 0,
        success_rate: totalCount > 0 ? round2((txnCount / totalCount) * 100) : 0,
      };
    });

    const [vendorRows] = await pool.execute(
      `SELECT
         t.vendor_id,
         COALESCE(v.name, 'Unassigned') AS vendor_name,
         COUNT(*) AS total_count,
         COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN 1 ELSE 0 END), 0) AS txn_count,
         COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN t.amount ELSE 0 END), 0) AS turnover,
         COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN t.vendor_margin_amount ELSE 0 END), 0) AS vendor_margin,
         COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN t.retailer_comm_amount ELSE 0 END), 0) AS retailer_comm,
         COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN t.net_profit_amount ELSE 0 END), 0) AS net_profit
       FROM transactions t
       LEFT JOIN vendors v ON v.id = t.vendor_id
       WHERE t.created_at >= ? AND t.created_at < ?
       GROUP BY t.vendor_id, COALESCE(v.name, 'Unassigned')
       ORDER BY turnover DESC, total_count DESC`,
      [startSql, endExclusiveSql]
    );

    const vendors = vendorRows.map((r) => {
      const turnover = round2(r.turnover);
      const vNetProfit = round2(r.net_profit);
      const txnCount = Number(r.txn_count || 0);
      const totalCount = Number(r.total_count || 0);
      return {
        vendor_id: r.vendor_id,
        vendor_name: r.vendor_name,
        txn_count: txnCount,
        total_count: totalCount,
        turnover,
        vendor_margin: round2(r.vendor_margin),
        retailer_comm: round2(r.retailer_comm),
        net_profit: vNetProfit,
        margin_percent: turnover > 0 ? round2((vNetProfit / turnover) * 100) : 0,
        success_rate: totalCount > 0 ? round2((txnCount / totalCount) * 100) : 0,
      };
    });

    const [retailerRows] = await pool.execute(
      `SELECT
         t.user_id,
         u.name AS user_name,
         u.email AS user_email,
         COUNT(*) AS total_count,
         COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN 1 ELSE 0 END), 0) AS txn_count,
         COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN t.amount ELSE 0 END), 0) AS turnover,
         COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN t.retailer_comm_amount ELSE 0 END), 0) AS retailer_comm,
         COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN t.net_profit_amount ELSE 0 END), 0) AS net_profit
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       WHERE t.created_at >= ? AND t.created_at < ?
       GROUP BY t.user_id, u.name, u.email
       ORDER BY turnover DESC, net_profit DESC
       LIMIT 10`,
      [startSql, endExclusiveSql]
    );

    const top_retailers = retailerRows.map((r) => ({
      user_id: r.user_id,
      user_name: r.user_name,
      user_email: r.user_email,
      txn_count: Number(r.txn_count || 0),
      total_count: Number(r.total_count || 0),
      turnover: round2(r.turnover),
      retailer_comm: round2(r.retailer_comm),
      net_profit: round2(r.net_profit),
    }));

    const [trendRows] = await pool.execute(
      `SELECT
         DATE_FORMAT(created_at, '%Y-%m-%d') AS day_date,
         COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN amount ELSE 0 END), 0) AS turnover,
         COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN vendor_margin_amount ELSE 0 END), 0) AS vendor_margin,
         COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN retailer_comm_amount ELSE 0 END), 0) AS retailer_comm,
         COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN net_profit_amount ELSE 0 END), 0) AS net_profit
       FROM transactions
       WHERE created_at >= ? AND created_at < ?
       GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d')
       ORDER BY day_date ASC`,
      [trendStartSql, trendEndExclusiveSql]
    );

    const trendMap = new Map(
      trendRows.map((r) => [
        r.day_date,
        {
          date: r.day_date,
          turnover: round2(r.turnover),
          vendor_margin: round2(r.vendor_margin),
          retailer_comm: round2(r.retailer_comm),
          net_profit: round2(r.net_profit),
        },
      ])
    );

    const daily_trend = [];
    let cursor = trendStart;
    while (cursor <= trendEnd) {
      daily_trend.push(
        trendMap.get(cursor) || {
          date: cursor,
          turnover: 0,
          vendor_margin: 0,
          retailer_comm: 0,
          net_profit: 0,
        }
      );
      cursor = addDaysYmd(cursor, 1);
    }

    if (String(req.query.export || '').toLowerCase() === 'csv') {
      const lines = [
        ['Profit & ROI Report', `${fromDate} to ${toDate}`, `Preset: ${preset}`].map(escapeCsvCell).join(','),
        '',
        ['Summary Metric', 'Value'].map(escapeCsvCell).join(','),
        ['Total Turnover (SUCCESS)', summary.total_turnover.toFixed(2)].map(escapeCsvCell).join(','),
        ['Vendor Margin Earned', summary.total_vendor_margin.toFixed(2)].map(escapeCsvCell).join(','),
        ['Retailer Commission Paid', summary.total_retailer_commission.toFixed(2)].map(escapeCsvCell).join(','),
        ['Net Profit', summary.net_profit.toFixed(2)].map(escapeCsvCell).join(','),
        ['Net Margin %', summary.net_margin_percent.toFixed(2)].map(escapeCsvCell).join(','),
        ['Success Rate %', summary.success_rate_percent.toFixed(2)].map(escapeCsvCell).join(','),
        ['Pending Volume', summary.pending_volume.toFixed(2)].map(escapeCsvCell).join(','),
        '',
        ['Operator', 'Success Txns', 'Turnover', 'Vendor Margin', 'Retailer Comm', 'Net Profit', 'Margin %']
          .map(escapeCsvCell)
          .join(','),
        ...operators.map((o) =>
          [
            o.operator,
            o.txn_count,
            o.turnover.toFixed(2),
            o.vendor_margin.toFixed(2),
            o.retailer_comm.toFixed(2),
            o.net_profit.toFixed(2),
            o.margin_percent.toFixed(2),
          ]
            .map(escapeCsvCell)
            .join(',')
        ),
        '',
        ['Vendor', 'Success Txns', 'Turnover', 'Vendor Margin', 'Net Profit', 'Success Rate %']
          .map(escapeCsvCell)
          .join(','),
        ...vendors.map((v) =>
          [
            v.vendor_name,
            v.txn_count,
            v.turnover.toFixed(2),
            v.vendor_margin.toFixed(2),
            v.net_profit.toFixed(2),
            v.success_rate.toFixed(2),
          ]
            .map(escapeCsvCell)
            .join(',')
        ),
        '',
        ['Top Retailer', 'Email', 'Success Txns', 'Turnover', 'Retailer Comm', 'Net Profit']
          .map(escapeCsvCell)
          .join(','),
        ...top_retailers.map((u) =>
          [
            u.user_name,
            u.user_email || '',
            u.txn_count,
            u.turnover.toFixed(2),
            u.retailer_comm.toFixed(2),
            u.net_profit.toFixed(2),
          ]
            .map(escapeCsvCell)
            .join(',')
        ),
      ];

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="profit-roi-${fromDate}-to-${toDate}.csv"`
      );
      return res.status(200).send(lines.join('\r\n'));
    }

    return res.status(200).json({
      status: 'OK',
      preset,
      fromDate,
      toDate,
      summary,
      operators,
      vendors,
      top_retailers,
      daily_trend,
    });
  } catch (err) {
    console.error('Profit & ROI analytics error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.get('/analytics/company-balance', async (req, res) => {
  try {
    const [[userAggRows], [vendorRows]] = await Promise.all([
      pool.execute(
        `SELECT
           COUNT(CASE WHEN role = 'RETAILER' THEN 1 END) AS retailer_count,
           COALESCE(SUM(CASE WHEN role = 'RETAILER' THEN wallet_balance ELSE 0 END), 0) AS total_retailer_wallet,
           COALESCE(SUM(CASE WHEN role = 'RETAILER' AND wallet_balance > 0 THEN wallet_balance ELSE 0 END), 0) AS positive_retailer_wallet,
           COALESCE(SUM(CASE WHEN role = 'RETAILER' AND wallet_balance < 0 THEN ABS(wallet_balance) ELSE 0 END), 0) AS total_credit_dues,
           COALESCE(SUM(CASE WHEN role = 'ADMIN' THEN wallet_balance ELSE 0 END), 0) AS admin_wallet_balance
         FROM users`
      ),
      pool.execute(
        `SELECT v.id, v.name, v.api_url, v.priority, v.is_active, v.vendor_balance,
                COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN t.amount ELSE 0 END), 0) AS total_turnover,
                COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN t.vendor_margin_amount ELSE 0 END), 0) AS total_vendor_margin
         FROM vendors v
         LEFT JOIN transactions t ON t.vendor_id = v.id
         GROUP BY v.id, v.name, v.api_url, v.priority, v.is_active, v.vendor_balance
         ORDER BY v.priority ASC, v.id ASC`
      ),
    ]);

    const u = userAggRows[0] || {};
    const vendors = vendorRows.map((v) => ({
      id: v.id,
      name: v.name,
      api_url: v.api_url,
      priority: Number(v.priority),
      is_active: Boolean(v.is_active),
      vendor_balance: round2(v.vendor_balance),
      total_turnover: round2(v.total_turnover),
      total_vendor_margin: round2(v.total_vendor_margin),
    }));

    const totalActiveVendorBalance = round2(
      vendors
        .filter((v) => v.is_active)
        .reduce((sum, v) => sum + Number(v.vendor_balance || 0), 0)
    );
    const totalRetailerWallet = round2(u.total_retailer_wallet);
    const positiveRetailerWallet = round2(u.positive_retailer_wallet);
    const totalCreditDues = round2(u.total_credit_dues);
    const adminWalletBalance = round2(u.admin_wallet_balance);
    const netCompanyFloat = round2(totalActiveVendorBalance + totalCreditDues - positiveRetailerWallet);

    return res.status(200).json({
      status: 'OK',
      summary: {
        retailer_count: Number(u.retailer_count || 0),
        total_retailer_wallet: totalRetailerWallet,
        positive_retailer_wallet: positiveRetailerWallet,
        total_credit_dues: totalCreditDues,
        admin_wallet_balance: adminWalletBalance,
        total_active_vendor_balance: totalActiveVendorBalance,
        net_company_float: netCompanyFloat,
      },
      vendors,
    });
  } catch (err) {
    console.error('Company balance error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.put('/analytics/vendor-balance/:vendorId', async (req, res) => {
  const vendorId = Number(req.params.vendorId);
  const balance = round2(req.body?.vendor_balance);

  if (!Number.isInteger(vendorId) || vendorId <= 0 || !Number.isFinite(balance)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid vendorId and numeric vendor_balance are required',
    });
  }

  try {
    const [result] = await pool.execute('UPDATE vendors SET vendor_balance = ? WHERE id = ?', [
      balance,
      vendorId,
    ]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Vendor not found' });
    }
    return res.status(200).json({
      status: 'OK',
      vendor_id: vendorId,
      vendor_balance: balance,
    });
  } catch (err) {
    console.error('Update vendor balance error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/analytics/margin-diff', async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT vom.id, vom.vendor_id, v.name AS vendor_name, v.priority AS vendor_priority,
              v.is_active AS vendor_is_active,
              COALESCE(NULLIF(vom.operator_id, ''), vom.operator_code) AS operator_code,
              vom.circle_id, vom.min_amount, vom.max_amount,
              COALESCE(vom.vendor_margin, vom.vendor_margin_percent, 0) AS vendor_margin_percent,
              COALESCE(vom.is_active, vom.is_enabled, 1) AS is_enabled,
              COALESCE(om.commission_percent, 0) AS user_margin_percent
       FROM vendor_operator_margins vom
       JOIN vendors v ON v.id = vom.vendor_id
       LEFT JOIN operator_margins om ON om.operator_code = COALESCE(NULLIF(vom.operator_id, ''), vom.operator_code)
       WHERE COALESCE(v.is_deleted, 0) = 0
       ORDER BY (COALESCE(vom.vendor_margin, vom.vendor_margin_percent, 0) - COALESCE(om.commission_percent, 0)) ASC,
                COALESCE(NULLIF(vom.operator_id, ''), vom.operator_code) ASC, v.priority ASC`
    );

    const diffs = rows.map((r) => {
      const vendorPct = round2(r.vendor_margin_percent);
      const userPct = round2(r.user_margin_percent);
      const diffPct = round2(vendorPct - userPct);
      return {
        id: r.id,
        vendor_id: r.vendor_id,
        vendor_name: r.vendor_name,
        vendor_priority: Number(r.vendor_priority),
        vendor_is_active: Boolean(r.vendor_is_active),
        operator_code: r.operator_code,
        vendor_margin_percent: vendorPct,
        user_margin_percent: userPct,
        diff_percent: diffPct,
        is_loss_or_zero: diffPct <= 0,
        is_enabled: Boolean(r.is_enabled),
      };
    });

    const alertCount = diffs.filter((d) => d.is_loss_or_zero).length;

    return res.status(200).json({
      status: 'OK',
      alert_count: alertCount,
      diffs,
    });
  } catch (err) {
    console.error('Margin diff error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

module.exports = router;
