const path = require('path');
const cron = require('node-cron');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });

const pool = require('./config/db');
const { connection } = require('./config/queue');
const { autoResolvePendingComplaints } = require('./services/settlement');
const { checkVendorTransactionStatus } = require('./services/statusCheckService');
const { generateMonthlyInvoices } = require('./services/invoiceService');

let isCheckingTxns = false;
let isCheckingComplaints = false;

function getStatusCheckConfig() {
  const minAgeMinutes = Math.max(1, Number(process.env.STATUS_CHECK_MIN_AGE_MINUTES) || 1);
  const maxAgeHours = Math.max(1, Number(process.env.STATUS_CHECK_MAX_AGE_HOURS) || 24);
  const maxRetries = Math.max(1, Number(process.env.STATUS_CHECK_MAX_RETRIES) || 60);
  return { minAgeMinutes, maxAgeHours, maxRetries };
}

/**
 * Mark PENDING transactions that exceeded max age or max retry limit for manual Admin review
 * so the background cron stops polling them automatically.
 */
async function flagExpiredPendingForManualReview(maxAgeHours, maxRetries) {
  const [res] = await pool.execute(
    `UPDATE transactions
     SET manual_review_required = 1,
         status_msg = CONCAT(COALESCE(status_msg, ''), '|manual-review=max-age-or-retries-exceeded')
     WHERE status = 'PENDING'
       AND manual_review_required = 0
       AND (
         created_at < DATE_SUB(NOW(), INTERVAL ? HOUR)
         OR status_check_count >= ?
       )`,
    [maxAgeHours, maxRetries]
  );

  if (res.affectedRows > 0) {
    console.warn(
      `[StatusCron] Flagged ${res.affectedRows} stale PENDING transaction(s) for manual Admin review (maxAge=${maxAgeHours}h, maxRetries=${maxRetries}).`
    );
  }
  return res.affectedRows;
}

/**
 * Poll the assigned vendor status API every 60 seconds for PENDING transactions
 * older than 1 minute and within the configured max age / max retry limits.
 * Settles each to SUCCESS or FAILED (via the shared atomic callback handler).
 */
async function checkPendingTransactions() {
  if (isCheckingTxns) {
    return;
  }

  isCheckingTxns = true;
  try {
    const { minAgeMinutes, maxAgeHours, maxRetries } = getStatusCheckConfig();

    await flagExpiredPendingForManualReview(maxAgeHours, maxRetries);

    const [pendingRows] = await pool.execute(
      `SELECT txn_id, vendor_id, our_txn_id, vendor_txn_id, op_ref_id, op_txn_id, status_check_count
       FROM transactions
       WHERE status = 'PENDING'
         AND manual_review_required = 0
         AND created_at <= DATE_SUB(NOW(), INTERVAL ? MINUTE)
         AND created_at >= DATE_SUB(NOW(), INTERVAL ? HOUR)
         AND status_check_count < ?
       ORDER BY created_at ASC
       LIMIT 100`,
      [minAgeMinutes, maxAgeHours, maxRetries]
    );

    if (pendingRows.length === 0) {
      return;
    }

    console.log(`[StatusCron] Checking ${pendingRows.length} pending transaction(s)...`);

    for (const row of pendingRows) {
      try {
        const nextRetryCount = Number(row.status_check_count || 0) + 1;
        await pool.execute(
          `UPDATE transactions
           SET status_check_count = ?,
               last_status_check_at = NOW()
           WHERE txn_id = ? AND status = 'PENDING'`,
          [nextRetryCount, row.txn_id]
        );

        const outcome = await checkVendorTransactionStatus(row, { source: 'cron' });
        if (outcome.settled || outcome.resolved_complaints > 0) {
          console.log(`[StatusCron] Processed ${row.txn_id}:`, outcome);
        } else if (outcome.status === 'PENDING' && nextRetryCount >= maxRetries) {
          await pool.execute(
            `UPDATE transactions
             SET manual_review_required = 1,
                 status_msg = CONCAT(COALESCE(status_msg, ''), '|manual-review=max-retries-reached')
             WHERE txn_id = ? AND status = 'PENDING' AND manual_review_required = 0`,
            [row.txn_id]
          );
          console.warn(
            `[StatusCron] Reached max retries (${maxRetries}) for ${row.txn_id}; flagged for manual Admin review.`
          );
        }
      } catch (err) {
        console.error(`[StatusCron] Error checking ${row.txn_id}:`, err.message);
      }
    }
  } catch (err) {
    console.error('[StatusCron] Query error:', err.message);
  } finally {
    isCheckingTxns = false;
  }
}

