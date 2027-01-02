const pool = require('../config/db');

const LOW_STOCK_THRESHOLD = 5000;
const PLATFORM_SPREAD_PERCENT = 1.0;

function parseFloatMargin(value) {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function calculateUserMargin(vendorMargin) {
  const vm = parseFloatMargin(vendorMargin);
  return Math.max(0, Number((vm - PLATFORM_SPREAD_PERCENT).toFixed(4)));
}

function calculateRechargeFinancials(amount, vendorMargin) {
  const cleanAmount = Number(Number.parseFloat(amount || 0).toFixed(4));
  const vm = parseFloatMargin(vendorMargin);
  const user_margin = calculateUserMargin(vm);
  const commission_amt = Number(((cleanAmount * user_margin) / 100).toFixed(4));
  const charged_amt = Number(Math.max(0, cleanAmount - commission_amt).toFixed(4));
  const vendor_comm = Number(((cleanAmount * vm) / 100).toFixed(4));
  const admin_profit = Number((vendor_comm - commission_amt).toFixed(4));
  return {
    vendor_margin: vm,
    user_margin,
    commission_amt,
    charged_amt,
    vendor_comm,
    admin_profit,
  };
}

const CIRCLE_ALIAS_GROUPS = [
  ['MP & CG', 'MADHYA PRADESH', 'MP', 'MADHYA PRADESH & CHHATTISGARH', 'MPCG'],
  ['RAJASTHAN', 'RJ'],
  ['MAHARASHTRA', 'MH', 'MAHARASHTRA & GOA'],
  ['DELHI', 'DELHI NCR', 'DL'],
  ['GUJARAT', 'GJ'],
  ['PUNJAB', 'PB'],
  ['BIHAR', 'BIHAR & JHARKHAND', 'BH'],
  ['UP(WEST)', 'UP WEST', 'UPW', 'UTTAR PRADESH (WEST)'],
  ['UP(EAST)', 'UP EAST', 'UPE', 'UTTAR PRADESH (EAST)'],
];

const SEED_STOCK_ROWS = [
  {
    operator: 'VI',
    circle: 'MADHYA PRADESH',
    gst_mode: 'P2P',
    type: 'ROffer (6.0%)',
    margin_percent: 6.0,
    available_stock: 85000,
    min_amount: 50,
    max_amount: 5000,
    status: 'ACTIVE',
  },
  {
    operator: 'VI',
    circle: 'RAJASTHAN',
    gst_mode: 'P2A',
    type: 'Normal',
    margin_percent: 3.2,
    available_stock: 42000,
    min_amount: 10,
    max_amount: 3000,
    status: 'ACTIVE',
  },
  {
    operator: 'VI',
    circle: 'MAHARASHTRA',
    gst_mode: 'P2P',
    type: 'Special',
    margin_percent: 4.5,
    available_stock: 120000,
    min_amount: 50,
    max_amount: 5000,
    status: 'ACTIVE',
  },
  {
    operator: 'JIO',
    circle: 'MADHYA PRADESH',
    gst_mode: 'P2P',
    type: 'Normal',
    margin_percent: 2.5,
    available_stock: 150000,
    min_amount: 10,
    max_amount: 5000,
    status: 'ACTIVE',
  },
  {
    operator: 'JIO',
    circle: 'RAJASTHAN',
    gst_mode: 'P2A',
    type: 'Special',
    margin_percent: 3.1,
    available_stock: 65000,
    min_amount: 19,
    max_amount: 3999,
    status: 'ACTIVE',
  },
  {
    operator: 'JIO',
    circle: 'MAHARASHTRA',
    gst_mode: 'P2P',
    type: 'Normal',
    margin_percent: 2.6,
    available_stock: 95000,
    min_amount: 10,
    max_amount: 5000,
    status: 'ACTIVE',
  },
  {
    operator: 'JIO',
    circle: 'ALL',
    gst_mode: 'P2P',
    type: 'Normal',
    margin_percent: 2.5,
    available_stock: 200000,
    min_amount: 10,
    max_amount: 5000,
    status: 'ACTIVE',
  },
  {
    operator: 'AIRTEL',
    circle: 'MADHYA PRADESH',
    gst_mode: 'P2A',
    type: 'ROffer (6.0%)',
    margin_percent: 6.0,
    available_stock: 48000,
    min_amount: 50,
    max_amount: 5000,
    status: 'ACTIVE',
  },
  {
    operator: 'AIRTEL',
    circle: 'MAHARASHTRA',
    gst_mode: 'P2P',
    type: 'Normal',
    margin_percent: 2.2,
    available_stock: 78000,
    min_amount: 10,
    max_amount: 5000,
    status: 'ACTIVE',
  },
  {
    operator: 'AIRTEL',
    circle: 'DELHI',
    gst_mode: 'P2A',
    type: 'Normal',
    margin_percent: 2.4,
    available_stock: 3500,
    min_amount: 10,
    max_amount: 2000,
    status: 'ACTIVE',
  },
  {
    operator: 'AIRTEL',
    circle: 'ALL',
    gst_mode: 'P2P',
    type: 'Normal',
    margin_percent: 2.2,
    available_stock: 125000,
    min_amount: 10,
    max_amount: 5000,
    status: 'ACTIVE',
  },
  {
    operator: 'BSNL',
    circle: 'ALL',
    gst_mode: 'P2P',
    type: 'Special',
    margin_percent: 3.5,
    available_stock: 60000,
    min_amount: 10,
    max_amount: 3000,
    status: 'ACTIVE',
  },
  {
    operator: 'TATASKY',
    circle: 'ALL',
    gst_mode: 'P2P',
    type: 'Normal',
    margin_percent: 2.5,
    available_stock: 50000,
    min_amount: 100,
    max_amount: 5000,
    status: 'ACTIVE',
  },
  {
    operator: 'DISHTV',
    circle: 'ALL',
    gst_mode: 'P2P',
    type: 'Normal',
    margin_percent: 2.5,
    available_stock: 50000,
    min_amount: 100,
    max_amount: 5000,
    status: 'ACTIVE',
  },
  {
    operator: 'D2H',
    circle: 'ALL',
    gst_mode: 'P2P',
    type: 'Normal',
    margin_percent: 2.5,
    available_stock: 50000,
    min_amount: 100,
    max_amount: 5000,
    status: 'ACTIVE',
  },
  {
    operator: 'AIRTEL_DTH',
    circle: 'ALL',
    gst_mode: 'P2P',
    type: 'Normal',
    margin_percent: 2.5,
    available_stock: 50000,
    min_amount: 100,
    max_amount: 5000,
    status: 'ACTIVE',
  },
  {
    operator: 'SUN_DIRECT',
    circle: 'ALL',
    gst_mode: 'P2P',
    type: 'Normal',
    margin_percent: 2.5,
    available_stock: 50000,
    min_amount: 100,
    max_amount: 5000,
    status: 'ACTIVE',
  },
];

let setupPromise = null;

function round2(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function normalizeOperator(operator) {
  return String(operator || '').trim().toUpperCase();
}

function normalizeCircleUpper(circle) {
  return String(circle || '').trim().toUpperCase();
}

function expandCircleAliases(circle) {
  const upper = normalizeCircleUpper(circle);
  if (!upper || upper === 'ALL') return ['ALL'];
  for (const group of CIRCLE_ALIAS_GROUPS) {
    if (group.includes(upper)) {
      return Array.from(new Set([upper, ...group]));
    }
  }
  return [upper];
}

async function ensureOperatorStocksSetup() {
  if (setupPromise) return setupPromise;
  setupPromise = (async () => {
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS operator_stocks (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        operator VARCHAR(50) NOT NULL,
        circle VARCHAR(80) NOT NULL DEFAULT 'ALL',
        gst_mode ENUM('P2P', 'P2A') NOT NULL DEFAULT 'P2P',
        type VARCHAR(80) NOT NULL DEFAULT 'Normal',
        margin_percent DECIMAL(6, 2) NOT NULL DEFAULT 0.00,
        available_stock DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
        min_amount INT NOT NULL DEFAULT 10,
        max_amount INT NOT NULL DEFAULT 5000,
        status ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_os_op_circle_status (operator, circle, status),
        INDEX idx_os_gst_type (gst_mode, type)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    const [colRows] = await pool.execute("SHOW COLUMNS FROM transactions LIKE 'stock_id'");
    if (colRows.length === 0) {
      await pool.execute('ALTER TABLE transactions ADD COLUMN stock_id BIGINT UNSIGNED NULL AFTER admin_profit');
    }

    const [[cntRow]] = await pool.execute('SELECT COUNT(*) AS cnt FROM operator_stocks');
    if (Number(cntRow?.cnt || 0) === 0) {
      for (const row of SEED_STOCK_ROWS) {
        await pool.execute(
          `INSERT INTO operator_stocks
             (operator, circle, gst_mode, type, margin_percent, available_stock, min_amount, max_amount, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            row.operator,
            row.circle,
            row.gst_mode,
            row.type,
            row.margin_percent,
            row.available_stock,
            row.min_amount,
            row.max_amount,
            row.status,
          ]
        );
      }
    } else {
      const dthDefaults = SEED_STOCK_ROWS.filter((r) =>
        ['TATASKY', 'DISHTV', 'D2H', 'AIRTEL_DTH', 'SUN_DIRECT'].includes(r.operator)
      );
      for (const row of dthDefaults) {
        const [existingOp] = await pool.execute(
          'SELECT id FROM operator_stocks WHERE UPPER(operator) = ? LIMIT 1',
          [row.operator]
        );
        if (existingOp.length === 0) {
          await pool.execute(
            `INSERT INTO operator_stocks
               (operator, circle, gst_mode, type, margin_percent, available_stock, min_amount, max_amount, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              row.operator,
              row.circle,
              row.gst_mode,
              row.type,
              row.margin_percent,
              row.available_stock,
              row.min_amount,
              row.max_amount,
              row.status,
            ]
          );
        }
      }
    }
  })().catch((err) => {
    setupPromise = null;
    throw err;
  });
  return setupPromise;
}

function serializeStockRow(row, options = {}) {
  const { includeVendorMargin = false } = options;
  const vendorMargin = Number(parseFloatMargin(row.margin_percent).toFixed(4));
  const userMargin = calculateUserMargin(vendorMargin);

  const serialized = {
    id: Number(row.id),
    operator: row.operator,
    circle: row.circle,
    gst_mode: row.gst_mode,
    type: row.type,
    margin_percent: includeVendorMargin ? vendorMargin : userMargin,
    user_margin: userMargin,
    available_stock: round2(row.available_stock),
    min_amount: Number(row.min_amount),
    max_amount: Number(row.max_amount),
    status: row.status,
    is_low_stock: row.status === 'ACTIVE' && Number(row.available_stock || 0) < LOW_STOCK_THRESHOLD,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };

  if (includeVendorMargin) {
    serialized.vendor_margin = vendorMargin;
    serialized.platform_spread = PLATFORM_SPREAD_PERCENT;
  }

  return serialized;
}

function computeStockSummary(rows) {
  const activeRows = rows.filter((r) => r.status === 'ACTIVE');
  const totalStockValue = round2(
    activeRows.reduce((sum, r) => sum + Math.max(0, Number(r.available_stock || 0)), 0)
  );
  const activeOperatorsCount = new Set(activeRows.map((r) => normalizeOperator(r.operator))).size;
  const activeCirclesCount = new Set(activeRows.map((r) => normalizeCircleUpper(r.circle))).size;
  const lowStockCount = activeRows.filter(
    (r) => Number(r.available_stock || 0) < LOW_STOCK_THRESHOLD
  ).length;

  return {
    totalStockValue,
    activeOperatorsCount,
    activeCirclesCount,
    lowStockCount,
    lowStockThreshold: LOW_STOCK_THRESHOLD,
    totalRows: rows.length,
    activeRowsCount: activeRows.length,
  };
}

async function getFilteredStocks(filters = {}, { activeOnly = false, includeVendorMargin = false } = {}) {
  await ensureOperatorStocksSetup();

  const conditions = [];
  const params = [];

  if (activeOnly) {
    conditions.push("status = 'ACTIVE'");
  } else if (filters.status && ['ACTIVE', 'INACTIVE'].includes(String(filters.status).toUpperCase())) {
    conditions.push('status = ?');
    params.push(String(filters.status).toUpperCase());
  }

  if (filters.operator && String(filters.operator).trim() !== '' && String(filters.operator).toUpperCase() !== 'ALL') {
    conditions.push('UPPER(operator) = ?');
    params.push(normalizeOperator(filters.operator));
  }

  if (filters.circle && String(filters.circle).trim() !== '' && String(filters.circle).toUpperCase() !== 'ALL') {
    const aliases = expandCircleAliases(filters.circle);
    const placeholders = aliases.map(() => '?').join(', ');
    conditions.push(`UPPER(TRIM(circle)) IN (${placeholders})`);
    params.push(...aliases);
  }

  if (filters.type && String(filters.type).trim() !== '' && String(filters.type).toUpperCase() !== 'ALL') {
    conditions.push('LOWER(type) LIKE ?');
    params.push(`%${String(filters.type).trim().toLowerCase()}%`);
  }

  if (filters.gst_mode && ['P2P', 'P2A'].includes(String(filters.gst_mode).toUpperCase())) {
    conditions.push('gst_mode = ?');
    params.push(String(filters.gst_mode).toUpperCase());
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const [rows] = await pool.execute(
    `SELECT * FROM operator_stocks ${whereClause} ORDER BY operator ASC, circle ASC, id ASC`,
    params
  );

  const [allRowsForOptions] = await pool.execute(
    activeOnly
      ? "SELECT operator, circle, type FROM operator_stocks WHERE status = 'ACTIVE'"
      : 'SELECT operator, circle, type FROM operator_stocks'
  );

  const serialized = rows.map((row) => serializeStockRow(row, { includeVendorMargin }));
  const summary = computeStockSummary(serialized);

  const options = {
    operators: Array.from(new Set(allRowsForOptions.map((r) => r.operator))).sort(),
    circles: Array.from(new Set(allRowsForOptions.map((r) => r.circle))).sort(),
    types: Array.from(new Set(allRowsForOptions.map((r) => r.type))).sort(),
  };

  return { stocks: serialized, summary, options };
}

/**
 * Preview best matching ACTIVE stock slot for a selected operator + circle (no lock).
 */
async function findMatchingActiveStock({ operator, circle = null }) {
  await ensureOperatorStocksSetup();
  const op = normalizeOperator(operator);
  if (!op) return null;

  const aliases = expandCircleAliases(circle);
  const hasSpecificCircle = Boolean(circle && normalizeCircleUpper(circle) !== 'ALL');
  const searchCircles = hasSpecificCircle ? [...aliases, 'ALL'] : ['ALL'];
  const placeholders = searchCircles.map(() => '?').join(', ');

  const [rows] = await pool.execute(
    `SELECT *
     FROM operator_stocks
     WHERE UPPER(operator) = ?
       AND status = 'ACTIVE'
       AND UPPER(TRIM(circle)) IN (${placeholders})
     ORDER BY CASE WHEN UPPER(TRIM(circle)) = 'ALL' THEN 1 ELSE 0 END ASC,
              available_stock DESC,
              id ASC`,
    [op, ...searchCircles]
  );

  if (rows.length === 0) return null;

  const specificRows = rows.filter((r) => normalizeCircleUpper(r.circle) !== 'ALL');
  const preferredPool = specificRows.length > 0 ? specificRows : rows;
  const best = preferredPool[0];
  const minAllowed = Math.min(...preferredPool.map((r) => Number(r.min_amount)));
  const maxAllowed = Math.max(...preferredPool.map((r) => Number(r.max_amount)));
  const totalAvailable = round2(
    preferredPool.reduce((sum, r) => sum + Math.max(0, Number(r.available_stock || 0)), 0)
  );

  return {
    ...serializeStockRow(best, { includeVendorMargin: false }),
    matched_slots_count: preferredPool.length,
    combined_min_amount: minAllowed,
    combined_max_amount: maxAllowed,
    highest_slot_stock: round2(best.available_stock),
    total_matching_stock: totalAvailable,
    match_scope: specificRows.length > 0 ? 'CIRCLE' : 'ALL',
  };
}

class StockValidationError extends Error {
  constructor(statusCode, status, errorCode, message, extra = {}) {
    super(message);
    this.statusCode = statusCode;
    this.status = status;
    this.errorCode = errorCode;
    this.extra = extra;
  }
}

/**
 * Inside an active MySQL transaction:
 * 1. Lock matching ACTIVE operator_stocks rows with FOR UPDATE
 * 2. Validate amount falls within [min_amount, max_amount]
 * 3. Validate available_stock >= amount
 * 4. Atomically decrement available_stock so concurrent requests cannot oversell
 */
async function reserveAndDeductStockInTx(conn, { operator, circle = null, amount }) {
  await ensureOperatorStocksSetup();

  const op = normalizeOperator(operator);
  const cleanAmount = round2(amount);
  const cleanCircle = typeof circle === 'string' && circle.trim() !== '' ? circle.trim() : null;
  const aliases = expandCircleAliases(cleanCircle);
  const hasSpecificCircle = Boolean(cleanCircle && normalizeCircleUpper(cleanCircle) !== 'ALL');
  const searchCircles = hasSpecificCircle ? [...aliases, 'ALL'] : ['ALL'];
  const placeholders = searchCircles.map(() => '?').join(', ');

  const [lockedRows] = await conn.execute(
    `SELECT *
     FROM operator_stocks
     WHERE UPPER(operator) = ?
       AND status = 'ACTIVE'
       AND UPPER(TRIM(circle)) IN (${placeholders})
     ORDER BY CASE WHEN UPPER(TRIM(circle)) = 'ALL' THEN 1 ELSE 0 END ASC,
              available_stock DESC,
              id ASC
     FOR UPDATE`,
    [op, ...searchCircles]
  );

  if (lockedRows.length === 0) {
    throw new StockValidationError(
      400,
      'FAILED',
      'STOCK_UNAVAILABLE',
      `No active stock slot available for ${op}${cleanCircle ? ` (${cleanCircle})` : ''}.`
    );
  }

  const specificRows = lockedRows.filter((r) => normalizeCircleUpper(r.circle) !== 'ALL');
  const candidatePool = specificRows.length > 0 ? specificRows : lockedRows;

  const inRangeRows = candidatePool.filter(
    (r) => cleanAmount >= Number(r.min_amount) && cleanAmount <= Number(r.max_amount)
  );

  if (inRangeRows.length === 0) {
    const minAllowed = Math.min(...candidatePool.map((r) => Number(r.min_amount)));
    const maxAllowed = Math.max(...candidatePool.map((r) => Number(r.max_amount)));
    throw new StockValidationError(
      400,
      'FAILED',
      'AMOUNT_OUT_OF_RANGE',
      `Amount must be between ₹${minAllowed} and ₹${maxAllowed} for this operator/circle`,
      { min_amount: minAllowed, max_amount: maxAllowed }
    );
  }

  const sufficientSlot = inRangeRows.find((r) => Number(r.available_stock || 0) >= cleanAmount);
  if (!sufficientSlot) {
    const maxAvail = Math.max(...inRangeRows.map((r) => Number(r.available_stock || 0)));
    throw new StockValidationError(
      400,
      'FAILED',
      'INSUFFICIENT_STOCK',
      `Insufficient stock available for ${op}${cleanCircle ? ` (${cleanCircle})` : ''}. Available: ₹${round2(
        maxAvail
      ).toFixed(2)}`,
      { available_stock: round2(maxAvail) }
    );
  }

  const [updateRes] = await conn.execute(
    `UPDATE operator_stocks
     SET available_stock = available_stock - ?
     WHERE id = ? AND status = 'ACTIVE' AND available_stock >= ?`,
    [cleanAmount, sufficientSlot.id, cleanAmount]
  );

  if (updateRes.affectedRows === 0) {
    throw new StockValidationError(
      400,
      'FAILED',
      'INSUFFICIENT_STOCK',
      'Insufficient stock available'
    );
  }

  return {
    stock_id: Number(sufficientSlot.id),
    operator: sufficientSlot.operator,
    circle: sufficientSlot.circle,
    gst_mode: sufficientSlot.gst_mode,
    type: sufficientSlot.type,
    margin_percent: parseFloatMargin(sufficientSlot.margin_percent),
    vendor_margin: parseFloatMargin(sufficientSlot.margin_percent),
    user_margin: calculateUserMargin(sufficientSlot.margin_percent),
    available_stock_after: round2(Number(sufficientSlot.available_stock) - cleanAmount),
  };
}

async function restoreStockInTx(conn, { stockId, amount }) {
  const id = Number(stockId);
  const cleanAmount = round2(amount);
  if (!Number.isInteger(id) || id <= 0 || !Number.isFinite(cleanAmount) || cleanAmount <= 0) {
    return false;
  }
  await conn.execute(
    'UPDATE operator_stocks SET available_stock = available_stock + ? WHERE id = ?',
    [cleanAmount, id]
  );
  return true;
}

module.exports = {
  LOW_STOCK_THRESHOLD,
  PLATFORM_SPREAD_PERCENT,
  StockValidationError,
  parseFloatMargin,
  calculateUserMargin,
  calculateRechargeFinancials,
  ensureOperatorStocksSetup,
  normalizeOperator,
  normalizeCircleUpper,
  expandCircleAliases,
  serializeStockRow,
  computeStockSummary,
  getFilteredStocks,
  findMatchingActiveStock,
  reserveAndDeductStockInTx,
  restoreStockInTx,
};
