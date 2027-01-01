const pool = require('../config/db');
const { getActivePrimaryVendor, resolveVendorUrl, getVendorUrlRow } = require('./vendorService');
const { executeDynamicVendorHttp } = require('./vendorExecutionService');
const {
  normalizeCallbackStatus,
  handleVendorCallbackUpdate,
} = require('./vendorCallbackService');

const FALLBACK_SUPPLIER_STATUS_URL =
  process.env.SUPPLIER_STATUS_URL || 'http://127.0.0.1:5001/api/supplier/status';

/**
 * Query a transaction's assigned vendor status endpoint (supporting dynamic placeholders,
 * GET/POST, JSON/XML/TEXT), normalize to SUCCESS / FAILED / PENDING,
 * and settle via the shared atomic vendor callback handler.
 */
async function checkVendorTransactionStatus(transaction, options = {}) {
  const source = options.source || 'auto';
  const allowLateSuccessReDebit = Boolean(options.allowLateSuccessReDebit);
  let vendor = null;

  if (transaction?.vendor_id) {
    const [vendorRows] = await pool.execute(
      `SELECT *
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

  const statusUrlCfg = vendor ? await getVendorUrlRow(vendor, 'StatusCheck') : null;
  const rawStatusUrl =
    (statusUrlCfg?.url && statusUrlCfg.url.trim()) || vendor?.status_check_url || '';
  const statusUrl = rawStatusUrl
    ? resolveVendorUrl(rawStatusUrl, '/api/supplier/status')
    : FALLBACK_SUPPLIER_STATUS_URL;

  const orderId = transaction.our_txn_id || transaction.txn_id;
  const { parsed } = await executeDynamicVendorHttp({
    vendor: vendor || {},
    urlTemplate: statusUrl,
    defaultPath: '/api/supplier/status',
    method: statusUrlCfg?.method || vendor?.status_method || 'GET',
    responseType: statusUrlCfg?.response_type || vendor?.status_response_type || 'JSON',
    postParamsTemplate:
      statusUrlCfg?.post_parameter !== undefined && statusUrlCfg?.post_parameter !== ''
        ? statusUrlCfg.post_parameter
        : vendor?.status_post_params || '',
    txn: transaction,
    timeoutMs: 15000,
    legacyJsonPayload: {
      order_id: orderId,
      txn_id: transaction.txn_id,
      client_txn_id: orderId,
      vendor_txn_id: transaction.vendor_txn_id || undefined,
    },
  });

  const normalizedStatus = normalizeCallbackStatus(parsed?.status) || 'PENDING';
  const opTxnId = parsed?.opRefId || null;
  const vendorTxnId = parsed?.vendorTxnId || opTxnId || null;
  const rawMessage = parsed?.rawText || parsed?.message || '';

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
