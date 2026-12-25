const axios = require('axios');
const pool = require('../config/db');

function round2(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function getTodayIstDate() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function getRangeStartSql(rangeKey) {
  const today = getTodayIstDate();
  let daysBack = 0;
  if (rangeKey === '7d') daysBack = 6;
  else if (rangeKey === '30d') daysBack = 29;

  if (daysBack === 0) return `${today} 00:00:00`;
  const [y, m, d] = today.split('-').map(Number);
  return `${new Date(Date.UTC(y, m - 1, d - daysBack)).toISOString().slice(0, 10)} 00:00:00`;
}

/**
 * Execute all 6 deterministic SQL anomaly rules against live MySQL data.
 * Never fabricates or delegates numeric calculations to an LLM.
 */
async function runSqlAuditChecks(rangeKey = 'today') {
  const normalizedRange = ['today', '7d', '30d'].includes(rangeKey) ? rangeKey : 'today';
  const startDt = getRangeStartSql(normalizedRange);

  const [
    [dupRechargeRows],
    [dupUtrFundRows],
    [dupCrossUtrRows],
    [repeatedLoadRows],
    [stuckPendingRows],
    [missingRefundRows],
    [doubleRefundRows],
    [ledgerMismatchRows],
    [negativeMarginRows],
    [reviewRows],
    [overviewRows],
    [vendorStatsRows],
  ] = await Promise.all([
    // 1. Duplicate Recharge Alerts: same mobile + amount within 5 minutes
    pool.execute(
      `SELECT t2.id, t2.txn_id, t2.our_txn_id, t2.user_id, u.name AS retailer_name,
              t2.mobile, t2.operator, t2.amount, t2.status, t2.created_at,
              t1.txn_id AS prev_txn_id, t1.status AS prev_status,
              TIMESTAMPDIFF(SECOND, t1.created_at, t2.created_at) AS gap_seconds
       FROM transactions t2
       JOIN transactions t1
         ON t1.mobile = t2.mobile
        AND t1.amount = t2.amount
        AND t1.id < t2.id
        AND TIMESTAMPDIFF(SECOND, t1.created_at, t2.created_at) BETWEEN 0 AND 300
       JOIN users u ON u.id = t2.user_id
       WHERE t2.created_at >= ?
       ORDER BY t2.created_at DESC
       LIMIT 100`,
      [startDt]
    ),
    // 2a. Duplicate UTR within fund_requests
    pool
      .execute(
        `SELECT utr_number, COUNT(*) AS cnt, MAX(amount) AS amount, MAX(created_at) AS created_at,
                GROUP_CONCAT(DISTINCT user_id) AS user_ids
         FROM fund_requests
         WHERE created_at >= ?
         GROUP BY utr_number
         HAVING COUNT(*) > 1
         LIMIT 50`,
        [startDt]
      )
      .catch(() => [[]]),
    // 2b. UTR appearing in both fund_requests and van_transactions
    pool
      .execute(
        `SELECT f.id AS fund_id, f.user_id, u.name AS retailer_name, f.utr_number, f.amount,
                f.status, f.created_at
         FROM fund_requests f
         JOIN van_transactions v ON v.utr = f.utr_number
         JOIN users u ON u.id = f.user_id
         WHERE f.created_at >= ?
         LIMIT 50`,
        [startDt]
      )
      .catch(() => [[]]),
    // 2c. Repeated identical load requests from same retailer within 30 mins
    pool
      .execute(
        `SELECT f2.id, f2.user_id, u.name AS retailer_name, f2.amount, f2.utr_number,
                f2.payment_mode, f2.status, f2.created_at, f1.id AS prev_id,
                TIMESTAMPDIFF(MINUTE, f1.created_at, f2.created_at) AS gap_minutes
         FROM fund_requests f2
         JOIN fund_requests f1
           ON f1.user_id = f2.user_id
          AND f1.amount = f2.amount
          AND f1.id < f2.id
          AND TIMESTAMPDIFF(SECOND, f1.created_at, f2.created_at) BETWEEN 0 AND 1800
         JOIN users u ON u.id = f2.user_id
         WHERE f2.created_at >= ?
         ORDER BY f2.created_at DESC
         LIMIT 50`,
        [startDt]
      )
      .catch(() => [[]]),
    // 3. Stuck Pending Recharges (> 10 minutes)
    pool.execute(
      `SELECT t.id, t.txn_id, t.our_txn_id, t.user_id, u.name AS retailer_name,
              t.vendor_id, v.name AS vendor_name, t.mobile, t.operator, t.amount, t.status,
              t.manual_review_required, COALESCE(t.req_time, t.created_at) AS req_time,
              TIMESTAMPDIFF(MINUTE, COALESCE(t.req_time, t.created_at), NOW()) AS age_minutes
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN vendors v ON v.id = t.vendor_id
       WHERE t.status IN ('PENDING', 'ACCEPTED')
         AND COALESCE(t.req_time, t.created_at) <= DATE_SUB(NOW(), INTERVAL 10 MINUTE)
         AND COALESCE(t.req_time, t.created_at) >= ?
       ORDER BY age_minutes DESC
       LIMIT 100`,
      [startDt]
    ),
    // 4a. Missing refunds: FAILED debited txns with 0 REFUND ledger entries
    pool.execute(
      `SELECT t.id, t.txn_id, t.our_txn_id, t.user_id, u.name AS retailer_name,
              t.mobile, t.operator, t.amount, t.created_at
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       WHERE t.status = 'FAILED'
         AND t.created_at >= ?
         AND EXISTS (
           SELECT 1 FROM wallet_ledger d
           WHERE d.txn_id = t.txn_id AND d.type = 'DEBIT'
         )
         AND NOT EXISTS (
           SELECT 1 FROM wallet_ledger r
           WHERE r.txn_id = t.txn_id AND (r.type = 'REFUND' OR r.txn_type = 'RECHARGE_REFUND')
         )
       ORDER BY t.created_at DESC
       LIMIT 100`,
      [startDt]
    ),
    // 4b. Double refunds: txn_id with > 1 REFUND ledger entry
    pool.execute(
      `SELECT wl.txn_id, COUNT(*) AS refund_count, SUM(wl.amount) AS total_refunded,
              MAX(wl.user_id) AS user_id, MAX(u.name) AS retailer_name,
              MAX(wl.created_at) AS created_at
       FROM wallet_ledger wl
       JOIN users u ON u.id = wl.user_id
       WHERE wl.txn_id IS NOT NULL
         AND (wl.type = 'REFUND' OR wl.txn_type = 'RECHARGE_REFUND')
         AND wl.created_at >= ?
       GROUP BY wl.txn_id
       HAVING COUNT(*) > 1
       LIMIT 50`,
      [startDt]
    ),
    // 5. Wallet Ledger Mismatch across all retailers
    pool.execute(
      `SELECT u.id AS user_id, u.name AS retailer_name, u.wallet_balance,
              COALESCE(
                (SELECT wl2.closing_balance
                 FROM wallet_ledger wl2
                 WHERE wl2.user_id = u.id
                 ORDER BY wl2.id DESC
                 LIMIT 1),
                u.wallet_balance
              ) AS last_ledger_closing,
              (SELECT wl1.opening_balance
               FROM wallet_ledger wl1
               WHERE wl1.user_id = u.id
               ORDER BY wl1.id ASC
               LIMIT 1) AS first_opening,
              COALESCE(SUM(CASE
                WHEN wl.type IN ('CREDIT', 'REFUND', 'COMMISSION') THEN wl.amount
                WHEN wl.type IN ('DEBIT', 'RE_DEBIT') THEN -wl.amount
                ELSE 0
              END), 0) AS net_ledger_delta,
              COUNT(wl.id) AS ledger_count,
              MAX(wl.created_at) AS last_ledger_at
       FROM users u
       LEFT JOIN wallet_ledger wl ON wl.user_id = u.id
       WHERE u.role = 'RETAILER'
       GROUP BY u.id, u.name, u.wallet_balance`
    ),
    // 6. Negative Margin / Vendor Loss: SUCCESS where retailer_comm > vendor_comm
    pool.execute(
      `SELECT t.id, t.txn_id, t.our_txn_id, t.user_id, u.name AS retailer_name,
              t.vendor_id, v.name AS vendor_name, t.mobile, t.operator, t.amount, t.created_at,
              COALESCE(NULLIF(t.user_comm, 0), t.retailer_comm_amount, 0) AS retailer_comm,
              COALESCE(NULLIF(t.vendor_comm, 0), t.vendor_margin_amount, 0) AS vendor_comm
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN vendors v ON v.id = t.vendor_id
       WHERE t.status = 'SUCCESS'
         AND t.created_at >= ?
         AND COALESCE(NULLIF(t.user_comm, 0), t.retailer_comm_amount, 0) >
             COALESCE(NULLIF(t.vendor_comm, 0), t.vendor_margin_amount, 0)
       ORDER BY t.created_at DESC
       LIMIT 100`,
      [startDt]
    ),
    pool.execute(
      'SELECT alert_key, reviewed_by, reviewed_note, reviewed_at FROM ai_audit_reviews'
    ),
    pool.execute(
      `SELECT COUNT(*) AS total_txns,
              SUM(CASE WHEN status = 'SUCCESS' THEN 1 ELSE 0 END) AS success_count,
              SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) AS failed_count,
              SUM(CASE WHEN status IN ('PENDING', 'ACCEPTED') THEN 1 ELSE 0 END) AS pending_count,
              COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN amount ELSE 0 END), 0) AS success_volume
       FROM transactions
       WHERE created_at >= ?`,
      [startDt]
    ),
    pool.execute(
      `SELECT COALESCE(v.name, 'Unassigned') AS vendor_name,
              COUNT(*) AS total_txns,
              SUM(CASE WHEN t.status = 'SUCCESS' THEN 1 ELSE 0 END) AS success_count,
              SUM(CASE WHEN t.status = 'FAILED' THEN 1 ELSE 0 END) AS failed_count,
              SUM(CASE WHEN t.status IN ('PENDING', 'ACCEPTED') THEN 1 ELSE 0 END) AS pending_count
       FROM transactions t
       LEFT JOIN vendors v ON v.id = t.vendor_id
       WHERE t.created_at >= ?
       GROUP BY COALESCE(v.name, 'Unassigned')
       ORDER BY total_txns DESC`,
      [startDt]
    ),
  ]);

  const reviewMap = new Map(reviewRows.map((r) => [r.alert_key, r]));
  const alerts = [];

  function pushAlert(item) {
    const rev = reviewMap.get(item.alert_key);
    alerts.push({
      ...item,
      reviewed: Boolean(rev),
      reviewed_note: rev?.reviewed_note || null,
      reviewed_at: rev?.reviewed_at || null,
    });
  }

  for (const r of dupRechargeRows) {
    pushAlert({
      alert_key: `DUP_RC:${r.txn_id}`,
      alert_type: 'DUPLICATE_RECHARGE',
      severity: 'HIGH',
      retailer_id: r.user_id,
      retailer_name: r.retailer_name,
      reference_id: r.our_txn_id || r.txn_id,
      txn_id: r.txn_id,
      amount: round2(r.amount),
      reason: `Duplicate ${r.operator} recharge to ${r.mobile} within ${r.gap_seconds}s (prev: ${r.prev_txn_id} [${r.prev_status}], current: ${r.status}).`,
      created_at: r.created_at,
    });
  }

  for (const r of dupUtrFundRows) {
    pushAlert({
      alert_key: `DUP_UTR:${r.utr_number}`,
      alert_type: 'DUPLICATE_WALLET_LOAD',
      severity: 'HIGH',
      retailer_id: null,
      retailer_name: `User(s) #${r.user_ids}`,
      reference_id: r.utr_number,
      txn_id: null,
      amount: round2(r.amount),
      reason: `Duplicate UTR ${r.utr_number} submitted ${r.cnt} times in fund_requests.`,
      created_at: r.created_at,
    });
  }

  for (const r of dupCrossUtrRows) {
    pushAlert({
      alert_key: `CROSS_UTR:${r.utr_number}`,
      alert_type: 'DUPLICATE_WALLET_LOAD',
      severity: 'HIGH',
      retailer_id: r.user_id,
      retailer_name: r.retailer_name,
      reference_id: r.utr_number,
      txn_id: null,
      amount: round2(r.amount),
      reason: `Suspicious cross-channel UTR ${r.utr_number} exists in both VAN auto-load and manual fund request #${r.fund_id} (${r.status}).`,
      created_at: r.created_at,
    });
  }

  for (const r of repeatedLoadRows) {
    pushAlert({
      alert_key: `DUP_LOAD:${r.id}`,
      alert_type: 'DUPLICATE_WALLET_LOAD',
      severity: 'MEDIUM',
      retailer_id: r.user_id,
      retailer_name: r.retailer_name,
      reference_id: r.utr_number || `FR-${r.id}`,
      txn_id: null,
      amount: round2(r.amount),
      reason: `Repeated identical ${formatRs(r.amount)} ${r.payment_mode} fund request within ${r.gap_minutes}m (prev #${r.prev_id}, status: ${r.status}).`,
      created_at: r.created_at,
    });
  }

  for (const r of stuckPendingRows) {
    const ageMins = Number(r.age_minutes || 0);
    pushAlert({
      alert_key: `STUCK_PENDING:${r.txn_id}`,
      alert_type: 'STUCK_PENDING',
      severity: ageMins >= 60 || Number(r.manual_review_required) === 1 ? 'HIGH' : 'MEDIUM',
      retailer_id: r.user_id,
      retailer_name: r.retailer_name,
      reference_id: r.our_txn_id || r.txn_id,
      txn_id: r.txn_id,
      amount: round2(r.amount),
      reason: `${r.operator} recharge to ${r.mobile} stuck in ${r.status} for ${ageMins} min(s) via ${r.vendor_name || 'Unassigned'}.`,
      created_at: r.req_time,
    });
  }

  for (const r of missingRefundRows) {
    pushAlert({
      alert_key: `MISSING_REFUND:${r.txn_id}`,
      alert_type: 'MISSING_REFUND',
      severity: 'HIGH',
      retailer_id: r.user_id,
      retailer_name: r.retailer_name,
      reference_id: r.our_txn_id || r.txn_id,
      txn_id: r.txn_id,
      amount: round2(r.amount),
      reason: `FAILED & debited ${r.operator} txn (${r.mobile}) has no matching REFUND entry in wallet_ledger.`,
      created_at: r.created_at,
    });
  }

  for (const r of doubleRefundRows) {
    pushAlert({
      alert_key: `DOUBLE_REFUND:${r.txn_id}`,
      alert_type: 'DOUBLE_REFUND',
      severity: 'HIGH',
      retailer_id: r.user_id,
      retailer_name: r.retailer_name,
      reference_id: r.txn_id,
      txn_id: r.txn_id,
      amount: round2(r.total_refunded),
      reason: `Txn ${r.txn_id} has ${r.refund_count} REFUND ledger entries totaling ${formatRs(r.total_refunded)}.`,
      created_at: r.created_at,
    });
  }

  for (const r of ledgerMismatchRows) {
    if (Number(r.ledger_count || 0) === 0) continue;
    const actualBal = round2(r.wallet_balance);
    const calculatedFromEntries = round2(Number(r.first_opening || 0) + Number(r.net_ledger_delta || 0));
    const lastClosing = round2(r.last_ledger_closing);
    const diffCalc = round2(actualBal - calculatedFromEntries);
    const diffClosing = round2(actualBal - lastClosing);

    if (Math.abs(diffCalc) > 0.05 || Math.abs(diffClosing) > 0.05) {
      pushAlert({
        alert_key: `LEDGER_MISMATCH:USER_${r.user_id}`,
        alert_type: 'LEDGER_MISMATCH',
        severity: 'HIGH',
        retailer_id: r.user_id,
        retailer_name: r.retailer_name,
        reference_id: `USER-${r.user_id}`,
        txn_id: null,
        amount: Math.abs(diffCalc) >= Math.abs(diffClosing) ? Math.abs(diffCalc) : Math.abs(diffClosing),
        reason: `Wallet balance ${formatRs(actualBal)} differs from calculated ledger ${formatRs(calculatedFromEntries)} (last closing: ${formatRs(lastClosing)}).`,
        created_at: r.last_ledger_at || new Date().toISOString(),
      });
    }
  }

  for (const r of negativeMarginRows) {
    const retComm = round2(r.retailer_comm);
    const venComm = round2(r.vendor_comm);
    const loss = round2(retComm - venComm);
    pushAlert({
      alert_key: `NEG_MARGIN:${r.txn_id}`,
      alert_type: 'NEGATIVE_MARGIN',
      severity: loss >= 10 ? 'HIGH' : 'MEDIUM',
      retailer_id: r.user_id,
      retailer_name: r.retailer_name,
      reference_id: r.our_txn_id || r.txn_id,
      txn_id: r.txn_id,
      amount: round2(r.amount),
      reason: `Margin loss of ${formatRs(loss)}: retailer comm ${formatRs(retComm)} > vendor comm ${formatRs(venComm)} (${r.operator} via ${r.vendor_name || 'Vendor'}).`,
      created_at: r.created_at,
    });
  }

  const severityWeight = { HIGH: 0, MEDIUM: 1, LOW: 2 };
  alerts.sort((a, b) => {
    if (a.reviewed !== b.reviewed) return a.reviewed ? 1 : -1;
    const sw = (severityWeight[a.severity] ?? 9) - (severityWeight[b.severity] ?? 9);
    if (sw !== 0) return sw;
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });

  const openAlerts = alerts.filter((a) => !a.reviewed);
  const stats = {
    total_alerts: alerts.length,
    open_alerts: openAlerts.length,
    reviewed_alerts: alerts.length - openAlerts.length,
    high_risk_open: openAlerts.filter((a) => a.severity === 'HIGH').length,
    medium_risk_open: openAlerts.filter((a) => a.severity === 'MEDIUM').length,
    low_risk_open: openAlerts.filter((a) => a.severity === 'LOW').length,
    by_type: {
      DUPLICATE_RECHARGE: openAlerts.filter((a) => a.alert_type === 'DUPLICATE_RECHARGE').length,
      DUPLICATE_WALLET_LOAD: openAlerts.filter((a) => a.alert_type === 'DUPLICATE_WALLET_LOAD').length,
      STUCK_PENDING: openAlerts.filter((a) => a.alert_type === 'STUCK_PENDING').length,
      MISSING_REFUND: openAlerts.filter((a) => a.alert_type === 'MISSING_REFUND').length,
      DOUBLE_REFUND: openAlerts.filter((a) => a.alert_type === 'DOUBLE_REFUND').length,
      LEDGER_MISMATCH: openAlerts.filter((a) => a.alert_type === 'LEDGER_MISMATCH').length,
      NEGATIVE_MARGIN: openAlerts.filter((a) => a.alert_type === 'NEGATIVE_MARGIN').length,
    },
  };

  const ov = overviewRows[0] || {};
  const totalTxns = Number(ov.total_txns || 0);
  const successCount = Number(ov.success_count || 0);
  const failedCount = Number(ov.failed_count || 0);
  const pendingCount = Number(ov.pending_count || 0);

  const platformMetrics = {
    total_txns: totalTxns,
    success_count: successCount,
    failed_count: failedCount,
    pending_count: pendingCount,
    success_volume: round2(ov.success_volume),
    failure_rate_percent: totalTxns > 0 ? round2((failedCount / totalTxns) * 100) : 0,
    vendors: vendorStatsRows.map((v) => ({
      vendor_name: v.vendor_name,
      total_txns: Number(v.total_txns || 0),
      success_count: Number(v.success_count || 0),
      failed_count: Number(v.failed_count || 0),
      pending_count: Number(v.pending_count || 0),
      failure_rate_percent:
        Number(v.total_txns || 0) > 0
          ? round2((Number(v.failed_count || 0) / Number(v.total_txns || 0)) * 100)
          : 0,
    })),
  };

  return {
    range: normalizedRange,
    stats,
    platformMetrics,
    alerts,
  };
}

function formatRs(val) {
  return `₹${round2(val).toFixed(2)}`;
}

function buildRuleBasedBriefing({ range, stats, platformMetrics }) {
  const label = range === 'today' ? 'Today' : range === '7d' ? 'Last 7 Days' : 'Last 30 Days';
  if (stats.open_alerts === 0) {
    return `${label}: All clear! ${platformMetrics.total_txns} recharge(s) processed (${formatRs(
      platformMetrics.success_volume
    )} success volume, ${platformMetrics.failure_rate_percent}% failure rate). Zero duplicate payments, missing refunds, stuck pendings, or ledger mismatches detected.`;
  }

  const highlights = [];
  if (stats.by_type.MISSING_REFUND > 0 || stats.by_type.DOUBLE_REFUND > 0) {
    highlights.push(
      `${stats.by_type.MISSING_REFUND} missing refund(s) and ${stats.by_type.DOUBLE_REFUND} double refund(s)`
    );
  }
  if (stats.by_type.LEDGER_MISMATCH > 0) {
    highlights.push(`${stats.by_type.LEDGER_MISMATCH} wallet ledger mismatch(es)`);
  }
  if (stats.by_type.DUPLICATE_RECHARGE > 0 || stats.by_type.DUPLICATE_WALLET_LOAD > 0) {
    highlights.push(
      `${stats.by_type.DUPLICATE_RECHARGE} duplicate recharge(s) & ${stats.by_type.DUPLICATE_WALLET_LOAD} duplicate wallet load(s)`
    );
  }
  if (stats.by_type.STUCK_PENDING > 0) {
    highlights.push(`${stats.by_type.STUCK_PENDING} stuck PENDING txn(s) > 10m`);
  }
  if (stats.by_type.NEGATIVE_MARGIN > 0) {
    highlights.push(`${stats.by_type.NEGATIVE_MARGIN} negative-margin txn(s)`);
  }

  return `${label}: ${stats.high_risk_open} HIGH-risk and ${stats.medium_risk_open} MEDIUM-risk alert(s) need attention across ${platformMetrics.total_txns} txn(s) (${formatRs(
    platformMetrics.success_volume
  )} success volume). Priority checks: ${highlights.join('; ')}.`;
}

async function callConfiguredLlm(promptText) {
  const geminiKey = String(process.env.GEMINI_API_KEY || '').trim();
  const openaiKey = String(process.env.OPENAI_API_KEY || '').trim();

  if (geminiKey) {
    const resp = await axios.post(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(
        geminiKey
      )}`,
      {
        contents: [{ parts: [{ text: promptText }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 350 },
      },
      { timeout: 8000 }
    );
    const text = resp.data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (text) return { text: text.trim(), mode: 'gemini' };
  }

  if (openaiKey) {
    const resp = await axios.post(
      'https://api.openai.com/v1/chat/completions',
      {
        model: 'gpt-4o-mini',
        temperature: 0.2,
        max_tokens: 350,
        messages: [
          {
            role: 'system',
            content:
              'You are a strict read-only financial audit assistant. Use ONLY numbers and records provided in the JSON context. Never invent IDs, amounts, or counts.',
          },
          { role: 'user', content: promptText },
        ],
      },
      {
        headers: { Authorization: `Bearer ${openaiKey}` },
        timeout: 8000,
      }
    );
    const text = resp.data?.choices?.[0]?.message?.content;
    if (text) return { text: text.trim(), mode: 'openai' };
  }

  return null;
}

async function generateAuditBriefing(auditSnapshot) {
  const fallback = buildRuleBasedBriefing(auditSnapshot);
  const geminiKey = String(process.env.GEMINI_API_KEY || '').trim();
  const openaiKey = String(process.env.OPENAI_API_KEY || '').trim();
  if (!geminiKey && !openaiKey) {
    return { text: fallback, ai_mode: 'rule_engine' };
  }

  try {
    const conciseContext = {
      range: auditSnapshot.range,
      stats: auditSnapshot.stats,
      platformMetrics: auditSnapshot.platformMetrics,
      top_open_alerts: auditSnapshot.alerts.filter((a) => !a.reviewed).slice(0, 12),
    };
    const prompt = `Summarize the financial & anomaly status in 2-4 plain sentences based strictly on this JSON (do not invent any number):\n${JSON.stringify(
      conciseContext
    )}`;
    const llm = await callConfiguredLlm(prompt);
    if (llm?.text) {
      return { text: llm.text, ai_mode: llm.mode };
    }
  } catch (err) {
    console.warn('[AI-Audit] LLM briefing fallback:', err.message);
  }
  return { text: fallback, ai_mode: 'rule_engine' };
}

function buildRuleBasedQaAnswer(question, snapshot) {
  const q = String(question || '').toLowerCase();
  const { stats, platformMetrics, alerts } = snapshot;
  const open = alerts.filter((a) => !a.reviewed);

  if (q.includes('vendor') || q.includes('fail')) {
    if (platformMetrics.vendors.length === 0) {
      return `No transactions routed in this window (${snapshot.range}).`;
    }
    const lines = platformMetrics.vendors
      .slice(0, 5)
      .map(
        (v) =>
          `${v.vendor_name}: ${v.total_txns} txns (${v.success_count} success, ${v.failed_count} failed, ${v.pending_count} pending, failure rate ${v.failure_rate_percent}%)`
      );
    return `Overall failure rate (${snapshot.range}): ${platformMetrics.failure_rate_percent}% across ${platformMetrics.total_txns} txn(s).\nVendor breakdown:\n- ${lines.join(
      '\n- '
    )}`;
  }

  if (q.includes('ledger') || q.includes('mismatch') || q.includes('refund')) {
    const rel = open.filter((a) =>
      ['LEDGER_MISMATCH', 'MISSING_REFUND', 'DOUBLE_REFUND'].includes(a.alert_type)
    );
    if (rel.length === 0) {
      return `No open wallet ledger mismatches, missing refunds, or double refunds found in ${snapshot.range}.`;
    }
    return `Found ${rel.length} open ledger/refund integrity alert(s):\n- ${rel
      .slice(0, 8)
      .map((a) => `[${a.severity}] ${a.retailer_name} (${a.reference_id}): ${a.reason}`)
      .join('\n- ')}`;
  }

  if (q.includes('stuck') || q.includes('pending')) {
    const rel = open.filter((a) => a.alert_type === 'STUCK_PENDING');
    if (rel.length === 0) {
      return `Zero transactions stuck PENDING > 10 minutes in ${snapshot.range}.`;
    }
    return `${rel.length} transaction(s) stuck PENDING > 10 minutes:\n- ${rel
      .slice(0, 8)
      .map((a) => `${a.reference_id} (${a.retailer_name}, ${formatRs(a.amount)}): ${a.reason}`)
      .join('\n- ')}`;
  }

  if (q.includes('duplicate') || q.includes('utr') || q.includes('load')) {
    const rel = open.filter((a) =>
      ['DUPLICATE_RECHARGE', 'DUPLICATE_WALLET_LOAD'].includes(a.alert_type)
    );
    if (rel.length === 0) {
      return `No open duplicate recharge or duplicate wallet load alerts in ${snapshot.range}.`;
    }
    return `Found ${rel.length} open duplicate alert(s):\n- ${rel
      .slice(0, 8)
      .map((a) => `[${a.alert_type}] ${a.retailer_name} (${a.reference_id}): ${a.reason}`)
      .join('\n- ')}`;
  }

  if (q.includes('margin') || q.includes('loss') || q.includes('profit')) {
    const rel = open.filter((a) => a.alert_type === 'NEGATIVE_MARGIN');
    if (rel.length === 0) {
      return `Zero negative-margin transactions detected in ${snapshot.range}. Success volume: ${formatRs(
        platformMetrics.success_volume
      )}.`;
    }
    return `Found ${rel.length} negative-margin transaction(s):\n- ${rel
      .slice(0, 8)
      .map((a) => `${a.reference_id} (${a.retailer_name}): ${a.reason}`)
      .join('\n- ')}`;
  }

  const topItems = open
    .slice(0, 5)
    .map((a) => `[${a.severity}] ${a.alert_type} · ${a.retailer_name} (${a.reference_id}): ${a.reason}`);
  return `${buildRuleBasedBriefing(snapshot)}${
    topItems.length > 0 ? `\n\nTop open alerts:\n- ${topItems.join('\n- ')}` : ''
  }`;
}

async function answerAuditQuestion(question, auditSnapshot) {
  const cleanQ = String(question || '').trim();
  const fallback = buildRuleBasedQaAnswer(cleanQ, auditSnapshot);
  const geminiKey = String(process.env.GEMINI_API_KEY || '').trim();
  const openaiKey = String(process.env.OPENAI_API_KEY || '').trim();

  if (!geminiKey && !openaiKey) {
    return { answer: fallback, ai_mode: 'rule_engine' };
  }

  try {
    const context = {
      range: auditSnapshot.range,
      stats: auditSnapshot.stats,
      platformMetrics: auditSnapshot.platformMetrics,
      open_alerts: auditSnapshot.alerts.filter((a) => !a.reviewed).slice(0, 25),
    };
    const prompt = `Admin question: "${cleanQ}"\nAnswer concisely using ONLY this verified read-only database audit JSON (never invent data or claim to modify balances):\n${JSON.stringify(
      context
    )}`;
    const llm = await callConfiguredLlm(prompt);
    if (llm?.text) {
      return { answer: llm.text, ai_mode: llm.mode };
    }
  } catch (err) {
    console.warn('[AI-Audit] LLM Q&A fallback:', err.message);
  }

  return { answer: fallback, ai_mode: 'rule_engine' };
}

async function getOpenHighRiskCount() {
  try {
    const snapshot = await runSqlAuditChecks('today');
    return snapshot.stats.high_risk_open || 0;
  } catch {
    return 0;
  }
}

/**
 * Collect strictly read-only live DB metrics for the Admin AI Chatbox.
 * Never executes any INSERT/UPDATE/DELETE statements.
 */
async function getAdminLiveChatSnapshot() {
  const todayStart = getRangeStartSql('today');

  const [
    auditSnapshot,
    [txnSummaryRows],
    [complaintSummaryRows],
    [recentComplaintRows],
    [fundSummaryRows],
    [topFailedRetailerRows],
  ] = await Promise.all([
    runSqlAuditChecks('today'),
    pool.execute(
      `SELECT
         COUNT(*) AS total_count,
         SUM(CASE WHEN UPPER(status) = 'SUCCESS' THEN 1 ELSE 0 END) AS success_count,
         COALESCE(SUM(CASE WHEN UPPER(status) = 'SUCCESS' THEN amount ELSE 0 END), 0) AS success_amount,
         SUM(CASE WHEN UPPER(status) = 'FAILED' THEN 1 ELSE 0 END) AS failed_count,
         COALESCE(SUM(CASE WHEN UPPER(status) = 'FAILED' THEN amount ELSE 0 END), 0) AS failed_amount,
         SUM(CASE WHEN UPPER(status) IN ('PENDING', 'ACCEPTED') THEN 1 ELSE 0 END) AS pending_count,
         COALESCE(SUM(CASE WHEN UPPER(status) IN ('PENDING', 'ACCEPTED') THEN amount ELSE 0 END), 0) AS pending_amount,
         COALESCE(SUM(CASE WHEN UPPER(status) = 'SUCCESS' THEN COALESCE(admin_profit, net_profit_amount, 0) ELSE 0 END), 0) AS net_profit
       FROM transactions
       WHERE created_at >= ?`,
      [todayStart]
    ),
    pool
      .execute(
        `SELECT COUNT(*) AS open_count
         FROM complaints
         WHERE UPPER(status) IN ('OPEN', 'PENDING', 'IN_PROGRESS')`
      )
      .catch(() => [[{ open_count: 0 }]]),
    pool
      .execute(
        `SELECT c.id, c.txn_id, c.customer_no, c.status, c.reason, c.created_at,
                u.name AS retailer_name, t.operator, t.amount
         FROM complaints c
         LEFT JOIN users u ON u.id = c.user_id
         LEFT JOIN transactions t ON t.id = c.transaction_id
         WHERE UPPER(c.status) IN ('OPEN', 'PENDING', 'IN_PROGRESS')
         ORDER BY c.created_at DESC
         LIMIT 8`
      )
      .catch(() => [[]]),
    pool
      .execute(
        `SELECT COUNT(*) AS pending_count,
                COALESCE(SUM(amount), 0) AS pending_amount
         FROM fund_requests
         WHERE UPPER(status) = 'PENDING'`
      )
      .catch(() => [[{ pending_count: 0, pending_amount: 0 }]]),
    pool.execute(
      `SELECT u.id AS user_id, u.name AS retailer_name,
              COUNT(*) AS failed_count,
              COALESCE(SUM(t.amount), 0) AS failed_amount
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       WHERE UPPER(t.status) = 'FAILED'
         AND t.created_at >= ?
       GROUP BY u.id, u.name
       ORDER BY failed_count DESC, failed_amount DESC
       LIMIT 5`,
      [todayStart]
    ),
  ]);

  const txRow = txnSummaryRows[0] || {};
  const openAlerts = auditSnapshot.alerts.filter((a) => !a.reviewed);

  const duplicateRecharges = openAlerts.filter((a) => a.alert_type === 'DUPLICATE_RECHARGE');
  const duplicateWalletLoads = openAlerts.filter((a) => a.alert_type === 'DUPLICATE_WALLET_LOAD');
  const stuckPending = openAlerts.filter((a) => a.alert_type === 'STUCK_PENDING');
  const negativeMargins = openAlerts.filter((a) => a.alert_type === 'NEGATIVE_MARGIN');
  const integrityAlerts = openAlerts.filter((a) =>
    ['MISSING_REFUND', 'DOUBLE_REFUND', 'LEDGER_MISMATCH'].includes(a.alert_type)
  );

  return {
    generated_at_ist: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
    today_recharges: {
      total_count: Number(txRow.total_count || 0),
      success_count: Number(txRow.success_count || 0),
      success_amount: round2(txRow.success_amount),
      failed_count: Number(txRow.failed_count || 0),
      failed_amount: round2(txRow.failed_amount),
      pending_count: Number(txRow.pending_count || 0),
      pending_amount: round2(txRow.pending_amount),
      net_profit: round2(txRow.net_profit),
    },
    open_complaints_count: Number(complaintSummaryRows[0]?.open_count || 0),
    recent_open_complaints: recentComplaintRows.map((c) => ({
      id: c.id,
      txn_id: c.txn_id,
      customer_no: c.customer_no,
      retailer_name: c.retailer_name || 'Unknown',
      operator: c.operator || '-',
      amount: round2(c.amount),
      status: c.status,
      reason: c.reason || '-',
    })),
    pending_fund_requests: {
      count: Number(fundSummaryRows[0]?.pending_count || 0),
      amount: round2(fundSummaryRows[0]?.pending_amount),
    },
    duplicate_recharge_alerts: duplicateRecharges.slice(0, 10).map((a) => ({
      reference_id: a.reference_id,
      retailer_name: a.retailer_name,
      amount: a.amount,
      reason: a.reason,
    })),
    duplicate_utr_alerts: duplicateWalletLoads.slice(0, 10).map((a) => ({
      reference_id: a.reference_id,
      retailer_name: a.retailer_name,
      amount: a.amount,
      reason: a.reason,
    })),
    stuck_pending_recharges: stuckPending.slice(0, 10).map((a) => ({
      reference_id: a.reference_id,
      retailer_name: a.retailer_name,
      amount: a.amount,
      reason: a.reason,
    })),
    top_failed_retailers: topFailedRetailerRows.map((r) => ({
      user_id: r.user_id,
      retailer_name: r.retailer_name,
      failed_count: Number(r.failed_count || 0),
      failed_amount: round2(r.failed_amount),
    })),
    negative_margin_rows: negativeMargins.slice(0, 10).map((a) => ({
      reference_id: a.reference_id,
      retailer_name: a.retailer_name,
      amount: a.amount,
      reason: a.reason,
    })),
    integrity_alerts_count: integrityAlerts.length,
    audit_stats: auditSnapshot.stats,
    vendor_breakdown: auditSnapshot.platformMetrics.vendors,
  };
}

function buildChatRuleBasedReply(message, liveData) {
  const q = String(message || '').toLowerCase().trim();
  const r = liveData.today_recharges;

  if (
    q.includes('summary') ||
    q.includes('aaj') ||
    q.includes('today') ||
    q.includes('report') ||
    q.includes('overview') ||
    q.includes('profit')
  ) {
    const lines = [
      `**Aaj ka Live Business Summary (IST)**`,
      `- **Success Recharges:** **${r.success_count}** txns (**${formatRs(r.success_amount)}**)`,
      `- **Failed Recharges:** **${r.failed_count}** txns (**${formatRs(r.failed_amount)}**)`,
      `- **Pending / Processing:** **${r.pending_count}** txns (**${formatRs(r.pending_amount)}**)`,
      `- **Est. Net Profit (Today):** **${formatRs(r.net_profit)}**`,
      `- **Open Complaints:** **${liveData.open_complaints_count}** | **Pending Fund Requests:** **${liveData.pending_fund_requests.count}** (**${formatRs(liveData.pending_fund_requests.amount)}**)`,
      `- **Risk Alerts:** **${liveData.audit_stats.high_risk_open}** High-Risk, **${liveData.duplicate_recharge_alerts.length}** Dup Recharge, **${liveData.stuck_pending_recharges.length}** Stuck >10m`,
    ];
    if (liveData.negative_margin_rows.length > 0) {
      lines.push(`- **Negative Margin Rows:** **${liveData.negative_margin_rows.length}** txn(s) par vendor loss detect hua hai.`);
    }
    return lines.join('\n');
  }

  if (q.includes('pending') || q.includes('stuck') || q.includes('processing')) {
    const lines = [
      `**Pending & Stuck Recharges Status**`,
      `- **Total Live Pending/Processing (Today):** **${r.pending_count}** txns (**${formatRs(r.pending_amount)}**)`,
      `- **Stuck > 10 Minutes:** **${liveData.stuck_pending_recharges.length}** txn(s)`,
    ];
    if (liveData.stuck_pending_recharges.length === 0) {
      lines.push(`- Koi recharge 10 minutes se zyada stuck nahi hai.`);
    } else {
      for (const item of liveData.stuck_pending_recharges.slice(0, 6)) {
        lines.push(`- **${item.reference_id}** (${item.retailer_name}, **${formatRs(item.amount)}**): ${item.reason}`);
      }
    }
    return lines.join('\n');
  }

  if (q.includes('duplicate') || q.includes('dup') || q.includes('utr') || q.includes('alert') || q.includes('fraud')) {
    const totalDup =
      liveData.duplicate_recharge_alerts.length + liveData.duplicate_utr_alerts.length;
    const lines = [
      `**Duplicate & Anomaly Alerts (Today)**`,
      `- **Duplicate Recharges (5 min window):** **${liveData.duplicate_recharge_alerts.length}**`,
      `- **Duplicate UTR / Wallet Load Alerts:** **${liveData.duplicate_utr_alerts.length}**`,
      `- **Ledger / Refund Integrity Alerts:** **${liveData.integrity_alerts_count}**`,
    ];
    if (totalDup === 0 && liveData.integrity_alerts_count === 0) {
      lines.push(`- Abhi koi duplicate recharge ya duplicate UTR alert nahi hai.`);
    } else {
      for (const item of [...liveData.duplicate_recharge_alerts, ...liveData.duplicate_utr_alerts].slice(0, 6)) {
        lines.push(`- **${item.reference_id}** (${item.retailer_name}, **${formatRs(item.amount)}**): ${item.reason}`);
      }
    }
    return lines.join('\n');
  }

  if (q.includes('complaint') || q.includes('dispute') || q.includes('ticket')) {
    const lines = [
      `**Open Complaints & Disputes: ${liveData.open_complaints_count}**`,
    ];
    if (liveData.recent_open_complaints.length === 0) {
      lines.push(`- Sabhi complaints resolved hain — abhi **0** open complaints hain.`);
    } else {
      for (const c of liveData.recent_open_complaints.slice(0, 6)) {
        lines.push(
          `- **#${c.id} (${c.status})** · Txn **${c.txn_id}** (${c.operator} ${formatRs(c.amount)}, ${c.customer_no}) — ${c.retailer_name}: ${c.reason}`
        );
      }
    }
    return lines.join('\n');
  }

  if (q.includes('fund') || q.includes('wallet') || q.includes('request') || q.includes('bank')) {
    const lines = [
      `**Pending Fund Requests & Wallet Alerts**`,
      `- **Pending Fund Requests:** **${liveData.pending_fund_requests.count}** requests totaling **${formatRs(liveData.pending_fund_requests.amount)}**`,
      `- **Duplicate UTR / Load Alerts:** **${liveData.duplicate_utr_alerts.length}**`,
    ];
    return lines.join('\n');
  }

  if (q.includes('fail') || q.includes('retailer') || q.includes('vendor') || q.includes('loss') || q.includes('margin')) {
    const lines = [
      `**Failures, Vendor Performance & Margin Loss (Today)**`,
      `- **Total Failed:** **${r.failed_count}** txns (**${formatRs(r.failed_amount)}**)`,
      `- **Negative Margin / Loss Rows:** **${liveData.negative_margin_rows.length}**`,
    ];
    if (liveData.top_failed_retailers.length > 0) {
      lines.push(`- **Top Failed Retailers:**`);
      for (const ret of liveData.top_failed_retailers) {
        lines.push(`- ${ret.retailer_name}: **${ret.failed_count}** failed (**${formatRs(ret.failed_amount)}**)`);
      }
    }
    if (liveData.vendor_breakdown.length > 0) {
      lines.push(`- **Vendors:**`);
      for (const v of liveData.vendor_breakdown.slice(0, 5)) {
        lines.push(
          `- **${v.vendor_name}**: **${v.total_txns}** txns (**${v.success_count}** success, **${v.failed_count}** failed, **${v.failure_rate_percent}%** fail rate)`
        );
      }
    }
    if (liveData.negative_margin_rows.length > 0) {
      for (const nm of liveData.negative_margin_rows.slice(0, 3)) {
        lines.push(`- Loss **${nm.reference_id}**: ${nm.reason}`);
      }
    }
    return lines.join('\n');
  }

  return [
    `**Recharge Station AI (Live Read-Only Snapshot)**`,
    `- **Today Recharges:** **${r.total_count}** total — **${r.success_count}** Success (**${formatRs(r.success_amount)}**), **${r.failed_count}** Failed, **${r.pending_count}** Pending`,
    `- **Pending Stuck >10m:** **${liveData.stuck_pending_recharges.length}** | **Dup Alerts:** **${liveData.duplicate_recharge_alerts.length + liveData.duplicate_utr_alerts.length}**`,
    `- **Open Complaints:** **${liveData.open_complaints_count}** | **Pending Funds:** **${liveData.pending_fund_requests.count}** (**${formatRs(liveData.pending_fund_requests.amount)}**)`,
    `- Poochhne ke liye try karein: *"Aaj ka summary"*, *"Pending / Stuck"*, *"Duplicate alerts"*, ya *"Open complaints"*.`,
  ].join('\n');
}

