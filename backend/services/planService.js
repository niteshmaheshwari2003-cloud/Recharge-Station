const axios = require('axios');
const pool = require('../config/db');
const { connection: redisConnection } = require('../config/queue');

const PLAN_CACHE_TTL_SECONDS = Math.max(
  60,
  Number(process.env.PLAN_CACHE_TTL_SECONDS || 3600)
);
const BROWSE_TTL_MS = PLAN_CACHE_TTL_SECONDS * 1000;
const ROFFER_TTL_MS = 15 * 60 * 1000;

const VALID_CATEGORIES = ['Unlimited', 'Data', 'Top-up', 'Roaming', 'Validity'];

const CATEGORY_ID_TO_LABEL = {
  UNLIMITED: 'Unlimited',
  DATA: 'Data',
  TOPUP: 'Top-up',
  'TOP-UP': 'Top-up',
  TOP_UP: 'Top-up',
  ROAMING: 'Roaming',
  VALIDITY: 'Validity',
  ROFFER: 'R-Offer',
  'R-OFFER': 'R-Offer',
};

const CATEGORY_LABEL_TO_ID = {
  UNLIMITED: 'UNLIMITED',
  DATA: 'DATA',
  TOPUP: 'TOPUP',
  'TOP-UP': 'TOPUP',
  TOP_UP: 'TOPUP',
  ROAMING: 'ROAMING',
  VALIDITY: 'VALIDITY',
  ROFFER: 'ROFFER',
  'R-OFFER': 'ROFFER',
};

const MOBILE_SERIES_PREFIX_MAP = {
  '981': { operator: 'AIRTEL', circle: 'DELHI' },
  '982': { operator: 'VI', circle: 'MUMBAI' },
  '984': { operator: 'AIRTEL', circle: 'TAMIL_NADU' },
  '987': { operator: 'JIO', circle: 'MAHARASHTRA' },
  '941': { operator: 'BSNL', circle: 'UTTAR_PRADESH_WEST' },
  '942': { operator: 'BSNL', circle: 'MADHYA_PRADESH' },
  '700': { operator: 'JIO', circle: 'KOLKATA' },
  '800': { operator: 'JIO', circle: 'RAJASTHAN' },
  '900': { operator: 'AIRTEL', circle: 'KARNATAKA' },
};

const COMMON_PREPAID_SEED_TEMPLATES = [
  { amount: 19, category: 'Data', validity: '1 Day', data_benefit: '1.5 GB', desc: '1.5GB high-speed 4G/5G Data Booster pack.' },
  { amount: 29, category: 'Data', validity: '2 Days', data_benefit: '2.5 GB', desc: '2.5GB Data Add-on pack for active base plans.' },
  { amount: 100, category: 'Top-up', validity: 'Unlimited', data_benefit: '₹81.75 Talktime', desc: 'Standard Top-up talktime balance.' },
  { amount: 149, category: 'Validity', validity: '20 Days', data_benefit: '1 GB/day', desc: 'Unlimited Voice + 100 SMS/day + 1GB/day data.' },
  { amount: 189, category: 'Validity', validity: '28 Days', data_benefit: '2 GB Total', desc: 'Value pack with Unlimited Voice + 300 SMS + 2GB data.' },
  { amount: 199, category: 'Unlimited', validity: '18 Days', data_benefit: '1.5 GB/day', desc: 'Unlimited Voice + 100 SMS/day + 1.5GB/day data.' },
  { amount: 239, category: 'Unlimited', validity: '22 Days', data_benefit: '1.5 GB/day', desc: 'Unlimited Voice + 100 SMS/day + 1.5GB/day data.' },
  { amount: 249, category: 'Unlimited', validity: '28 Days', data_benefit: '1 GB/day', desc: 'Unlimited Calls + 100 SMS/day + 1GB/day 4G/5G data.' },
  { amount: 299, category: 'Unlimited', validity: '28 Days', data_benefit: '1.5 GB/day', desc: 'Unlimited Calls + 100 SMS/day + 1.5GB/day high-speed data.' },
  { amount: 349, category: 'Unlimited', validity: '28 Days', data_benefit: '2 GB/day', desc: 'True 5G Unlimited Calls + 100 SMS/day + 2GB/day data.' },
  { amount: 399, category: 'Unlimited', validity: '28 Days', data_benefit: '2.5 GB/day', desc: 'Unlimited Calls + 100 SMS/day + 2.5GB/day 5G data.' },
  { amount: 579, category: 'Unlimited', validity: '56 Days', data_benefit: '1.5 GB/day', desc: '56 Days Unlimited Voice + 1.5GB/day + 100 SMS/day.' },
  { amount: 649, category: 'Roaming', validity: '1 Day', data_benefit: '500 MB + 100 Mins', desc: 'International Roaming 1-day pass across 180+ countries.' },
  { amount: 666, category: 'Unlimited', validity: '70 Days', data_benefit: '1.5 GB/day', desc: '70 Days Value Unlimited Voice + 1.5GB/day + 100 SMS/day.' },
  { amount: 719, category: 'Unlimited', validity: '70 Days', data_benefit: '2 GB/day', desc: '70 Days Unlimited Voice + 2GB/day 5G data.' },
  { amount: 859, category: 'Unlimited', validity: '84 Days', data_benefit: '2 GB/day', desc: '84 Days Unlimited Calls + 2GB/day + 100 SMS/day.' },
  { amount: 999, category: 'Unlimited', validity: '98 Days', data_benefit: '2 GB/day', desc: 'Long Validity Unlimited Calls + 2GB/day 5G data.' },
  { amount: 1799, category: 'Unlimited', validity: '365 Days', data_benefit: '24 GB + Unl Voice', desc: 'Annual Value Plan with Unlimited Calls + 3600 SMS + 24GB data.' },
];

