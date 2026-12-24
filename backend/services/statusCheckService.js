const axios = require('axios');
const pool = require('../config/db');
const { getActivePrimaryVendor, resolveVendorUrl } = require('./vendorService');
const {
  normalizeCallbackStatus,
  handleVendorCallbackUpdate,
} = require('./vendorCallbackService');

const FALLBACK_SUPPLIER_STATUS_URL =
  process.env.SUPPLIER_STATUS_URL || 'http://127.0.0.1:5001/api/supplier/status';

/**
 * Query a transaction's assigned vendor status endpoint, normalize to SUCCESS / FAILED / PENDING,
 * and settle via the shared atomic vendor callback handler (with wallet refund on FAILED and
 * auto-resolution of linked PENDING complaints).
 */
async function checkVendorTransactionStatus(transaction, options = {}) {
  const source = options.source || 'auto';
  const allowLateSuccessReDebit = Boolean(options.allowLateSuccessReDebit);
  let vendor = null;

  if (transaction?.vendor_id) {
    const [vendorRows] = await pool.execute(
      `SELECT id, name, vendor_code, api_url, status_check_url, api_key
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

  const normalizedStatus = normalizeCallbackStatus(response.data?.status) || 'PENDING';
  const opTxnId = response.data?.op_txn_id || response.data?.op_ref_id || null;
  const vendorTxnId = response.data?.vendor_txn_id || response.data?.op_ref_id || null;
  const rawMessage = response.data?.message || JSON.stringify(response.data || {});

  const outcome = await handleVendorCallbackUpdate({
    txnIdentifier: transaction.txn_id,
    status: normalizedStatus,
    opRefId: opTxnId,
    vendorTxnId,
    opTxnId,
    vendorId: vendor?.id ?? transaction.vendor_id ?? null,
    source: `${source}-check`,
    rawMessage,
    allowLateSuccessReDebit,
  });

  return {
    status: outcome.status || normalizedStatus,
    op_txn_id: outcome.op_txn_id || opTxnId,
    vendor_txn_id: outcome.vendor_txn_id || vendorTxnId,
    raw_message: rawMessage,
    settled: Boolean(outcome.settled || outcome.updated),
    re_debited: Boolean(outcome.re_debited),
    refunded: Boolean(outcome.refunded),
    resolved_complaints: outcome.resolved_complaints || 0,
  };
}

module.exports = {
  checkVendorTransactionStatus,
};
