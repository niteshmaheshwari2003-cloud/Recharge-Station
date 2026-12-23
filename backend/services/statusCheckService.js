const axios = require('axios');
const pool = require('../config/db');
const {
  finalizeTransaction,
  autoResolvePendingComplaints,
} = require('./settlement');
const { processLateSuccessReDebit } = require('./reDebitService');
const { getActivePrimaryVendor, resolveVendorUrl } = require('./vendorService');

const FALLBACK_SUPPLIER_STATUS_URL =
  process.env.SUPPLIER_STATUS_URL || 'http://127.0.0.1:5001/api/supplier/status';

/**
 * Query a transaction's vendor status endpoint, normalize to SUCCESS / FAILED / PENDING,
 * update the transactions row (with atomic wallet refund on FAILED),
 * and auto-resolve any linked PENDING complaints.
 */
async function checkVendorTransactionStatus(transaction, options = {}) {
  const source = options.source || 'auto';
  let vendor = null;

  if (transaction?.vendor_id) {
    const [vendorRows] = await pool.execute(
      `SELECT id, name, api_url, status_check_url, api_key
       FROM vendors
       WHERE id = ?
       LIMIT 1`,
      [transaction.vendor_id]
    );
    vendor = vendorRows[0] || null;
  }

  if (!vendor) {
    vendor = await getActivePrimaryVendor();
  }

  const statusUrl = vendor?.status_check_url
    ? resolveVendorUrl(vendor.status_check_url, '/api/supplier/status')
    : FALLBACK_SUPPLIER_STATUS_URL;
  const headers = vendor?.api_key ? { 'x-api-key': vendor.api_key } : undefined;

  const orderId = transaction.our_txn_id || transaction.txn_id;
  const response = await axios.get(statusUrl, {
    params: {
      order_id: orderId,
      txn_id: transaction.txn_id,
      vendor_txn_id: transaction.vendor_txn_id || undefined,
    },
    headers,
    timeout: 15000,
  });

  const rawStatus = String(response.data?.status || '').trim().toUpperCase();
  const normalizedStatus =
    rawStatus === 'SUCCESS' || rawStatus === 'FAILED' ? rawStatus : 'PENDING';
  const opTxnId = response.data?.op_txn_id || response.data?.op_ref_id || null;
  const vendorTxnId = response.data?.vendor_txn_id || response.data?.op_ref_id || null;
  const rawMessage = response.data?.message || JSON.stringify(response.data || {});

  if (normalizedStatus === 'PENDING') {
    return {
      status: 'PENDING',
      op_txn_id: opTxnId,
      vendor_txn_id: vendorTxnId,
      raw_message: rawMessage,
      settled: false,
      resolved_complaints: 0,
    };
  }

  const traceNote = `|${source}-check=${normalizedStatus}${opTxnId ? ` ref=${opTxnId}` : ''}`;
  const result = await finalizeTransaction(
    transaction.txn_id,
    normalizedStatus,
    opTxnId,
    ['PENDING', 'ACCEPTED'],
    vendor?.id ?? transaction.vendor_id ?? null,
    {
      setResTime: true,
      statusMsg: traceNote,
      vendorTxnId,
      opTxnId,
      autoResolveComplaintsSource: source,
    }
  );

  let resolvedComplaints = result.resolved_complaints || 0;
  let reDebited = false;
  let finalResultStatus = result.status || normalizedStatus;
  let finalOpTxnId = opTxnId || result.op_txn_id || result.op_ref_id || null;

  if (result.skipped && result.status === 'FAILED' && normalizedStatus === 'SUCCESS') {
    const reDebitResult = await processLateSuccessReDebit(
      transaction.txn_id,
      opTxnId,
      `Auto status-check (${source}) confirmed SUCCESS after FAILED`,
      { vendorTxnId }
    );
    if (reDebitResult.re_debited) {
      reDebited = true;
      finalResultStatus = 'SUCCESS';
      finalOpTxnId = reDebitResult.op_txn_id || finalOpTxnId;
      resolvedComplaints = reDebitResult.resolved_complaints || 0;
      return {
        status: finalResultStatus,
        op_txn_id: finalOpTxnId,
        vendor_txn_id: vendorTxnId,
        raw_message: rawMessage,
        settled: true,
        re_debited: true,
        wallet_before: reDebitResult.wallet_before,
        wallet_after: reDebitResult.wallet_after,
        is_negative_balance: reDebitResult.is_negative_balance,
        resolved_complaints: resolvedComplaints,
      };
    }
  }

  if (result.skipped && (result.status === 'SUCCESS' || result.status === 'FAILED')) {
    resolvedComplaints = await autoResolvePendingComplaints(
      transaction.txn_id,
      result.status,
      opTxnId || result.op_txn_id || result.op_ref_id,
      source
    );
  }

  return {
    status: finalResultStatus,
    op_txn_id: finalOpTxnId,
    vendor_txn_id: vendorTxnId,
    raw_message: rawMessage,
    settled: Boolean(result.updated),
    re_debited: reDebited,
    resolved_complaints: resolvedComplaints,
  };
}

module.exports = {
  checkVendorTransactionStatus,
};
