const pool = require('../config/db');

const DEFAULT_VENDOR_DISPATCH_CONCURRENCY = 12;
const VENDOR_DISPATCH_CONCURRENCY = Math.min(
  15,
  Math.max(
    10,
    Number(process.env.VENDOR_DISPATCH_CONCURRENCY) || DEFAULT_VENDOR_DISPATCH_CONCURRENCY
  )
);
const VENDOR_HTTP_TIMEOUT_MS = Math.min(
  30000,
  Math.max(5000, Number(process.env.VENDOR_HTTP_TIMEOUT_MS) || 15000)
);

let ensureColumnsPromise = null;

/**
 * Safely ensure dispatch tracking columns exist on `transactions`:
 * - api_sent_at (DATETIME NULL)
 * - vendor_request_payload (TEXT NULL)
 * - last_error (TEXT NULL)
 */
async function ensureDispatchColumns() {
  if (ensureColumnsPromise) return ensureColumnsPromise;
  ensureColumnsPromise = (async () => {
    const [cols] = await pool.execute('SHOW COLUMNS FROM transactions');
    const existing = new Set(cols.map((c) => String(c.Field).toLowerCase()));

    if (!existing.has('api_sent_at')) {
      await pool.execute(
        'ALTER TABLE transactions ADD COLUMN api_sent_at DATETIME NULL AFTER stock_id'
      );
    }
    if (!existing.has('vendor_request_payload')) {
      await pool.execute(
        'ALTER TABLE transactions ADD COLUMN vendor_request_payload TEXT NULL AFTER api_sent_at'
      );
    }
    if (!existing.has('last_error')) {
      await pool.execute(
        'ALTER TABLE transactions ADD COLUMN last_error TEXT NULL AFTER vendor_request_payload'
      );
    }
    if (!existing.has('client_txn_id')) {
      await pool.execute(
        'ALTER TABLE transactions ADD COLUMN client_txn_id VARCHAR(100) NULL AFTER user_req_id'
      );
    }
    await pool
      .execute('CREATE UNIQUE INDEX uq_txn_user_client_id ON transactions (user_id, client_txn_id)')
      .catch(async () => {
        await pool
          .execute('CREATE INDEX idx_txn_user_client_id ON transactions (user_id, client_txn_id)')
          .catch(() => {});
      });

    const marginAlters = [];
    if (!existing.has('vendor_margin')) {
      marginAlters.push('ADD COLUMN vendor_margin DECIMAL(8, 4) NOT NULL DEFAULT 0.0000 AFTER updated_by');
    }
    if (!existing.has('user_margin')) {
      marginAlters.push('ADD COLUMN user_margin DECIMAL(8, 4) NOT NULL DEFAULT 0.0000 AFTER vendor_margin');
    }
    if (!existing.has('commission_amt')) {
      marginAlters.push('ADD COLUMN commission_amt DECIMAL(15, 4) NOT NULL DEFAULT 0.0000 AFTER user_margin');
    }
    if (!existing.has('charged_amt')) {
      marginAlters.push('ADD COLUMN charged_amt DECIMAL(15, 4) NOT NULL DEFAULT 0.0000 AFTER commission_amt');
    }
    if (marginAlters.length > 0) {
      await pool.execute(`ALTER TABLE transactions ${marginAlters.join(', ')}`);
    }

    const netDebitCol = cols.find((c) => String(c.Field).toLowerCase() === 'net_debit');
    if (netDebitCol && String(netDebitCol.Type || '').toLowerCase().includes(',2)')) {
      await pool
        .execute(
          `ALTER TABLE transactions
           MODIFY COLUMN vendor_margin_percent DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
           MODIFY COLUMN vendor_margin_amount DECIMAL(15, 4) NOT NULL DEFAULT 0.0000,
           MODIFY COLUMN retailer_comm_percent DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
           MODIFY COLUMN retailer_comm_amount DECIMAL(15, 4) NOT NULL DEFAULT 0.0000,
           MODIFY COLUMN net_profit_amount DECIMAL(15, 4) NOT NULL DEFAULT 0.0000,
           MODIFY COLUMN user_comm DECIMAL(15, 4) NOT NULL DEFAULT 0.0000,
           MODIFY COLUMN vendor_comm DECIMAL(15, 4) NOT NULL DEFAULT 0.0000,
           MODIFY COLUMN net_debit DECIMAL(15, 4) NOT NULL DEFAULT 0.0000,
           MODIFY COLUMN admin_profit DECIMAL(15, 4) NOT NULL DEFAULT 0.0000`
        )
        .catch(() => {});
    }

    const statusCol = cols.find((c) => String(c.Field).toLowerCase() === 'status');
    const statusType = String(statusCol?.Type || '').toUpperCase();
    if (!statusType.includes("'PROCESSING'") || !statusType.includes("'INITIATED'")) {
      await pool.execute(
        "ALTER TABLE transactions MODIFY COLUMN status ENUM('INITIATED', 'ACCEPTED', 'PROCESSING', 'PENDING', 'SUCCESS', 'FAILED') NOT NULL DEFAULT 'PROCESSING'"
      );
    }
  })().catch((err) => {
    ensureColumnsPromise = null;
    throw err;
  });
  return ensureColumnsPromise;
}