async function callChatLlm(message, history, liveData) {
  const geminiKey = String(process.env.GEMINI_API_KEY || '').trim();
  const openaiKey = String(process.env.OPENAI_API_KEY || '').trim();
  if (!geminiKey && !openaiKey) return null;

  const safeHistory = Array.isArray(history)
    ? history
        .filter((h) => h && typeof h.text === 'string' && h.text.trim() !== '')
        .slice(-6)
    : [];

  const systemInstruction = [
    'You are the Recharge Station Admin AI Assistant (strictly read-only).',
    'Answer in clear English or Hinglish matching the admin prompt, using short bullet points ("- ") and bold numbers ("**₹1,200.00**" or "**5**").',
    'ONLY use facts and numbers present in the Live Database JSON below. NEVER invent counts, amounts, TXN IDs, or claim to modify wallet/database state.',
    `Live Database JSON:\n${JSON.stringify(liveData)}`,
  ].join('\n\n');

  if (geminiKey) {
    const contents = [
      ...safeHistory.map((h) => ({
        role: h.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: h.text.slice(0, 1000) }],
      })),
      {
        role: 'user',
        parts: [{ text: `${systemInstruction}\n\nAdmin Question: ${message}` }],
      },
    ];
    const resp = await axios.post(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(
        geminiKey
      )}`,
      {
        contents,
        generationConfig: { temperature: 0.2, maxOutputTokens: 450 },
      },
      { timeout: 10000 }
    );
    const text = resp.data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (text) return { reply: text.trim(), ai_mode: 'gemini' };
  }

  if (openaiKey) {
    const messages = [
      { role: 'system', content: systemInstruction },
      ...safeHistory.map((h) => ({
        role: h.role === 'assistant' ? 'assistant' : 'user',
        content: h.text.slice(0, 1000),
      })),
      { role: 'user', content: message },
    ];
    const resp = await axios.post(
      'https://api.openai.com/v1/chat/completions',
      {
        model: 'gpt-4o-mini',
        temperature: 0.2,
        max_tokens: 450,
        messages,
      },
      {
        headers: { Authorization: `Bearer ${openaiKey}` },
        timeout: 10000,
      }
    );
    const text = resp.data?.choices?.[0]?.message?.content;
    if (text) return { reply: text.trim(), ai_mode: 'openai' };
  }

  return null;
}

async function answerAdminChatQuestion(message, history = []) {
  const cleanMsg = String(message || '').trim();
  const liveData = await getAdminLiveChatSnapshot();
  const fallbackReply = buildChatRuleBasedReply(cleanMsg, liveData);

  try {
    const llmResult = await callChatLlm(cleanMsg, history, liveData);
    if (llmResult?.reply) {
      return {
        reply: llmResult.reply,
        ai_mode: llmResult.ai_mode,
        snapshot: liveData,
      };
    }
  } catch (err) {
    console.warn('[Admin-AI-Chat] LLM fallback to rule engine:', err.message);
  }

  return {
    reply: fallbackReply,
    ai_mode: 'rule_engine',
    snapshot: liveData,
  };
}

module.exports = {
  runSqlAuditChecks,
  generateAuditBriefing,
  answerAuditQuestion,
  getOpenHighRiskCount,
  getAdminLiveChatSnapshot,
  answerAdminChatQuestion,
};
