const pool = require('../config/db');
const {
  finalizeTransaction,
  autoResolvePendingComplaints,
} = require('./settlement');
const { processLateSuccessReDebit } = require('./reDebitService');

/**
 * Normalize external vendor status strings to SUCCESS | FAILED | PENDING.
 */
function normalizeCallbackStatus(rawStatus) {
  const s = String(rawStatus || '').trim().toUpperCase();
  if (s === 'SUCCESS' || s === 'OK' || s === 'COMPLETED' || s === 'PROCESSED') {
    return 'SUCCESS';
  }
  if (
    s === 'FAILED' ||
    s === 'FAIL' ||
    s === 'FAILURE' ||
    s === 'REJECTED' ||
    s === 'ERROR' ||
    s === 'REFUNDED'
  ) {
    return 'FAILED';
  }
  if (
    s === 'PENDING' ||
    s === 'ACCEPTED' ||
    s === 'PROCESSING' ||
    s === 'IN_PROGRESS' ||
    s === 'QUEUED' ||
    s === 'INITIATED'
  ) {
    return 'PENDING';
  }
  return null;
}

/**
 * Shared atomic callback / status-update handler used by both vendor webhooks and statusCron.
 * Locks the transaction row with FOR UPDATE (via finalizeTransaction), ignores duplicates when
 * already SUCCESS or FAILED, settles SUCCESS, and atomically refunds FAILED recharges.
 */
