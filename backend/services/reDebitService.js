const pool = require('../config/db');
const { scheduleUserCallback } = require('./userCallbackService');
const { emitRechargeUpdated } = require('./socketService');

/**
 * Atomically convert an already-refunded FAILED transaction into SUCCESS:
 * - Row-locks transactions & users (FOR UPDATE)
 * - Guards against double re-debit via redebit_logs & wallet_ledger
 * - Deducts txn.amount from users.wallet_balance (allowing negative balance / dues)
 * - Appends RE_DEBIT row in wallet_ledger & entry in redebit_logs
 * - Auto-resolves any linked PENDING complaints
 */
async function handleLateSuccessReDebit(connection, txn, opTxnId = null, sourceNote = '', options = {}) {
  if (!connection || !txn) {
    return { found: false, re_debited: false };
  }

  const lookupById = Boolean(txn.id);
  const [lockedTxnRows] = await connection.execute(
    lookupById
      ? 'SELECT * FROM transactions WHERE id = ? FOR UPDATE'
      : 'SELECT * FROM transactions WHERE txn_id = ? FOR UPDATE',
    [lookupById ? txn.id : txn.txn_id]
  );

  if (lockedTxnRows.length === 0) {
    return { found: false, re_debited: false };
  }

  const lockedTxn = lockedTxnRows[0];

  if (lockedTxn.status !== 'FAILED') {
    return {
      found: true,
      re_debited: false,
      skipped: true,
      reason: 'NOT_FAILED',
      current_status: lockedTxn.status,
      txn_id: lockedTxn.txn_id,
    };
  }

  const [existingLogRows] = await connection.execute(
    'SELECT id FROM redebit_logs WHERE transaction_id = ? OR txn_id = ? LIMIT 1',
    [lockedTxn.id, lockedTxn.txn_id]
  );
  if (existingLogRows.length > 0) {
    return {
      found: true,
      re_debited: false,
      skipped: true,
      reason: 'ALREADY_REDEBITED',
      current_status: lockedTxn.status,
      txn_id: lockedTxn.txn_id,
    };
  }

  const [existingLedgerRows] = await connection.execute(
    "SELECT id FROM wallet_ledger WHERE txn_id = ? AND type = 'RE_DEBIT' LIMIT 1",
    [lockedTxn.txn_id]
  );
  if (existingLedgerRows.length > 0) {
    return {
      found: true,
      re_debited: false,
      skipped: true,
      reason: 'ALREADY_REDEBITED_LEDGER',
      current_status: lockedTxn.status,
      txn_id: lockedTxn.txn_id,
    };
  }

  const [userRows] = await connection.execute(
    'SELECT id, wallet_balance FROM users WHERE id = ? FOR UPDATE',
    [lockedTxn.user_id]
  );
  if (userRows.length === 0) {
    throw new Error(`User #${lockedTxn.user_id} not found for re-debit`);
  }

  const walletBefore = Math.round(Number(userRows[0].wallet_balance) * 100) / 100;
  const cleanAmount = Math.round(Number(lockedTxn.amount) * 100) / 100;

  await connection.execute(
    'UPDATE users SET wallet_balance = wallet_balance - ? WHERE id = ?',
    [cleanAmount, lockedTxn.user_id]
  );

  const [updatedUserRows] = await connection.execute(
    'SELECT wallet_balance FROM users WHERE id = ?',
    [lockedTxn.user_id]
  );
  const walletAfter = Math.round(Number(updatedUserRows[0].wallet_balance) * 100) / 100;
  const isNegativeBalance = walletAfter < 0 ? 1 : 0;

  const ledgerRemark = `Late Success Re-Debit: ${lockedTxn.txn_id}`;
  await connection.execute(
    `INSERT INTO wallet_ledger (user_id, txn_id, type, txn_type, amount, opening_balance, closing_balance, remark)
     VALUES (?, ?, 'RE_DEBIT', 'RE_DEBIT', ?, ?, ?, ?)`,
    [lockedTxn.user_id, lockedTxn.txn_id, cleanAmount, walletBefore, walletAfter, ledgerRemark]
  );

  const cleanOpTxnId =
    typeof opTxnId === 'string' && opTxnId.trim() !== ''
      ? opTxnId.trim().slice(0, 64)
      : lockedTxn.op_txn_id || lockedTxn.op_ref_id || null;
  const cleanVendorTxnId =
    typeof options.vendorTxnId === 'string' && options.vendorTxnId.trim() !== ''
      ? options.vendorTxnId.trim().slice(0, 64)
      : null;
  const cleanUpdatedBy =
    typeof options.updatedBy === 'string' && options.updatedBy.trim() !== ''
      ? options.updatedBy.trim().slice(0, 100)
      : null;
  const cleanNote =
    typeof sourceNote === 'string' && sourceNote.trim() !== ''
      ? sourceNote.trim().slice(0, 500)
      : 'Late SUCCESS received after refund';

  const operatorCode = String(lockedTxn.operator || '').trim().toUpperCase();
  let vendorMarginPercent = 0;
  let vendorMarginAmount = 0;
  if (lockedTxn.vendor_id && operatorCode) {
    const [vMarginRows] = await connection.execute(
      `SELECT COALESCE(vendor_margin, vendor_margin_percent, 0) AS vendor_margin_percent
       FROM vendor_operator_margins
       WHERE vendor_id = ? AND UPPER(TRIM(COALESCE(NULLIF(operator_id, ''), operator_code))) = ?
       ORDER BY COALESCE(vendor_margin, vendor_margin_percent, 0) DESC, id ASC
       LIMIT 1`,
      [lockedTxn.vendor_id, operatorCode]
    );
    vendorMarginPercent =
      vMarginRows.length > 0 ? Number(vMarginRows[0].vendor_margin_percent || 0) : 0;
    vendorMarginAmount =
      Math.round(cleanAmount * (vendorMarginPercent / 100) * 100) / 100;
  }
  const netProfitAmount = vendorMarginAmount;

  await connection.execute(
    `UPDATE transactions
     SET status = 'SUCCESS',
         op_txn_id = COALESCE(?, op_txn_id),
         op_ref_id = COALESCE(?, op_ref_id),
         vendor_txn_id = COALESCE(?, vendor_txn_id),
         res_time = NOW(),
         updated_by = COALESCE(?, updated_by),
         vendor_margin_percent = ?,
         vendor_margin_amount = ?,
         net_profit_amount = ?,
         vendor_comm = ?,
         net_debit = ?,
         admin_profit = ?,
         status_msg = CONCAT(COALESCE(status_msg, ''), ' | LATE SUCCESS RE-DEBIT')
     WHERE id = ?`,
    [
      cleanOpTxnId,
      cleanOpTxnId,
      cleanVendorTxnId,
      cleanUpdatedBy,
      vendorMarginPercent,
      vendorMarginAmount,
      netProfitAmount,
      vendorMarginAmount,
      cleanAmount,
      netProfitAmount,
      lockedTxn.id,
    ]
  );

  await connection.execute(
    `INSERT INTO redebit_logs
       (transaction_id, txn_id, user_id, amount, previous_status, new_status, op_txn_id, wallet_before, wallet_after, is_negative_balance, note)
     VALUES (?, ?, ?, ?, 'FAILED', 'SUCCESS', ?, ?, ?, ?, ?)`,
    [
      lockedTxn.id,
      lockedTxn.txn_id,
      lockedTxn.user_id,
      cleanAmount,
      cleanOpTxnId,
      walletBefore,
      walletAfter,
      isNegativeBalance,
      cleanNote,
    ]
  );

  const complaintRemark = `Auto-resolved: Late SUCCESS (Re-Debited) | OP Txn ID: ${
    cleanOpTxnId || 'N/A'
  }`;
  const [compRes] = await connection.execute(
    `UPDATE complaints
     SET status = 'RESOLVED', admin_remark = ?
     WHERE txn_id = ? AND status = 'PENDING'`,
    [complaintRemark, lockedTxn.txn_id]
  );

  return {
    found: true,
    re_debited: true,
    transaction_id: lockedTxn.id,
    txn_id: lockedTxn.txn_id,
    user_id: lockedTxn.user_id,
    amount: cleanAmount,
    previous_status: 'FAILED',
    new_status: 'SUCCESS',
    op_txn_id: cleanOpTxnId,
    wallet_before: walletBefore,
    wallet_after: walletAfter,
    is_negative_balance: Boolean(isNegativeBalance),
    note: cleanNote,
    resolved_complaints: Number(compRes.affectedRows || 0),
  };
}

