const pool = require('../config/db');
const { scheduleUserCallback } = require('./userCallbackService');
const { releaseDuplicateGuard } = require('./dupGuard');
const {
  restoreStockInTx,
  parseFloatMargin,
  calculateUserMargin,
  calculateRechargeFinancials,
} = require('./stockService');
const { emitRechargeUpdated } = require('./socketService');

const VALID_FINAL_STATUSES = new Set(['SUCCESS', 'FAILED', 'PENDING']);

/**
 * Atomically credit a user's wallet inside an existing DB transaction
 * and append a wallet_ledger entry (CREDIT, REFUND, or COMMISSION).
 */
function resolveWalletTxnType(type, txnType = null, remark = null) {
  if (typeof txnType === 'string' && txnType.trim() !== '') {
    return txnType.trim().toUpperCase().slice(0, 32);
  }
  const upperType = String(type || '').trim().toUpperCase();
  if (upperType === 'COMMISSION') return 'COMMISSION';
  if (upperType === 'REFUND') return 'RECHARGE_REFUND';
  if (upperType === 'DEBIT') return 'RECHARGE_DEBIT';
  if (upperType === 'RE_DEBIT') return 'RE_DEBIT';
  if (upperType === 'CREDIT') {
    const r = String(remark || '').toLowerCase();
    if (r.includes('udhaar') || r.includes('credit') || r.includes('dues')) {
      return 'CREDIT_GIVEN';
    }
    return 'FUND_LOAD';
  }
  return upperType || 'OTHER';
}

async function creditUserWallet(
  conn,
  { userId, txnId = null, type, txnType = null, amount, remark = null }
) {
  const cleanAmount = Number(Number.parseFloat(amount || 0).toFixed(4));
  if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
    return null;
  }

  await conn.execute('UPDATE users SET wallet_balance = wallet_balance + ? WHERE id = ?', [
    cleanAmount,
    userId,
  ]);

  const [userRows] = await conn.execute('SELECT wallet_balance FROM users WHERE id = ?', [userId]);
  const closingBalance = Number(Number.parseFloat(userRows[0].wallet_balance || 0).toFixed(4));
  const openingBalance = Number((closingBalance - cleanAmount).toFixed(4));
  const resolvedTxnType = resolveWalletTxnType(type, txnType, remark);

  await conn.execute(
    `INSERT INTO wallet_ledger (user_id, txn_id, type, txn_type, amount, opening_balance, closing_balance, remark)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [userId, txnId, type, resolvedTxnType, cleanAmount, openingBalance, closingBalance, remark]
  );

  return {
    amount: cleanAmount,
    opening_balance: openingBalance,
    closing_balance: closingBalance,
  };
}

function buildAutoResolveRemark(source, finalStatus, opTxnId, customRemark = null) {
  if (customRemark && String(customRemark).trim() !== '') {
    return String(customRemark).trim().slice(0, 500);
  }
  const prefix = source && source !== 'auto' ? `Auto-resolved by ${source}` : 'Auto-resolved';
  if (finalStatus === 'SUCCESS') {
    return `${prefix}: SUCCESS | OP Txn ID: ${opTxnId || 'N/A'}`;
  }
  return `${prefix}: FAILED & Refunded`;
}

async function recordVendorLedgerChange(
  conn,
  { vendorId, txnType, amount, utrRef = null, remark = null, createdBy = null }
) {
  const cleanVendorId = Number(vendorId);
  const cleanAmount = Math.round(Number(amount) * 100) / 100;
  if (!Number.isInteger(cleanVendorId) || cleanVendorId <= 0 || !Number.isFinite(cleanAmount) || cleanAmount <= 0) {
    return null;
  }

  const [vRows] = await conn.execute(
    'SELECT balance_inr FROM vendors WHERE id = ? FOR UPDATE',
    [cleanVendorId]
  );
  if (vRows.length === 0) {
    return null;
  }

  const openingBal = Math.round(Number(vRows[0].balance_inr || 0) * 100) / 100;
  const delta = txnType === 'RECHARGE_REFUND' ? cleanAmount : -cleanAmount;
  const closingBal = Math.round((openingBal + delta) * 100) / 100;

  await conn.execute(
    'UPDATE vendors SET balance_inr = ?, vendor_balance = ? WHERE id = ?',
    [closingBal, closingBal, cleanVendorId]
  );

  await conn.execute(
    `INSERT INTO vendor_transactions (vendor_id, txn_type, amount, opening_bal, closing_bal, utr_ref, remark, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [cleanVendorId, txnType, cleanAmount, openingBal, closingBal, utrRef, remark, createdBy]
  );

  return { opening_bal: openingBal, closing_bal: closingBal };
}

