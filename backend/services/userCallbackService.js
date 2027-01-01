const axios = require('axios');
const pool = require('../config/db');

const CALLBACK_PLACEHOLDERS = ['[SSS]', '[OOO]', '[TTT]', '[RRR]', '[MMM]', '[AAA]'];

function hasCallbackPlaceholders(url) {
  const s = String(url || '');
  return CALLBACK_PLACEHOLDERS.some((tok) => s.includes(tok));
}

function replaceCallbackPlaceholders(urlTemplate, row) {
  const amountNum = Number(row.amount || 0);
  const amountStr = Number.isFinite(amountNum) ? String(amountNum) : '';
  const txnRef = row.user_req_id || row.our_txn_id || row.txn_id || '';
  const opRef = row.op_txn_id || row.op_ref_id || '';

  return String(urlTemplate || '')
    .replace(/\[SSS\]/g, encodeURIComponent(String(row.status || '')))
    .replace(/\[OOO\]/g, encodeURIComponent(String(row.operator || '')))
    .replace(/\[TTT\]/g, encodeURIComponent(String(txnRef)))
    .replace(/\[RRR\]/g, encodeURIComponent(String(opRef)))
    .replace(/\[MMM\]/g, encodeURIComponent(String(row.mobile || '')))
    .replace(/\[AAA\]/g, encodeURIComponent(amountStr));
}

/**
 * Send a non-blocking outbound status webhook to an API user's callback_url
 * when their recharge settles to SUCCESS or FAILED.
 * Supports placeholder GET URLs ([SSS], [OOO], [TTT], [RRR], [MMM], [AAA]) or standard POST JSON.
 */
async function dispatchUserCallback(txnId) {
  try {
    const [rows] = await pool.execute(
      `SELECT t.txn_id, t.our_txn_id, t.user_req_id, t.mobile, t.operator, t.circle,
              t.amount, t.status, t.op_txn_id, t.op_ref_id, t.status_msg,
              ac.callback_url, ac.is_api_enabled
       FROM transactions t
       JOIN api_credentials ac ON ac.user_id = t.user_id
       WHERE t.txn_id = ?
         AND ac.callback_url IS NOT NULL
         AND ac.callback_url <> ''
         AND t.status IN ('SUCCESS', 'FAILED')
       LIMIT 1`,
      [txnId]
    );

    if (rows.length === 0) return;
    const row = rows[0];
    const callbackUrl = String(row.callback_url || '').trim();
    if (!/^https?:\/\//i.test(callbackUrl)) return;

    if (hasCallbackPlaceholders(callbackUrl)) {
      const resolvedUrl = replaceCallbackPlaceholders(callbackUrl, row);
      await axios.get(resolvedUrl, { timeout: 6000 });
      return;
    }

    const payload = {
      our_txn_id: row.our_txn_id || row.txn_id,
      client_req_id: row.user_req_id || null,
      mobile: row.mobile,
      operator: row.operator,
      circle: row.circle || null,
      amount: Number(row.amount),
      status: row.status,
      op_txn_id: row.op_txn_id || row.op_ref_id || null,
      status_msg: row.status_msg || null,
    };

    await axios.post(callbackUrl, payload, { timeout: 6000 });
  } catch (err) {
    console.warn(`[UserCallback] Webhook failed for ${txnId}: ${err.message}`);
  }
}

function scheduleUserCallback(txnId) {
  if (!txnId) return;
  setImmediate(() => {
    dispatchUserCallback(txnId).catch(() => {});
  });
}

module.exports = {
  CALLBACK_PLACEHOLDERS,
  hasCallbackPlaceholders,
  replaceCallbackPlaceholders,
  dispatchUserCallback,
  scheduleUserCallback,
};
