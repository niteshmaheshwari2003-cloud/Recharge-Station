const path = require('path');
const cron = require('node-cron');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });

const pool = require('./config/db');
const { connection } = require('./config/queue');
const { autoResolvePendingComplaints } = require('./services/settlement');
const { checkVendorTransactionStatus } = require('./services/statusCheckService');

let isCheckingTxns = false;
let isCheckingComplaints = false;

/**
 * Poll the supplier status API for PENDING transactions older than 1 minute
 * and settle each to SUCCESS or FAILED (with atomic wallet refund on FAILED).
 */
async function checkPendingTransactions() {
  if (isCheckingTxns) {
    return;
  }

  isCheckingTxns = true;
  try {
    const [pendingRows] = await pool.execute(
      `SELECT txn_id, vendor_id, our_txn_id, vendor_txn_id, op_ref_id, op_txn_id
       FROM transactions
       WHERE status = 'PENDING'
         AND created_at <= DATE_SUB(NOW(), INTERVAL 1 MINUTE)
       ORDER BY created_at ASC
       LIMIT 100`
    );

    if (pendingRows.length === 0) {
      return;
    }

    console.log(`[StatusCron] Checking ${pendingRows.length} pending transaction(s)...`);

    for (const row of pendingRows) {
      try {
        const outcome = await checkVendorTransactionStatus(row, { source: 'cron' });
        if (outcome.settled || outcome.resolved_complaints > 0) {
          console.log(`[StatusCron] Processed ${row.txn_id}:`, outcome);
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

        const outcome = await checkVendorTransactionStatus(row, { source: 'cron' });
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
  emitCronHeartbeat();
  setInterval(emitCronHeartbeat, 30000);
  console.log('Status check cron scheduled (txns every 1m, pending complaints every 5m)');
  return { txnTask, complaintTask };
}

if (require.main === module) {
  startStatusCron();
}

module.exports = {
  checkVendorTransactionStatus,
  checkPendingTransactions,
  checkPendingComplaints,
  startStatusCron,
};