const SEED_OPERATORS = ['JIO', 'AIRTEL', 'VI', 'BSNL'];

let plansTableReady = false;
let plansInitPromise = null;

function normalizeOperator(op) {
  const raw = String(op || '').trim().toUpperCase();
  if (!raw) return 'JIO';
  if (raw.includes('JIO')) return 'JIO';
  if (raw.includes('AIRTEL') && (raw.includes('DTH') || raw.includes('DIGITAL'))) return 'AIRTEL_DTH';
  if (raw.includes('AIRTEL')) return 'AIRTEL';
  if (raw === 'VI' || raw.includes('VODAFONE') || raw.includes('IDEA')) return 'VI';
  if (raw.includes('BSNL')) return 'BSNL';
  return raw;
}

function normalizeCircle(circle) {
  const raw = String(circle || 'ALL').trim();
  return raw ? raw.toUpperCase() : 'ALL';
}

function normalizeCategoryLabel(category) {
  const upper = String(category || 'Unlimited').trim().toUpperCase();
  return CATEGORY_ID_TO_LABEL[upper] || 'Unlimited';
}

function normalizeCategoryId(category) {
  const upper = String(category || 'Unlimited').trim().toUpperCase();
  return CATEGORY_LABEL_TO_ID[upper] || 'UNLIMITED';
}

function buildRedisPlansKey(operator, circle) {
  const op = normalizeOperator(operator);
  const circ = encodeURIComponent(normalizeCircle(circle));
  return `plans:${op}:${circ}`;
}