/**
 * Check all PENDING complaints (< 24h old), re-check vendor status for their
 * transactions, settle transactions, and auto-resolve complaints.
 */
async function checkPendingComplaints() {
  if (isCheckingComplaints) {
    return;
  }

  isCheckingComplaints = true;
  try {
    const [complaintRows] = await pool.execute(
      `SELECT c.id AS complaint_id, c.txn_id,
              t.status AS txn_status, t.vendor_id, t.our_txn_id, t.vendor_txn_id, t.op_ref_id, t.op_txn_id
       FROM complaints c
       JOIN transactions t ON t.txn_id = c.txn_id
       WHERE c.status = 'PENDING'
         AND c.created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)
       ORDER BY c.created_at ASC
       LIMIT 100`
    );

    if (complaintRows.length === 0) {
      return;
    }

    console.log(`[ComplaintCron] Checking ${complaintRows.length} pending complaint(s)...`);

    const processedTxns = new Set();
    for (const row of complaintRows) {
      if (processedTxns.has(row.txn_id)) {
        continue;
      }
      processedTxns.add(row.txn_id);

      try {
        if (row.txn_status === 'SUCCESS') {
          const resolved = await autoResolvePendingComplaints(
            row.txn_id,
            row.txn_status,
            row.op_txn_id || row.op_ref_id,
            'cron'
          );
          if (resolved > 0) {
            console.log(
              `[ComplaintCron] Auto-resolved ${resolved} complaint(s) for settled ${row.txn_id} (${row.txn_status})`
            );
          }
          continue;
        }

        const outcome = await checkVendorTransactionStatus(row, {
          source: 'cron',
          allowLateSuccessReDebit: true,
        });
        if (outcome.settled || outcome.re_debited || outcome.resolved_complaints > 0) {
          console.log(`[ComplaintCron] Settled & auto-resolved ${row.txn_id}:`, outcome);
        }
      } catch (err) {
        console.error(`[ComplaintCron] Error checking complaint #${row.complaint_id}:`, err.message);
      }
    }
  } catch (err) {
    console.error('[ComplaintCron] Query error:', err.message);
  } finally {
    isCheckingComplaints = false;
  }
}

function emitCronHeartbeat() {
  connection
    .set(
      'service:heartbeat:cron',
      JSON.stringify({
        pid: process.pid,
        updated_at: new Date().toISOString(),
      }),
      'EX',
      90
    )
    .catch(() => {});
}

function startStatusCron() {
  const txnTask = cron.schedule('* * * * *', () => {
    emitCronHeartbeat();
    checkPendingTransactions();
  });
  const complaintTask = cron.schedule('*/5 * * * *', () => {
    emitCronHeartbeat();
    checkPendingComplaints();
  });
  const monthlyInvoiceTask = cron.schedule('5 0 1 * *', () => {
    generateMonthlyInvoices().catch((err) => {
      console.error('[MonthlyInvoiceCron] Failed to generate previous month invoices:', err.message);
    });
  });
  emitCronHeartbeat();
  setInterval(emitCronHeartbeat, 30000);
  console.log(
    'Status check cron scheduled (txns every 60s, pending complaints every 5m, monthly invoices 1st 00:05)'
  );
  return { txnTask, complaintTask, monthlyInvoiceTask };
}

if (require.main === module) {
  startStatusCron();
}

module.exports = {
  getStatusCheckConfig,
  flagExpiredPendingForManualReview,
  checkVendorTransactionStatus,
  checkPendingTransactions,
  checkPendingComplaints,
  startStatusCron,
};