/**
 * Convenience transaction wrapper for handleLateSuccessReDebit using transaction id / txn_id / our_txn_id.
 */
async function processLateSuccessReDebit(identifier, opTxnId = null, sourceNote = '', options = {}) {
  const raw = String(identifier || '').trim();
  if (!raw) {
    return { found: false, re_debited: false };
  }

  const numericId = Number(raw);
  const isNumeric = Number.isInteger(numericId) && numericId > 0;
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const [rows] = await conn.execute(
      isNumeric
        ? 'SELECT * FROM transactions WHERE id = ? OR txn_id = ? LIMIT 1 FOR UPDATE'
        : 'SELECT * FROM transactions WHERE txn_id = ? OR our_txn_id = ? LIMIT 1 FOR UPDATE',
      isNumeric ? [numericId, raw] : [raw, raw]
    );

    if (rows.length === 0) {
      await conn.rollback();
      return { found: false, re_debited: false };
    }

    const result = await handleLateSuccessReDebit(conn, rows[0], opTxnId, sourceNote, options);
    await conn.commit();
    if (result?.re_debited && result?.txn_id) {
      scheduleUserCallback(result.txn_id);
      await emitRechargeUpdated({
        txnId: result.txn_id,
        userId: result.user_id,
        walletBalance: result.wallet_after,
      });
    }
    return result;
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

module.exports = {
  handleLateSuccessReDebit,
  processLateSuccessReDebit,
};