async function redisGetSafe(key, timeoutMs = 1200) {
  if (!redisConnection || redisConnection.status !== 'ready') return null;
  try {
    const val = await Promise.race([
      redisConnection.get(key),
      new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
    return val;
  } catch {
    return null;
  }
}

async function redisSetSafe(key, value, ttlSeconds, timeoutMs = 1200) {
  if (!redisConnection || redisConnection.status !== 'ready') return false;
  try {
    await Promise.race([
      redisConnection.setex(key, ttlSeconds, value),
      new Promise((resolve) => setTimeout(() => resolve(false), timeoutMs)),
    ]);
    return true;
  } catch {
    return false;
  }
}

async function invalidatePlansCache(operator = null) {
  if (!redisConnection || redisConnection.status !== 'ready') return 0;
  try {
    const pattern = operator ? `plans:${normalizeOperator(operator)}:*` : 'plans:*';
    const keys = await Promise.race([
      redisConnection.keys(pattern),
      new Promise((resolve) => setTimeout(() => resolve([]), 1200)),
    ]);
    if (Array.isArray(keys) && keys.length > 0) {
      await redisConnection.del(...keys);
      return keys.length;
    }
    return 0;
  } catch (err) {
    console.warn('[PlanService] Failed to invalidate Redis plan cache:', err.message);
    return 0;
  }
}

async function ensureOperatorPlansTable() {
  if (plansTableReady) return;
  if (plansInitPromise) return plansInitPromise;

  plansInitPromise = (async () => {
    try {
      await pool.execute(`
        CREATE TABLE IF NOT EXISTS operator_plans (
          id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
          operator VARCHAR(32) NOT NULL,
          circle VARCHAR(80) NOT NULL DEFAULT 'ALL',
          category VARCHAR(32) NOT NULL DEFAULT 'Unlimited',
          amount DECIMAL(10, 2) NOT NULL,
          validity VARCHAR(64) NOT NULL DEFAULT '-',
          data_benefit VARCHAR(120) NOT NULL DEFAULT '-',
          description TEXT NULL,
          is_active TINYINT(1) NOT NULL DEFAULT 1,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uq_operator_circle_cat_amt (operator, circle, category, amount),
          INDEX idx_op_plans_lookup (operator, circle, is_active, amount)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      const [[countRow]] = await pool.execute('SELECT COUNT(*) AS cnt FROM operator_plans');
      if (Number(countRow?.cnt || 0) === 0) {
        const seedRows = [];
        for (const op of SEED_OPERATORS) {
          for (const tpl of COMMON_PREPAID_SEED_TEMPLATES) {
            seedRows.push([
              op,
              'ALL',
              tpl.category,
              tpl.amount,
              tpl.validity,
              tpl.data_benefit,
              `${op} ${tpl.desc}`,
              1,
            ]);
          }
        }
        if (seedRows.length > 0) {
          await pool.query(
            `INSERT IGNORE INTO operator_plans
             (operator, circle, category, amount, validity, data_benefit, description, is_active)
             VALUES ?`,
            [seedRows]
          );
        }
      }

      plansTableReady = true;
    } catch (err) {
      console.error('[PlanService] ensureOperatorPlansTable failed:', err.message);
      throw err;
    } finally {
      plansInitPromise = null;
    }
  })();

  return plansInitPromise;
}

function formatPlanRow(row) {
  const amt = Math.round(Number(row.amount || 0) * 100) / 100;
  return {
    id: row.id,
    operator: row.operator,
    circle: row.circle || 'ALL',
    category: normalizeCategoryId(row.category),
    category_label: normalizeCategoryLabel(row.category),
    amount: amt,
    price: amt,
    validity: row.validity || '-',
    data_benefit: row.data_benefit || '-',
    data: row.data_benefit || '-',
    description: row.description || '',
    is_active: Number(row.is_active) === 1 ? 1 : 0,
    updated_at: row.updated_at || null,
  };
}

/**
 * Fetch active plans from Redis cache (fallback to MySQL operator_plans and warm Redis).
 */
async function getOperatorPlans({ operator, circle = 'ALL' }) {
  await ensureOperatorPlansTable();

  const op = operator && String(operator).trim().toUpperCase() !== 'ALL'
    ? normalizeOperator(operator)
    : 'ALL';
  const reqCircle = String(circle || 'ALL').trim() || 'ALL';
  const circUpper = reqCircle.toUpperCase();
  const cacheKey = buildRedisPlansKey(op, circUpper);

  const cachedRaw = await redisGetSafe(cacheKey);
  if (cachedRaw) {
    try {
      const parsedPlans = JSON.parse(cachedRaw);
      if (Array.isArray(parsedPlans)) {
        return {
          operator: op,
          circle: reqCircle,
          source: 'REDIS',
          cached: true,
          plans: parsedPlans,
        };
      }
    } catch {
      // Ignore corrupt cache payload and re-query MySQL
    }
  }

  let rows = [];
  if (op === 'ALL') {
    const [allRows] = await pool.execute(
      `SELECT id, operator, circle, category, amount, validity, data_benefit, description, is_active, updated_at
       FROM operator_plans
       WHERE is_active = 1
         AND (UPPER(circle) = ? OR UPPER(circle) = 'ALL')
       ORDER BY operator ASC, amount ASC, id ASC`,
      [circUpper]
    );
    rows = allRows;
  } else {
    const [opRows] = await pool.execute(
      `SELECT id, operator, circle, category, amount, validity, data_benefit, description, is_active, updated_at
       FROM operator_plans
       WHERE UPPER(operator) = ?
         AND is_active = 1
         AND (UPPER(circle) = ? OR UPPER(circle) = 'ALL')
       ORDER BY CASE WHEN UPPER(circle) = ? THEN 0 ELSE 1 END, amount ASC, id ASC`,
      [op, circUpper, circUpper]
    );
    rows = opRows;
  }

  const formatted = rows.map(formatPlanRow);
  await redisSetSafe(cacheKey, JSON.stringify(formatted), PLAN_CACHE_TTL_SECONDS);

  return {
    operator: op,
    circle: reqCircle,
    source: 'MYSQL',
    cached: false,
    plans: formatted,
  };
}

/**
 * Fetch Browse Plans (uses live PLAN_API_URL if configured, otherwise self-hosted MySQL + Redis).
 */
async function fetchBrowsePlans({ operator, circle = 'ALL' }) {
  return getOperatorPlans({ operator, circle });
}

/**
 * Fetch R-Offer / special promotional plans (live ROFFER_API_URL if set, otherwise active operator plans).
 */
async function fetchRofferPlans({ mobile, operator }) {
  await ensureOperatorPlansTable();
  const cleanMobile = String(mobile || '').trim();
  const op = normalizeOperator(operator);

  const apiUrl = String(process.env.ROFFER_API_URL || '').trim();
  const apiKey = String(process.env.PLAN_API_KEY || '').trim();

  if (apiUrl && apiKey) {
    try {
      const resp = await axios.get(apiUrl, {
        params: { mobile: cleanMobile, operator: op, api_key: apiKey, type: 'roffer' },
        headers: { 'x-api-key': apiKey },
        timeout: 8000,
      });
      const records = resp.data?.records || resp.data?.plans || resp.data?.data;
      if (Array.isArray(records) && records.length > 0) {
        return {
          mobile: cleanMobile,
          operator: op,
          source: 'LIVE',
          cached: false,
          plans: records.map((item, idx) => {
            const amt = Math.round(Number(item.rs ?? item.price ?? item.amount ?? 0) * 100) / 100;
            return {
              id: item.id || `roffer-${idx}`,
              operator: op,
              circle: 'ALL',
              category: 'ROFFER',
              category_label: 'R-Offer',
              amount: amt,
              price: amt,
              validity: String(item.validity || item.Validity || '-'),
              data_benefit: String(item.data || item.Data || item.benefit || '-'),
              data: String(item.data || item.Data || item.benefit || '-'),
              description: String(item.desc || item.description || item.Detail || ''),
            };
          }),
        };
      }
    } catch (err) {
      console.warn('[PlanService] Live R-Offer API fallback to DB plans:', err.message);
    }
  }

  const dbData = await getOperatorPlans({ operator: op, circle: 'ALL' });
  const popularOffers = (dbData.plans || [])
    .filter((p) => Number(p.amount) >= 149 && Number(p.amount) <= 899)
    .slice(0, 6)
    .map((p) => ({
      ...p,
      category: 'ROFFER',
      category_label: 'R-Offer',
    }));

  return {
    mobile: cleanMobile,
    operator: op,
    source: dbData.source,
    cached: dbData.cached,
    plans: popularOffers,
  };
}

/**
 * Placeholder / unified wrapper to fetch plans for an operator & circle.
 */
async function fetchPlans(operator, circle = 'ALL') {
  return getOperatorPlans({ operator, circle });
}

/**
 * Placeholder hook to detect telecom operator & circle for a 10-digit Indian mobile number.
 */
async function detectOperatorAndCircle(mobile) {
  const cleanMobile = String(mobile || '').trim();
  if (!/^[6-9]\d{9}$/.test(cleanMobile)) {
    throw new Error('Please enter a valid 10-digit mobile number.');
  }

  const lookupUrl = String(process.env.OPERATOR_LOOKUP_API_URL || '').trim();
  const apiKey = String(process.env.PLAN_API_KEY || '').trim();
  if (lookupUrl && apiKey) {
    try {
      const resp = await axios.get(lookupUrl, {
        params: { mobile: cleanMobile, apikey: apiKey },
        timeout: 6000,
      });
      const payload = resp.data || {};
      const detectedOp = payload.operator || payload.Operator || payload.op;
      const detectedCircle = payload.circle || payload.Circle || 'ALL';
      if (detectedOp) {
        return {
          mobile: cleanMobile,
          operator: normalizeOperator(detectedOp),
          circle: String(detectedCircle).trim() || 'ALL',
          ported: Boolean(payload.ported),
          source: 'LIVE_LOOKUP',
          detectedAt: new Date().toISOString(),
        };
      }
    } catch (err) {
      console.warn('[PlanService] Operator lookup API fallback to placeholder:', err.message);
    }
  }

  const prefix3 = cleanMobile.slice(0, 3);
  const matched = MOBILE_SERIES_PREFIX_MAP[prefix3];
  const fallbackOperators = ['JIO', 'AIRTEL', 'VI', 'BSNL'];
  const fallbackCircles = ['DELHI', 'MUMBAI', 'MAHARASHTRA', 'RAJASTHAN', 'MADHYA_PRADESH', 'GUJARAT'];
  const digitSum = Number(cleanMobile[0]) + Number(cleanMobile[9]);

  return {
    mobile: cleanMobile,
    operator: matched?.operator || fallbackOperators[digitSum % fallbackOperators.length],
    circle: matched?.circle || fallbackCircles[digitSum % fallbackCircles.length],
    ported: false,
    source: 'PLACEHOLDER',
    detectedAt: new Date().toISOString(),
  };
}

/**
 * Validates that requested recharge amount matches an active plan row in MySQL operator_plans.
 */
async function validateExtRechargeAmount({ operator, circle = 'ALL', amount }) {
  const numAmount = Number(amount);
  if (!Number.isFinite(numAmount) || numAmount <= 0) {
    return {
      valid: false,
      errorCode: 'INVALID_PLAN_AMOUNT',
      message: 'Please enter a valid active plan amount.',
    };
  }

  await ensureOperatorPlansTable();

  const op = normalizeOperator(operator);
  const circUpper = String(circle || 'ALL').trim().toUpperCase() || 'ALL';

  const [rows] = await pool.execute(
    `SELECT id, operator, circle, category, amount, validity
     FROM operator_plans
     WHERE UPPER(operator) = ?
       AND (UPPER(circle) = ? OR UPPER(circle) = 'ALL')
       AND is_active = 1
       AND ROUND(amount, 2) = ROUND(?, 2)
     LIMIT 1`,
    [op, circUpper, numAmount]
  );

  if (rows.length === 0) {
    return {
      valid: false,
      errorCode: 'INVALID_PLAN_AMOUNT',
      message: `Amount ₹${numAmount} does not match any active ${op} plan. Please select a valid active plan denomination.`,
    };
  }

  return {
    valid: true,
    plan: formatPlanRow(rows[0]),
  };
}

// =========================================================================
// ADMIN PLAN MANAGEMENT (CRUD & BULK CSV)
// =========================================================================

async function listAdminPlans({ operator = '', circle = '', category = '', isActive = '', search = '' } = {}) {
  await ensureOperatorPlansTable();

  const where = [];
  const params = [];

  if (operator && operator.toUpperCase() !== 'ALL') {
    where.push('UPPER(operator) = ?');
    params.push(normalizeOperator(operator));
  }
  if (circle && circle.toUpperCase() !== 'ALL') {
    where.push('UPPER(circle) = ?');
    params.push(normalizeCircle(circle));
  }
  if (category && category.toUpperCase() !== 'ALL') {
    where.push('UPPER(category) = ?');
    params.push(normalizeCategoryLabel(category).toUpperCase());
  }
  if (isActive !== '' && isActive !== null && isActive !== undefined) {
    where.push('is_active = ?');
    params.push(Number(isActive) === 1 || isActive === true || isActive === '1' ? 1 : 0);
  }
  if (search && String(search).trim() !== '') {
    const q = `%${String(search).trim()}%`;
    where.push('(CAST(amount AS CHAR) LIKE ? OR validity LIKE ? OR data_benefit LIKE ? OR description LIKE ?)');
    params.push(q, q, q, q);
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const [rows] = await pool.execute(
    `SELECT id, operator, circle, category, amount, validity, data_benefit, description, is_active, updated_at
     FROM operator_plans
     ${whereSql}
     ORDER BY operator ASC, amount ASC, id ASC`,
    params
  );

  return rows.map(formatPlanRow);
}

async function createAdminPlan(payload) {
  await ensureOperatorPlansTable();

  const op = normalizeOperator(payload.operator);
  const circle = String(payload.circle || 'ALL').trim() || 'ALL';
  const category = normalizeCategoryLabel(payload.category);
  const amount = Math.round(Number(payload.amount) * 100) / 100;
  const validity = String(payload.validity || '-').trim() || '-';
  const dataBenefit = String(payload.data_benefit ?? payload.data ?? '-').trim() || '-';
  const description = String(payload.description || '').trim();
  const isActive = payload.is_active === undefined ? 1 : Number(Boolean(Number(payload.is_active)));

  if (!op || !Number.isFinite(amount) || amount <= 0) {
    throw new Error('Valid operator and positive amount are required.');
  }

  const [res] = await pool.execute(
    `INSERT INTO operator_plans
      (operator, circle, category, amount, validity, data_benefit, description, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       validity = VALUES(validity),
       data_benefit = VALUES(data_benefit),
       description = VALUES(description),
       is_active = VALUES(is_active),
       updated_at = CURRENT_TIMESTAMP`,
    [op, circle, category, amount, validity, dataBenefit, description, isActive]
  );

  await invalidatePlansCache(op);

  const [[saved]] = await pool.execute(
    `SELECT id, operator, circle, category, amount, validity, data_benefit, description, is_active, updated_at
     FROM operator_plans
     WHERE id = ? OR (operator = ? AND circle = ? AND category = ? AND ROUND(amount, 2) = ROUND(?, 2))
     LIMIT 1`,
    [res.insertId || 0, op, circle, category, amount]
  );

  return formatPlanRow(saved);
}

async function updateAdminPlan(planId, payload) {
  await ensureOperatorPlansTable();

  const [[existing]] = await pool.execute(
    'SELECT * FROM operator_plans WHERE id = ? LIMIT 1',
    [planId]
  );
  if (!existing) return null;

  const nextOp = payload.operator !== undefined ? normalizeOperator(payload.operator) : existing.operator;
  const nextCircle = payload.circle !== undefined ? (String(payload.circle).trim() || 'ALL') : existing.circle;
  const nextCategory = payload.category !== undefined ? normalizeCategoryLabel(payload.category) : existing.category;
  const nextAmount =
    payload.amount !== undefined
      ? Math.round(Number(payload.amount) * 100) / 100
      : Number(existing.amount);
  const nextValidity =
    payload.validity !== undefined ? (String(payload.validity).trim() || '-') : existing.validity;
  const nextDataBenefit =
    payload.data_benefit !== undefined || payload.data !== undefined
      ? (String(payload.data_benefit ?? payload.data).trim() || '-')
      : existing.data_benefit;
  const nextDescription =
    payload.description !== undefined ? String(payload.description).trim() : existing.description;
  const nextIsActive =
    payload.is_active !== undefined
      ? (Number(payload.is_active) === 1 || payload.is_active === true ? 1 : 0)
      : existing.is_active;

  if (!Number.isFinite(nextAmount) || nextAmount <= 0) {
    throw new Error('Plan amount must be a positive number.');
  }

  await pool.execute(
    `UPDATE operator_plans
     SET operator = ?, circle = ?, category = ?, amount = ?, validity = ?, data_benefit = ?, description = ?, is_active = ?
     WHERE id = ?`,
    [nextOp, nextCircle, nextCategory, nextAmount, nextValidity, nextDataBenefit, nextDescription, nextIsActive, planId]
  );

  await invalidatePlansCache(existing.operator);
  if (nextOp !== existing.operator) {
    await invalidatePlansCache(nextOp);
  }

  const [[updated]] = await pool.execute(
    'SELECT id, operator, circle, category, amount, validity, data_benefit, description, is_active, updated_at FROM operator_plans WHERE id = ? LIMIT 1',
    [planId]
  );

  return formatPlanRow(updated);
}

async function deleteAdminPlan(planId) {
  await ensureOperatorPlansTable();

  const [[existing]] = await pool.execute(
    'SELECT id, operator FROM operator_plans WHERE id = ? LIMIT 1',
    [planId]
  );
  if (!existing) return false;

  await pool.execute('DELETE FROM operator_plans WHERE id = ?', [planId]);
  await invalidatePlansCache(existing.operator);
  return true;
}

function parseCsvLine(line) {
  const fields = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

async function bulkUpsertPlansFromCsv(csvText) {
  await ensureOperatorPlansTable();

  const lines = String(csvText || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    throw new Error('CSV payload is empty.');
  }

  const firstCols = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const hasHeader =
    firstCols.includes('operator') || firstCols.includes('amount') || firstCols.includes('price');

  const headers = hasHeader
    ? firstCols
    : ['operator', 'circle', 'category', 'amount', 'validity', 'data_benefit', 'description', 'is_active'];
  const dataLines = hasHeader ? lines.slice(1) : lines;

  let processedCount = 0;
  let skippedCount = 0;
  const errors = [];
  const touchedOperators = new Set();

  for (let idx = 0; idx < dataLines.length; idx += 1) {
    const rowCols = parseCsvLine(dataLines[idx]);
    const rowObj = {};
    headers.forEach((h, i) => {
      rowObj[h] = rowCols[i] ?? '';
    });

    const op = normalizeOperator(rowObj.operator);
    const circle = String(rowObj.circle || 'ALL').trim() || 'ALL';
    const category = normalizeCategoryLabel(rowObj.category || 'Unlimited');
    const amount = Math.round(Number(rowObj.amount ?? rowObj.price) * 100) / 100;
    const validity = String(rowObj.validity || '-').trim() || '-';
    const dataBenefit = String(rowObj.data_benefit ?? rowObj.data ?? '-').trim() || '-';
    const description = String(rowObj.description || '').trim();
    const isActiveRaw = String(rowObj.is_active ?? '1').trim();
    const isActive = isActiveRaw === '0' || isActiveRaw.toLowerCase() === 'false' ? 0 : 1;

    if (!rowObj.operator || !Number.isFinite(amount) || amount <= 0) {
      skippedCount += 1;
      errors.push(`Line ${idx + (hasHeader ? 2 : 1)}: Invalid operator or amount`);
      continue;
    }

    await pool.execute(
      `INSERT INTO operator_plans
        (operator, circle, category, amount, validity, data_benefit, description, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         validity = VALUES(validity),
         data_benefit = VALUES(data_benefit),
         description = VALUES(description),
         is_active = VALUES(is_active),
         updated_at = CURRENT_TIMESTAMP`,
      [op, circle, category, amount, validity, dataBenefit, description, isActive]
    );

    touchedOperators.add(op);
    processedCount += 1;
  }

  for (const op of touchedOperators) {
    await invalidatePlansCache(op);
  }

  return {
    totalRows: dataLines.length,
    processedCount,
    skippedCount,
    errors: errors.slice(0, 20),
  };
}

module.exports = {
  VALID_CATEGORIES,
  PLAN_CACHE_TTL_SECONDS,
  BROWSE_TTL_MS,
  ROFFER_TTL_MS,
  ensureOperatorPlansTable,
  getOperatorPlans,
  fetchBrowsePlans,
  fetchRofferPlans,
  fetchPlans,
  detectOperatorAndCircle,
  validateExtRechargeAmount,
  invalidatePlansCache,
  listAdminPlans,
  createAdminPlan,
  updateAdminPlan,
  deleteAdminPlan,
  bulkUpsertPlansFromCsv,
};