/**
 * Promise semaphore limiting concurrent outgoing vendor HTTP calls
 * (10-15 parallel requests max so bursts of 200+ recharges do not stall Node or exhaust DB pools).
 */
function createConcurrencyLimiter(maxConcurrent = VENDOR_DISPATCH_CONCURRENCY) {
  const limit = Math.max(1, Number(maxConcurrent) || DEFAULT_VENDOR_DISPATCH_CONCURRENCY);
  let active = 0;
  const waiting = [];

  function next() {
    if (active >= limit || waiting.length === 0) return;
    active += 1;
    const { fn, resolve, reject } = waiting.shift();
    Promise.resolve()
      .then(fn)
      .then(resolve, reject)
      .finally(() => {
        active -= 1;
        next();
      });
  }

  return {
    get activeCount() {
      return active;
    },
    get queuedCount() {
      return waiting.length;
    },
    run(fn) {
      return new Promise((resolve, reject) => {
        waiting.push({ fn, resolve, reject });
        next();
      });
    },
  };
}

const vendorDispatchLimiter = createConcurrencyLimiter(VENDOR_DISPATCH_CONCURRENCY);

/**
 * Execute an async worker across an array of items with bounded concurrency (default 12).
 */
async function dispatchBatched(items, workerFn, concurrency = VENDOR_DISPATCH_CONCURRENCY) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return [];
  const limiter = createConcurrencyLimiter(concurrency);
  return Promise.all(list.map((item, idx) => limiter.run(() => workerFn(item, idx))));
}

function serializeVendorPayload(payload) {
  if (!payload || typeof payload !== 'object') return null;
  try {
    const safeObj = {
      txn_id: payload.txn_id,
      our_txn_id: payload.our_txn_id,
      mobile: payload.mobile,
      operator: payload.operator,
      circle: payload.circle || null,
      amount: payload.amount,
      vendor_id: payload.vendor_id || null,
      supplier_url: payload.supplier_url || null,
    };
    return JSON.stringify(safeObj).slice(0, 4000);
  } catch {
    return null;
  }
}

async function markDispatchSent(txnId, payload) {
  if (!txnId) return;
  await ensureDispatchColumns();
  const payloadJson = serializeVendorPayload(payload);
  await pool.execute(
    `UPDATE transactions
     SET api_sent_at = NOW(),
         vendor_request_payload = COALESCE(?, vendor_request_payload),
         last_error = NULL
     WHERE txn_id = ?`,
    [payloadJson, txnId]
  );
}

async function recordDispatchError(txnId, errorText, { clearApiSentAt = false } = {}) {
  if (!txnId) return;
  await ensureDispatchColumns();
  const cleanErr = String(errorText || 'Unknown vendor error').trim().slice(0, 2000);
  await pool.execute(
    clearApiSentAt
      ? `UPDATE transactions
         SET api_sent_at = NULL,
             last_error = ?
         WHERE txn_id = ?`
      : `UPDATE transactions
         SET last_error = ?
         WHERE txn_id = ?`,
    [cleanErr, txnId]
  );
}

async function saveVendorRequestPayload(txnId, payload) {
  if (!txnId) return;
  await ensureDispatchColumns();
  const payloadJson = serializeVendorPayload(payload);
  if (!payloadJson) return;
  await pool.execute(
    'UPDATE transactions SET vendor_request_payload = ? WHERE txn_id = ?',
    [payloadJson, txnId]
  );
}

module.exports = {
  VENDOR_DISPATCH_CONCURRENCY,
  VENDOR_HTTP_TIMEOUT_MS,
  ensureDispatchColumns,
  createConcurrencyLimiter,
  vendorDispatchLimiter,
  dispatchBatched,
  serializeVendorPayload,
  markDispatchSent,
  recordDispatchError,
  saveVendorRequestPayload,
};