async function handleVendorCallbackUpdate({
  txnIdentifier,
  status,
  opRefId = null,
  vendorTxnId = null,
  opTxnId = null,
  vendorId = null,
  source = 'webhook',
  rawMessage = null,
  allowLateSuccessReDebit = false,
}) {
  const cleanIdentifier = String(txnIdentifier || '').trim();
  const normalizedStatus = normalizeCallbackStatus(status);

  if (!cleanIdentifier || !normalizedStatus) {
    return {
      invalid: true,
      found: false,
      updated: false,
      message: 'Valid txnId and status (SUCCESS, FAILED, or PENDING) are required',
    };
  }

  const numericId = Number(cleanIdentifier);
  const isNumeric = /^\d+$/.test(cleanIdentifier) && Number.isInteger(numericId) && numericId > 0;

  const [lookupRows] = await pool.execute(
    isNumeric
      ? 'SELECT txn_id, vendor_id, status FROM transactions WHERE id = ? OR txn_id = ? OR our_txn_id = ? OR vendor_txn_id = ? LIMIT 1'
      : 'SELECT txn_id, vendor_id, status FROM transactions WHERE txn_id = ? OR our_txn_id = ? OR vendor_txn_id = ? LIMIT 1',
    isNumeric
      ? [numericId, cleanIdentifier, cleanIdentifier, cleanIdentifier]
      : [cleanIdentifier, cleanIdentifier, cleanIdentifier]
  );

  if (lookupRows.length === 0) {
    return {
      found: false,
      updated: false,
      txn_id: cleanIdentifier,
      message: `Transaction ${cleanIdentifier} not found`,
    };
  }

  const targetTxnId = lookupRows[0].txn_id;
  const effectiveVendorId = vendorId ?? lookupRows[0].vendor_id ?? null;
  const resolvedOpRefId =
    typeof opRefId === 'string' && opRefId.trim() !== '' ? opRefId.trim() : null;
  const resolvedOpTxnId =
    typeof opTxnId === 'string' && opTxnId.trim() !== ''
      ? opTxnId.trim()
      : resolvedOpRefId;
  const resolvedVendorTxnId =
    typeof vendorTxnId === 'string' && vendorTxnId.trim() !== ''
      ? vendorTxnId.trim()
      : resolvedOpRefId;

  if (normalizedStatus === 'PENDING') {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [lockedRows] = await conn.execute(
        'SELECT status, op_ref_id, op_txn_id, vendor_txn_id FROM transactions WHERE txn_id = ? LIMIT 1 FOR UPDATE',
        [targetTxnId]
      );

      if (lockedRows.length === 0) {
        await conn.rollback();
        return { found: false, updated: false, txn_id: targetTxnId };
      }

      const row = lockedRows[0];
      if (row.status === 'SUCCESS' || row.status === 'FAILED') {
        await conn.rollback();
        return {
          found: true,
          updated: false,
          skipped: true,
          duplicate: true,
          txn_id: targetTxnId,
          status: row.status,
          op_ref_id: row.op_ref_id,
          op_txn_id: row.op_txn_id,
        };
      }

      if (resolvedVendorTxnId || rawMessage) {
        const note = rawMessage ? `|${source}-pending=${String(rawMessage).slice(0, 120)}` : null;
        await conn.execute(
          `UPDATE transactions
           SET vendor_txn_id = COALESCE(?, vendor_txn_id),
               vendor_id = COALESCE(?, vendor_id),
               status_msg = CASE WHEN ? IS NOT NULL THEN CONCAT(COALESCE(status_msg, ''), ?) ELSE status_msg END
           WHERE txn_id = ?`,
          [resolvedVendorTxnId, effectiveVendorId, note, note, targetTxnId]
        );
      }

      await conn.commit();
      return {
        found: true,
        updated: false,
        skipped: false,
        duplicate: false,
        txn_id: targetTxnId,
        status: row.status,
        op_ref_id: row.op_ref_id,
        op_txn_id: row.op_txn_id,
        vendor_txn_id: resolvedVendorTxnId || row.vendor_txn_id,
        raw_message: rawMessage,
        settled: false,
        re_debited: false,
        resolved_complaints: 0,
      };
    } catch (err) {
      try {
        await conn.rollback();
      } catch (_) {
        // Ignore rollback error
      }
      throw err;
    } finally {
      conn.release();
    }
  }

  const refForNote = resolvedOpTxnId || resolvedOpRefId;
  const traceNote = `|${source}-callback=${normalizedStatus}${refForNote ? ` ref=${refForNote}` : ''}`;

  const result = await finalizeTransaction(
    targetTxnId,
    normalizedStatus,
    resolvedOpRefId,
    ['PROCESSING', 'PENDING', 'ACCEPTED'],
    effectiveVendorId,
    {
      setResTime: true,
      statusMsg: traceNote,
      vendorTxnId: resolvedVendorTxnId,
      opTxnId: resolvedOpTxnId,
      autoResolveComplaintsSource: source,
    }
  );

  if (!result.found) {
    return {
      found: false,
      updated: false,
      txn_id: targetTxnId,
      message: `Transaction ${targetTxnId} not found`,
    };
  }

  let resolvedComplaints = result.resolved_complaints || 0;

  if (result.skipped) {
    if (allowLateSuccessReDebit && result.status === 'FAILED' && normalizedStatus === 'SUCCESS') {
      const reDebitResult = await processLateSuccessReDebit(
        targetTxnId,
        resolvedOpTxnId,
        `Status check (${source}) confirmed SUCCESS after FAILED`,
        { vendorTxnId: resolvedVendorTxnId }
      );
      if (reDebitResult.re_debited) {
        return {
          found: true,
          updated: true,
          skipped: false,
          duplicate: false,
          settled: true,
          re_debited: true,
          txn_id: reDebitResult.txn_id,
          status: 'SUCCESS',
          op_ref_id: reDebitResult.op_txn_id || resolvedOpRefId,
          op_txn_id: reDebitResult.op_txn_id,
          vendor_txn_id: resolvedVendorTxnId,
          wallet_before: reDebitResult.wallet_before,
          wallet_after: reDebitResult.wallet_after,
          is_negative_balance: reDebitResult.is_negative_balance,
          resolved_complaints: reDebitResult.resolved_complaints || 0,
        };
      }
    }

    if (result.status === 'SUCCESS' || result.status === 'FAILED') {
      resolvedComplaints = await autoResolvePendingComplaints(
        targetTxnId,
        result.status,
        resolvedOpTxnId || result.op_txn_id || result.op_ref_id,
        source
      );
    }

    return {
      found: true,
      updated: false,
      skipped: true,
      duplicate: true,
      settled: false,
      re_debited: false,
      txn_id: targetTxnId,
      status: result.status,
      op_ref_id: result.op_ref_id,
      op_txn_id: result.op_txn_id,
      refunded: false,
      resolved_complaints: resolvedComplaints,
    };
  }

  return {
    found: true,
    updated: true,
    skipped: false,
    duplicate: false,
    settled: true,
    re_debited: false,
    txn_id: result.txn_id,
    status: result.status,
    op_ref_id: result.op_ref_id,
    op_txn_id: result.op_txn_id,
    vendor_txn_id: resolvedVendorTxnId,
    refunded: Boolean(result.refunded),
    commission_credited: Number(result.commission_credited || 0),
    resolved_complaints: resolvedComplaints,
  };
}

module.exports = {
  normalizeCallbackStatus,
  handleVendorCallbackUpdate,
};