/**
 * Resolve any PENDING complaints linked to a finalized transaction.
 */
async function autoResolvePendingComplaints(
  txnId,
  finalStatus,
  opTxnId = null,
  source = 'cron',
  conn = pool,
  customRemark = null
) {
  if (finalStatus !== 'SUCCESS' && finalStatus !== 'FAILED') {
    return 0;
  }
  const remark = buildAutoResolveRemark(source, finalStatus, opTxnId, customRemark);
  const [result] = await conn.execute(
    `UPDATE complaints
     SET status = 'RESOLVED', admin_remark = ?
     WHERE txn_id = ? AND status = 'PENDING'`,
    [remark, txnId]
  );
  return Number(result.affectedRows || 0);
}

/**
 * Atomically update a transaction's status (with row-level lock),
 * refund wallet on FAILED, and credit operator margin commission on SUCCESS.
 */
async function finalizeTransaction(
  txnId,
  finalStatus,
  opRefId = null,
  allowedCurrentStatuses = ['PROCESSING', 'ACCEPTED', 'PENDING'],
  vendorId = null,
  extraFields = {}
) {
  if (!VALID_FINAL_STATUSES.has(finalStatus)) {
    throw new Error(`Invalid transaction status: ${finalStatus}`);
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [txnRows] = await conn.execute(
      `SELECT status, user_id, vendor_id, stock_id, mobile, operator, amount,
              vendor_margin, user_margin, commission_amt, charged_amt,
              net_debit, user_comm, retailer_comm_amount, vendor_margin_amount,
              op_ref_id, op_txn_id
       FROM transactions WHERE txn_id = ? FOR UPDATE`,
      [txnId]
    );

    if (txnRows.length === 0) {
      await conn.rollback();
      return { found: false, updated: false, txn_id: txnId };
    }

    const row = txnRows[0];
    if (!allowedCurrentStatuses.includes(row.status)) {
      await conn.rollback();
      return {
        found: true,
        updated: false,
        skipped: true,
        txn_id: txnId,
        status: row.status,
        op_ref_id: row.op_ref_id,
        op_txn_id: row.op_txn_id,
      };
    }

    const statusMsg =
      typeof extraFields?.statusMsg === 'string' && extraFields.statusMsg !== ''
        ? extraFields.statusMsg
        : null;
    const vendorTxnId = extraFields?.vendorTxnId || null;
    const opTxnId = extraFields?.opTxnId || opRefId || null;
    const setResTime = extraFields?.setResTime ? 1 : 0;
    const updatedBy =
      typeof extraFields?.updatedBy === 'string' && extraFields.updatedBy.trim() !== ''
        ? extraFields.updatedBy.trim().slice(0, 100)
        : null;

    const allowedPlaceholders = allowedCurrentStatuses.map(() => '?').join(', ');
    const [updateRes] = await conn.execute(
      `UPDATE transactions
       SET status = ?,
           op_ref_id = COALESCE(?, op_ref_id),
           vendor_id = COALESCE(?, vendor_id),
           res_time = IF(? = 1, NOW(), res_time),
           status_msg = CASE WHEN ? IS NOT NULL THEN CONCAT(COALESCE(status_msg, ''), ?) ELSE status_msg END,
           vendor_txn_id = COALESCE(?, vendor_txn_id),
           op_txn_id = COALESCE(?, op_txn_id),
           updated_by = COALESCE(?, updated_by)
       WHERE txn_id = ? AND status IN (${allowedPlaceholders})`,
      [
        finalStatus,
        opRefId,
        vendorId,
        setResTime,
        statusMsg,
        statusMsg,
        vendorTxnId,
        opTxnId,
        updatedBy,
        txnId,
        ...allowedCurrentStatuses,
      ]
    );

    if (Number(updateRes.affectedRows || 0) === 0) {
      await conn.rollback();
      return {
        found: true,
        updated: false,
        skipped: true,
        txn_id: txnId,
        status: row.status,
        op_ref_id: row.op_ref_id,
        op_txn_id: row.op_txn_id,
      };
    }

    let commissionCredited = 0;
    let vendorMarginPercent = 0;
    let vendorMarginAmount = 0;
    let retailerCommPercent = 0;
    let retailerCommAmount = 0;
    let netProfitAmount = 0;

    if (finalStatus === 'FAILED') {
      const storedCharged = Number.parseFloat(row.charged_amt || 0);
      const storedNetDebit = Number.parseFloat(row.net_debit || 0);
      const refundAmount =
        storedCharged > 0
          ? Number(storedCharged.toFixed(4))
          : storedNetDebit > 0
          ? Number(storedNetDebit.toFixed(4))
          : Number(Number.parseFloat(row.amount || 0).toFixed(4));

      await creditUserWallet(conn, {
        userId: row.user_id,
        txnId,
        type: 'REFUND',
        txnType: 'RECHARGE_REFUND',
        amount: refundAmount,
        remark: `Recharge Failed Refund: ${row.operator} ${row.mobile} (${txnId})`,
      });

      await conn.execute(
        `UPDATE transactions
         SET net_debit = 0.0000,
             charged_amt = 0.0000,
             commission_amt = 0.0000,
             user_comm = 0.0000,
             retailer_comm_amount = 0.0000,
             vendor_comm = 0.0000,
             vendor_margin_amount = 0.0000,
             net_profit_amount = 0.0000,
             admin_profit = 0.0000
         WHERE txn_id = ?`,
        [txnId]
      );

      if (row.stock_id && ['INITIATED', 'ACCEPTED', 'PROCESSING', 'PENDING'].includes(row.status)) {
        await restoreStockInTx(conn, { stockId: row.stock_id, amount: row.amount });
      }

      const effectiveVendorId = vendorId ?? row.vendor_id ?? null;
      if (row.status === 'SUCCESS' && effectiveVendorId) {
        const netVendorRefund = Math.max(
          0,
          Number((Number(row.amount) - Number(row.vendor_margin_amount || 0)).toFixed(4))
        );
        await recordVendorLedgerChange(conn, {
          vendorId: effectiveVendorId,
          txnType: 'RECHARGE_REFUND',
          amount: netVendorRefund,
          utrRef: opTxnId || txnId,
          remark: `Recharge failed refund: ${row.operator} ${row.mobile} (${txnId})`,
        });
      }
    } else if (finalStatus === 'SUCCESS') {
      const operatorCode = String(row.operator || '').trim().toUpperCase();
      if (row.stock_id && ['INITIATED', 'ACCEPTED', 'PROCESSING', 'PENDING'].includes(row.status)) {
        await restoreStockInTx(conn, { stockId: row.stock_id, amount: row.amount });
      }

      const effectiveVendorId = vendorId ?? row.vendor_id ?? null;
      const amountVal = Number(Number.parseFloat(row.amount || 0).toFixed(4));
      let effectiveVendorMargin = parseFloatMargin(row.vendor_margin);
      const alreadyLockedSnapshot =
        Number.parseFloat(row.charged_amt || 0) > 0 ||
        (row.vendor_margin !== null && row.vendor_margin !== undefined && effectiveVendorMargin > 0);

      if (!alreadyLockedSnapshot && effectiveVendorId && operatorCode) {
        const [vMarginRows] = await conn.execute(
          `SELECT COALESCE(vendor_margin, vendor_margin_percent, 0) AS vendor_margin_percent
           FROM vendor_operator_margins
           WHERE vendor_id = ? AND UPPER(TRIM(COALESCE(NULLIF(operator_id, ''), operator_code))) = ?
           ORDER BY COALESCE(vendor_margin, vendor_margin_percent, 0) DESC, id ASC
           LIMIT 1`,
          [effectiveVendorId, operatorCode]
        );
        const dbVendorPct =
          vMarginRows.length > 0 ? parseFloatMargin(vMarginRows[0].vendor_margin_percent) : 0;
        if (dbVendorPct > 0 && effectiveVendorMargin <= 0) {
          effectiveVendorMargin = dbVendorPct;
        }
      }

      const alreadyDeductedCharged = Number.parseFloat(row.charged_amt || 0) > 0;
      const calc = calculateRechargeFinancials(amountVal, effectiveVendorMargin);

      vendorMarginPercent = effectiveVendorMargin;
      vendorMarginAmount = calc.vendor_comm;

      if (alreadyDeductedCharged) {
        // User wallet was already debited strictly at charged_amt = amount - commission_amt at intake
        retailerCommPercent = Number(Number.parseFloat(row.user_margin || 0).toFixed(4));
        retailerCommAmount = Number(Number.parseFloat(row.commission_amt || 0).toFixed(4));
      } else {
        retailerCommPercent = calc.user_margin;
        retailerCommAmount = calc.commission_amt;
        if (retailerCommAmount > 0) {
          await creditUserWallet(conn, {
            userId: row.user_id,
            txnId,
            type: 'COMMISSION',
            txnType: 'COMMISSION',
            amount: retailerCommAmount,
            remark: `Commission (${retailerCommPercent.toFixed(2)}%) on ${operatorCode} ${row.mobile}`,
          });
          commissionCredited = retailerCommAmount;
        }
      }

      netProfitAmount = Number((vendorMarginAmount - retailerCommAmount).toFixed(4));
      const netDebitAmount = alreadyDeductedCharged
        ? Number(Number.parseFloat(row.charged_amt).toFixed(4))
        : Number(Math.max(0, amountVal - retailerCommAmount).toFixed(4));

      await conn.execute(
        `UPDATE transactions
         SET vendor_margin = ?,
             user_margin = ?,
             commission_amt = ?,
             charged_amt = ?,
             vendor_margin_percent = ?,
             vendor_margin_amount = ?,
             retailer_comm_percent = ?,
             retailer_comm_amount = ?,
             net_profit_amount = ?,
             user_comm = ?,
             vendor_comm = ?,
             net_debit = ?,
             admin_profit = ?
         WHERE txn_id = ?`,
        [
          vendorMarginPercent,
          retailerCommPercent,
          retailerCommAmount,
          netDebitAmount,
          vendorMarginPercent,
          vendorMarginAmount,
          retailerCommPercent,
          retailerCommAmount,
          netProfitAmount,
          retailerCommAmount,
          vendorMarginAmount,
          netDebitAmount,
          netProfitAmount,
          txnId,
        ]
      );

      if (effectiveVendorId) {
        const netVendorDebit = Math.max(
          0,
          Number((amountVal - vendorMarginAmount).toFixed(4))
        );
        await recordVendorLedgerChange(conn, {
          vendorId: effectiveVendorId,
          txnType: 'RECHARGE_DEBIT',
          amount: netVendorDebit,
          utrRef: opTxnId || txnId,
          remark: `Recharge debit: ${row.operator} ${row.mobile} (${txnId})`,
        });
      }
    }

    let resolvedComplaints = 0;
    if (
      extraFields?.autoResolveComplaintsSource &&
      (finalStatus === 'SUCCESS' || finalStatus === 'FAILED')
    ) {
      resolvedComplaints = await autoResolvePendingComplaints(
        txnId,
        finalStatus,
        opTxnId,
        extraFields.autoResolveComplaintsSource,
        conn,
        extraFields.customComplaintRemark || null
      );
    }

    await conn.commit();
    if (finalStatus === 'FAILED') {
      await releaseDuplicateGuard({
        userId: row.user_id,
        mobile: row.mobile,
        operator: row.operator,
        amount: row.amount,
      });
    }
    if (finalStatus === 'SUCCESS' || finalStatus === 'FAILED') {
      scheduleUserCallback(txnId);
    }
    await emitRechargeUpdated({
      txnId,
      userId: row.user_id,
      refunded: finalStatus === 'FAILED',
    });
    return {
      found: true,
      updated: true,
      txn_id: txnId,
      status: finalStatus,
      op_ref_id: opRefId ?? row.op_ref_id,
      op_txn_id: opTxnId ?? row.op_ref_id,
      refunded: finalStatus === 'FAILED',
      commission_credited: commissionCredited,
      resolved_complaints: resolvedComplaints,
    };
  } catch (err) {
    try {
      await conn.rollback();
    } catch (_) {
      // Ignore rollback errors
    }
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = {
  creditUserWallet,
  finalizeTransaction,
  autoResolvePendingComplaints,
};
