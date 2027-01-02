const crypto = require('crypto');
const pool = require('../config/db');
const { rechargeQueue } = require('../config/queue');
const { checkAndSendLowBalanceAlert } = require('./whatsappService');
const { acquireDuplicateGuard, releaseDuplicateGuard } = require('./dupGuard');
const {
  PLATFORM_SPREAD_PERCENT,
  StockValidationError,
  parseFloatMargin,
  calculateRechargeFinancials,
  reserveAndDeductStockInTx,
} = require('./stockService');
const { buildRoutingPlan } = require('./routingService');
const { getBlockBelowSpreadSetting } = require('./vendorMarginService');
const { emitRechargeUpdated } = require('./socketService');
const { ensureDispatchColumns } = require('./dispatchService');

class RechargeRequestError extends Error {
  constructor(statusCode, status, message, extra = {}, errorCode = null) {
    super(message);
    this.statusCode = statusCode;
    this.status = status;
    this.errorCode = errorCode || status;
    this.extra = extra;
  }
}

/**
 * Shared atomic recharge intake: checks user status, global/operator switches,
 * 2-minute duplicate guard, optional client_req_id idempotency, atomic wallet debit,
 * transaction & ledger inserts, and BullMQ enqueue.
 */
async function executeRechargeRequest({
  userId,
  isUserActive,
  isUserLocked = false,
  blockAmount = 0,
  creditLimit = 0,
  mobile,
  operator,
  circle = null,
  amount,
  userReqId = null,
  clientTxnId = null,
}) {
  const cleanMobile = String(mobile || '').trim();
  const operatorCode = String(operator || '').trim().toUpperCase();
  const cleanAmount = Math.round(Number(amount) * 100) / 100;

  const dupGuard = await acquireDuplicateGuard({
    userId,
    mobile: cleanMobile,
    operator: operatorCode,
    amount: cleanAmount,
  });

  if (!dupGuard.acquired && !dupGuard.fallbackToDb) {
    throw new RechargeRequestError(
      409,
      'DUPLICATE',
      'Duplicate recharge request within 60 seconds. Please wait or retry after failure.',
      {},
      'DUPLICATE_REQUEST'
    );
  }

  let conn;
  let transactionCommitted = false;

  try {
    await ensureDispatchColumns();

    if (!isUserActive) {
      throw new RechargeRequestError(
        403,
        'FORBIDDEN',
        'Your account/recharge access is paused by Admin.',
        {},
        'ACCOUNT_PAUSED'
      );
    }

    if (isUserLocked) {
      throw new RechargeRequestError(
        403,
        'FORBIDDEN',
        'Your account is locked by Admin.',
        {},
        'ACCOUNT_LOCKED'
      );
    }

    const [globalRows] = await pool.execute(
      "SELECT setting_value FROM system_settings WHERE setting_key = 'global_recharge_enabled' LIMIT 1"
    );
    if (globalRows.length > 0 && String(globalRows[0].setting_value) === '0') {
      throw new RechargeRequestError(
        503,
        'SERVICE_PAUSED',
        'Recharge service is temporarily paused by Admin.',
        {},
        'SERVICE_PAUSED'
      );
    }

    const [opRows] = await pool.execute(
      'SELECT is_enabled FROM operator_switches WHERE operator_code = ? LIMIT 1',
      [operatorCode]
    );
    if (opRows.length > 0 && Number(opRows[0].is_enabled) === 0) {
      throw new RechargeRequestError(
        503,
        'OPERATOR_STOPPED',
        `${operatorCode} recharge is currently stopped.`,
        {},
        'OPERATOR_STOPPED'
      );
    }

    const rawClientRef = clientTxnId ?? userReqId;
    const cleanClientTxnId =
      typeof rawClientRef === 'string' && rawClientRef.trim() !== ''
        ? rawClientRef.trim().slice(0, 100)
        : null;
    const cleanUserReqId = cleanClientTxnId ? cleanClientTxnId.slice(0, 64) : null;

    if (cleanClientTxnId) {
      const [existingReqRows] = await pool.execute(
        `SELECT txn_id, our_txn_id, client_txn_id, user_req_id, status
         FROM transactions
         WHERE user_id = ? AND (client_txn_id = ? OR user_req_id = ?)
         LIMIT 1`,
        [userId, cleanClientTxnId, cleanUserReqId]
      );
      if (existingReqRows.length > 0) {
        throw new RechargeRequestError(
          409,
          'DUPLICATE',
          `Duplicate client_txn_id "${cleanClientTxnId}"`,
          {
            existing_txn_id: existingReqRows[0].txn_id,
            our_txn_id: existingReqRows[0].our_txn_id,
            client_txn_id: existingReqRows[0].client_txn_id || existingReqRows[0].user_req_id,
          },
          'DUPLICATE_REQUEST'
        );
      }
    }

    // MySQL fallback duplicate guard (excludes FAILED so genuine failures can retry immediately)
    const [dupRows] = await pool.execute(
      `SELECT txn_id, our_txn_id, status
       FROM transactions
       WHERE user_id = ?
         AND mobile = ?
         AND operator = ?
         AND amount = ?
         AND status IN ('INITIATED', 'ACCEPTED', 'PENDING', 'PROCESSING', 'SUCCESS')
         AND created_at >= DATE_SUB(NOW(), INTERVAL 60 SECOND)
       LIMIT 1`,
      [userId, cleanMobile, operatorCode, cleanAmount]
    );

    if (dupRows.length > 0) {
      throw new RechargeRequestError(
        409,
        'DUPLICATE',
        'Duplicate recharge request for the same mobile and amount within 60 seconds',
        {
          existing_txn_id: dupRows[0].txn_id,
          our_txn_id: dupRows[0].our_txn_id,
        },
        'DUPLICATE_REQUEST'
      );
    }

    const txnId = `TXN${Date.now()}${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const ourTxnId = `OUR${Date.now()}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const cleanCircle =
      typeof circle === 'string' && circle.trim() !== '' ? circle.trim().slice(0, 50) : null;

    conn = await pool.getConnection();
    await conn.beginTransaction();

    let stockReservation = null;
    try {
      stockReservation = await reserveAndDeductStockInTx(conn, {
        operator: operatorCode,
        circle: cleanCircle,
        amount: cleanAmount,
      });
    } catch (stockErr) {
      await conn.rollback();
      if (stockErr instanceof StockValidationError) {
        throw new RechargeRequestError(
          stockErr.statusCode,
          stockErr.status,
          stockErr.message,
          stockErr.extra,
          stockErr.errorCode
        );
      }
      throw stockErr;
    }

    // Pre-hit highest-margin healthy vendor check + spread protection
    const preHitPlan = await buildRoutingPlan({
      user_id: userId,
      operator: operatorCode,
      circle: cleanCircle || 'ALL',
      amount: cleanAmount,
      executor: conn,
    });

    if (preHitPlan.insufficientVendorBalance) {
      await conn.rollback();
      throw new RechargeRequestError(
        503,
        'VENDOR_LOW_BALANCE',
        'All active vendors currently have insufficient balance for this recharge amount.',
        {},
        'VENDOR_INSUFFICIENT_BALANCE'
      );
    }

    const selectedVendor = preHitPlan.candidates?.[0] || null;
    let rawVendorMargin = parseFloatMargin(
      stockReservation.vendor_margin ?? stockReservation.margin_percent
    );
    if (selectedVendor) {
      const selectedVendorMargin = parseFloatMargin(
        selectedVendor.vendor_margin ?? selectedVendor.vendor_margin_percent
      );
      if (selectedVendorMargin > 0 || rawVendorMargin <= 0) {
        rawVendorMargin = selectedVendorMargin;
      } else if (selectedVendor.vendor_margin !== undefined && selectedVendor.vendor_margin !== null) {
        // Respect explicit low vendor margin (< 1%) on selected vendor rather than masking it
        rawVendorMargin = selectedVendorMargin;
      }
    }

    const blockBelowSpread = await getBlockBelowSpreadSetting(conn);
    if (blockBelowSpread && rawVendorMargin < PLATFORM_SPREAD_PERCENT) {
      await conn.rollback();
      throw new RechargeRequestError(
        400,
        'BLOCKED',
        `Recharge blocked by spread protection: live vendor margin (${rawVendorMargin.toFixed(
          2
        )}%) is below ${PLATFORM_SPREAD_PERCENT.toFixed(1)}% platform spread.`,
        {
          vendor_margin: rawVendorMargin,
          min_required_margin: PLATFORM_SPREAD_PERCENT,
          vendor_id: selectedVendor?.id || null,
        },
        'BELOW_PLATFORM_SPREAD'
      );
    }

    const financials = calculateRechargeFinancials(cleanAmount, rawVendorMargin);
    const {
      vendor_margin: vendorMargin,
      user_margin: userMargin,
      commission_amt: commissionAmt,
      charged_amt: chargedAmt,
      vendor_comm: vendorComm,
      admin_profit: adminProfit,
    } = financials;

    const minKeepBalance = Math.max(0, Number(blockAmount || 0)) - Math.max(0, Number(creditLimit || 0));
    const [updateResult] = await conn.execute(
      'UPDATE users SET wallet_balance = wallet_balance - ? WHERE id = ? AND (wallet_balance - ?) >= ?',
      [chargedAmt, userId, chargedAmt, minKeepBalance]
    );

    if (updateResult.affectedRows === 0) {
      await conn.rollback();
      throw new RechargeRequestError(
        402,
        'FAILED',
        'Your wallet balance is insufficient for this recharge.',
        {},
        'INSUFFICIENT_BALANCE'
      );
    }

    const [userRows] = await conn.execute('SELECT wallet_balance FROM users WHERE id = ?', [userId]);
    const closingBalance = Number(Number.parseFloat(userRows[0].wallet_balance || 0).toFixed(4));
    const openingBalance = Number((closingBalance + chargedAmt).toFixed(4));

    await conn.execute(
      `INSERT INTO transactions (
         txn_id, user_id, mobile, operator, circle, amount,
         vendor_margin, user_margin, commission_amt, charged_amt,
         vendor_margin_percent, vendor_margin_amount,
         retailer_comm_percent, retailer_comm_amount, net_profit_amount,
         user_comm, vendor_comm, net_debit, admin_profit,
         stock_id, status, req_time, our_txn_id, user_req_id, client_txn_id
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PROCESSING', NOW(), ?, ?, ?)`,
      [
        txnId,
        userId,
        cleanMobile,
        operatorCode,
        cleanCircle,
        cleanAmount,
        vendorMargin,
        userMargin,
        commissionAmt,
        chargedAmt,
        vendorMargin,
        vendorComm,
        userMargin,
        commissionAmt,
        adminProfit,
        commissionAmt,
        vendorComm,
        chargedAmt,
        adminProfit,
        stockReservation.stock_id,
        ourTxnId,
        cleanUserReqId,
        cleanClientTxnId,
      ]
    );

    await conn.execute(
      `INSERT INTO wallet_ledger (user_id, txn_id, type, txn_type, amount, opening_balance, closing_balance, remark)
       VALUES (?, ?, 'DEBIT', 'RECHARGE_DEBIT', ?, ?, ?, ?)`,
      [
        userId,
        txnId,
        chargedAmt,
        openingBalance,
        closingBalance,
        `Recharge Debit: ${operatorCode} ${cleanMobile} (Amt ₹${cleanAmount}, Margin ${userMargin}%)`,
      ]
    );

    await conn.commit();
    transactionCommitted = true;

    await rechargeQueue.add(
      'process-recharge',
      {
        txn_id: txnId,
        user_id: userId,
        mobile: cleanMobile,
        operator: operatorCode,
        circle: cleanCircle,
        amount: cleanAmount,
        our_txn_id: ourTxnId,
        preferred_vendor_id: selectedVendor?.id || null,
      },
      { jobId: txnId }
    );

    try {
      await checkAndSendLowBalanceAlert(userId);
    } catch (alertErr) {
      console.error('[WA-Alert] Error checking low balance:', alertErr.message);
    }

    emitRechargeUpdated({
      txnId,
      userId,
      walletBalance: closingBalance,
    }).catch(() => {});

    return {
      txn_id: txnId,
      our_txn_id: ourTxnId,
      client_txn_id: cleanClientTxnId,
      user_req_id: cleanUserReqId,
      user_id: userId,
      mobile: cleanMobile,
      operator: operatorCode,
      circle: cleanCircle,
      amount: cleanAmount,
      user_margin: userMargin,
      commission_amt: commissionAmt,
      charged_amt: chargedAmt,
      status: 'PROCESSING',
      closing_balance: closingBalance,
    };
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_) {
        // Ignore rollback error if already committed
      }
    }
    if (dupGuard.acquired && !transactionCommitted) {
      await releaseDuplicateGuard({
        userId,
        mobile: cleanMobile,
        operator: operatorCode,
        amount: cleanAmount,
      });
    }
    throw err;
  } finally {
    if (conn) conn.release();
  }
}

module.exports = {
  RechargeRequestError,
  executeRechargeRequest,
};
