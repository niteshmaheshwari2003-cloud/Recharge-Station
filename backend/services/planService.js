const axios = require('axios');

const BROWSE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const ROFFER_TTL_MS = 15 * 60 * 1000; // 15 minutes

const planCache = new Map();

function getCachedValue(key) {
  const entry = planCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    planCache.delete(key);
    return null;
  }
  return entry.value;
}

function setCachedValue(key, value, ttlMs) {
  planCache.set(key, {
    value,
    expiresAt: Date.now() + ttlMs,
    cachedAt: Date.now(),
  });
}

function normalizeOperator(op) {
  return String(op || 'JIO').trim().toUpperCase() || 'JIO';
}

function normalizeCircle(circle) {
  return String(circle || 'ALL').trim().toUpperCase() || 'ALL';
}

function buildMockBrowsePlans(operator, circle) {
  const op = normalizeOperator(operator);
  const circ = circle ? String(circle).trim() : 'ALL';

  const byOperator = {
    JIO: [
      { id: 'jio-19', category: 'DATA', price: 19, validity: '1 Day', data: '1.5 GB', description: 'Jio 1.5GB high-speed 4G/5G Data Booster pack.' },
      { id: 'jio-29', category: 'DATA', price: 29, validity: '2 Days', data: '2.5 GB', description: 'Jio 2.5GB Data Add-on pack for active base plans.' },
      { id: 'jio-100', category: 'TOPUP', price: 100, validity: 'Unlimited', data: '₹81.75 Talktime', description: 'Standard Top-up talktime balance for ISD/VAS.' },
      { id: 'jio-189', category: 'VALIDITY', price: 189, validity: '28 Days', data: '2 GB Total', description: 'Value pack with Unlimited Voice + 300 SMS + 2GB data.' },
      { id: 'jio-299', category: 'UNLIMITED', price: 299, validity: '28 Days', data: '1.5 GB/day', description: 'Unlimited calls, 100 SMS/day + 1.5GB/day 4G/5G data.' },
      { id: 'jio-349', category: 'UNLIMITED', price: 349, validity: '28 Days', data: '2 GB/day', description: 'Hero 5G Unlimited calls + True 5G + 2GB/day + JioCinema.' },
      { id: 'jio-899', category: 'UNLIMITED', price: 899, validity: '90 Days', data: '2 GB/day + 20 GB', description: '90 Days Unlimited calls + 2GB/day + extra 20GB + True 5G.' },
      { id: 'jio-1101', category: 'ROAMING', price: 1101, validity: '28 Days', data: 'International Roaming', description: 'Global Roaming usage credit ₹933 + 5 ISD SMS.' },
    ],
    AIRTEL: [
      { id: 'air-19', category: 'DATA', price: 19, validity: '1 Day', data: '1 GB', description: 'Airtel 1GB 1-Day emergency Data pack.' },
      { id: 'air-29', category: 'DATA', price: 29, validity: '1 Day', data: '2 GB', description: 'Airtel 2GB Night/Day Data booster pack.' },
      { id: 'air-100', category: 'TOPUP', price: 100, validity: 'Unlimited', data: '₹81.75 Talktime', description: 'Airtel Top-up talktime balance.' },
      { id: 'air-199', category: 'VALIDITY', price: 199, validity: '28 Days', data: '2 GB Total', description: 'Airtel Unlimited voice + 100 SMS/day + 2GB data + Wynk.' },
      { id: 'air-299', category: 'UNLIMITED', price: 299, validity: '28 Days', data: '1 GB/day', description: 'Unlimited calls + 100 SMS/day + 1GB/day + Airtel Thanks.' },
      { id: 'air-349', category: 'UNLIMITED', price: 349, validity: '28 Days', data: '1.5 GB/day', description: 'Unlimited 5G + Unlimited Calls + 1.5GB/day + Free Hellotunes.' },
      { id: 'air-859', category: 'UNLIMITED', price: 859, validity: '84 Days', data: '1.5 GB/day', description: '84 Days Unlimited 5G + Calls + Apollo 24|7.' },
      { id: 'air-649', category: 'ROAMING', price: 649, validity: '1 Day', data: '500 MB + 100 Mins', description: 'International Roaming 1-day pass across 180+ countries.' },
    ],
    VI: [
      { id: 'vi-19', category: 'DATA', price: 19, validity: '1 Day', data: '1 GB', description: 'Vi 1GB 1-Day Data sachet.' },
      { id: 'vi-29', category: 'DATA', price: 29, validity: '2 Days', data: '2 GB', description: 'Vi 2GB SuperHour Data booster.' },
      { id: 'vi-100', category: 'TOPUP', price: 100, validity: 'Unlimited', data: '₹81.75 Talktime', description: 'Vi Talktime top-up balance.' },
      { id: 'vi-179', category: 'VALIDITY', price: 179, validity: '28 Days', data: '1 GB Total', description: 'Vi Unlimited calls + 300 SMS + 1GB data.' },
      { id: 'vi-299', category: 'UNLIMITED', price: 299, validity: '28 Days', data: '1.5 GB/day', description: 'Vi Hero Unlimited: Binge All Night + Weekend Data Rollover.' },
      { id: 'vi-349', category: 'UNLIMITED', price: 349, validity: '28 Days', data: '1.5 GB/day', description: 'Vi Unlimited calls + 1.5GB/day + Vi Movies & TV.' },
      { id: 'vi-859', category: 'UNLIMITED', price: 859, validity: '84 Days', data: '1.5 GB/day', description: '84 Days Vi Hero Unlimited with Binge All Night.' },
      { id: 'vi-699', category: 'ROAMING', price: 699, validity: '1 Day', data: 'Unlimited Data/Calls', description: 'Vi Truly Unlimited International Roaming 24-Hr pack.' },
    ],
    BSNL: [
      { id: 'bsnl-16', category: 'DATA', price: 16, validity: '1 Day', data: '2 GB', description: 'BSNL Mini Data 2GB pack.' },
      { id: 'bsnl-29', category: 'VALIDITY', price: 29, validity: '5 Days', data: '1 GB/day', description: 'BSNL 5-Day STV Unlimited voice + 1GB/day.' },
      { id: 'bsnl-100', category: 'TOPUP', price: 100, validity: 'Unlimited', data: '₹81.75 Talktime', description: 'BSNL Main balance Top-up.' },
      { id: 'bsnl-107', category: 'VALIDITY', price: 107, validity: '35 Days', data: '3 GB + 200 Mins', description: 'BSNL 35-Day budget validity extension plan.' },
      { id: 'bsnl-199', category: 'UNLIMITED', price: 199, validity: '30 Days', data: '2 GB/day', description: 'BSNL 30 Days Unlimited voice + 2GB/day + 100 SMS/day.' },
      { id: 'bsnl-299', category: 'UNLIMITED', price: 299, validity: '30 Days', data: '3 GB/day', description: 'BSNL Heavy Data Unlimited calls + 3GB/day.' },
      { id: 'bsnl-599', category: 'UNLIMITED', price: 599, validity: '84 Days', data: '3 GB/day', description: 'BSNL 84 Days Unlimited calls + 3GB/day + Zing.' },
      { id: 'bsnl-167', category: 'ROAMING', price: 167, validity: '30 Days', data: 'International Roaming', description: 'BSNL International Roaming activation pack.' },
    ],
  };

  const baseList = byOperator[op] || byOperator.JIO;
  return baseList.map((plan) => ({
    ...plan,
    operator: op,
    circle: circ,
  }));
}

function buildMockRoffers(mobile, operator) {
  const op = normalizeOperator(operator);
  const masked = mobile ? `******${String(mobile).slice(-4)}` : 'Number';

  return [
    {
      id: `roffer-${op}-199`,
      category: 'ROFFER',
      price: 199,
      validity: '28 Days',
      data: '1.5 GB/day',
      operator: op,
      description: `Special R-Offer for ${masked} (${op}): Unlimited Calls + 1.5GB/day + 100 SMS/day.`,
    },
    {
      id: `roffer-${op}-249`,
      category: 'ROFFER',
      price: 249,
      validity: '28 Days',
      data: '2 GB/day',
      operator: op,
      description: `Exclusive ${op} R-Offer: Extra 500MB/day (Total 2GB/day) + Unlimited Voice for ${masked}.`,
    },
    {
      id: `roffer-${op}-299`,
      category: 'ROFFER',
      price: 299,
      validity: '30 Days',
      data: '2 GB/day',
      operator: op,
      description: `Personalized Loyalty Offer: Full 30 Days Unlimited + 2GB/day + OTT access.`,
    },
    {
      id: `roffer-${op}-349`,
      category: 'ROFFER',
      price: 349,
      validity: '35 Days',
      data: '2.5 GB/day',
      operator: op,
      description: `Mega R-Offer for ${masked}: 35 Days extended validity + 2.5GB/day 5G data.`,
    },
    {
      id: `roffer-${op}-666`,
      category: 'ROFFER',
      price: 666,
      validity: '77 Days',
      data: '1.5 GB/day',
      operator: op,
      description: `Best Value 77-Day R-Offer: Save ₹120 vs regular 84-day pack on ${op}.`,
    },
  ];
}

function normalizeLiveVendorPlans(rawData, fallbackCategory = 'UNLIMITED') {
  if (!rawData) return [];

  const plans = [];
  const categoryMap = {
    FULLTT: 'TOPUP',
    TOPUP: 'TOPUP',
    DATA: 'DATA',
    '3G/4G': 'DATA',
    '4G': 'DATA',
    RATE_CUTTER: 'VALIDITY',
    COMBO: 'VALIDITY',
    VALIDITY: 'VALIDITY',
    ROAMING: 'ROAMING',
    ROMAING: 'ROAMING',
    UNLIMITED: 'UNLIMITED',
    FRC: 'UNLIMITED',
    SPECIAL: 'ROFFER',
    ROFFER: 'ROFFER',
  };

  function pushItem(item, catKey) {
    if (!item || typeof item !== 'object') return;
    const price = Number(item.rs ?? item.price ?? item.amount ?? 0);
    if (!Number.isFinite(price) || price <= 0) return;
    const upperCat = String(catKey || item.category || fallbackCategory).toUpperCase();
    const mappedCat = categoryMap[upperCat] || fallbackCategory;
    plans.push({
      id: String(item.id || `${mappedCat}-${price}-${plans.length}`),
      category: mappedCat,
      price: Math.round(price * 100) / 100,
      validity: String(item.validity || item.Validity || '-'),
      data: String(item.data || item.Data || item.benefit || '-'),
      description: String(item.desc || item.description || item.Detail || ''),
    });
  }

  const root = rawData.records || rawData.plans || rawData.data || rawData;
  if (Array.isArray(root)) {
    root.forEach((item) => pushItem(item, fallbackCategory));
  } else if (root && typeof root === 'object') {
    for (const [key, list] of Object.entries(root)) {
      if (Array.isArray(list)) {
        list.forEach((item) => pushItem(item, key));
      }
    }
  }

  return plans;
}

function buildPlanApiUrl(baseUrl, replacements = {}) {
  let url = String(baseUrl || '').trim();
  for (const [k, v] of Object.entries(replacements)) {
    url = url.replace(new RegExp(`\\{${k}\\}`, 'gi'), encodeURIComponent(String(v ?? '')));
  }
  return url;
}

async function fetchBrowsePlans({ operator, circle }) {
  const op = normalizeOperator(operator);
  const circ = normalizeCircle(circle);
  const cacheKey = `browse:${op}:${circ}`;

  const cached = getCachedValue(cacheKey);
  if (cached) {
    return {
      ...cached,
      cached: true,
    };
  }

  const apiUrl = String(process.env.PLAN_API_URL || '').trim();
  const apiKey = String(process.env.PLAN_API_KEY || '').trim();

  if (apiUrl && apiKey) {
    try {
      const hasTemplate = /\{(operator|circle|api_key)\}/i.test(apiUrl);
      const requestUrl = hasTemplate
        ? buildPlanApiUrl(apiUrl, { operator: op, circle: circ, api_key: apiKey, type: 'browse' })
        : apiUrl;

      const resp = await axios.get(requestUrl, {
        params: hasTemplate ? undefined : { operator: op, circle: circ, api_key: apiKey, type: 'browse' },
        headers: { 'x-api-key': apiKey },
        timeout: 8000,
      });

      const livePlans = normalizeLiveVendorPlans(resp.data, 'UNLIMITED');
      if (livePlans.length > 0) {
        const result = {
          operator: op,
          circle: circle || 'ALL',
          source: 'LIVE',
          ttl_seconds: Math.round(BROWSE_TTL_MS / 1000),
          plans: livePlans,
        };
        setCachedValue(cacheKey, result, BROWSE_TTL_MS);
        return { ...result, cached: false };
      }
    } catch (err) {
      console.warn('[Plans] Live browse API fallback to mock:', err.message);
    }
  }

  const mockResult = {
    operator: op,
    circle: circle || 'ALL',
    source: 'MOCK',
    ttl_seconds: Math.round(BROWSE_TTL_MS / 1000),
    plans: buildMockBrowsePlans(op, circle),
  };
  setCachedValue(cacheKey, mockResult, BROWSE_TTL_MS);
  return { ...mockResult, cached: false };
}

async function fetchRofferPlans({ mobile, operator }) {
  const cleanMobile = String(mobile || '').trim();
  const op = normalizeOperator(operator);
  const cacheKey = `roffer:${op}:${cleanMobile}`;

  const cached = getCachedValue(cacheKey);
  if (cached) {
    return {
      ...cached,
      cached: true,
    };
  }

  const apiUrl = String(process.env.ROFFER_API_URL || process.env.PLAN_API_URL || '').trim();
  const apiKey = String(process.env.PLAN_API_KEY || '').trim();

  if (apiUrl && apiKey) {
    try {
      const hasTemplate = /\{(mobile|operator|api_key)\}/i.test(apiUrl);
      const requestUrl = hasTemplate
        ? buildPlanApiUrl(apiUrl, { mobile: cleanMobile, operator: op, api_key: apiKey, type: 'roffer' })
        : apiUrl;

      const resp = await axios.get(requestUrl, {
        params: hasTemplate
          ? undefined
          : { mobile: cleanMobile, operator: op, api_key: apiKey, type: 'roffer' },
        headers: { 'x-api-key': apiKey },
        timeout: 8000,
      });

      const livePlans = normalizeLiveVendorPlans(resp.data, 'ROFFER');
      if (livePlans.length > 0) {
        const result = {
          mobile: cleanMobile,
          operator: op,
          source: 'LIVE',
          ttl_seconds: Math.round(ROFFER_TTL_MS / 1000),
          plans: livePlans,
        };
        setCachedValue(cacheKey, result, ROFFER_TTL_MS);
        return { ...result, cached: false };
      }
    } catch (err) {
      console.warn('[Plans] Live R-Offer API fallback to mock:', err.message);
    }
  }

  const mockResult = {
    mobile: cleanMobile,
    operator: op,
    source: 'MOCK',
    ttl_seconds: Math.round(ROFFER_TTL_MS / 1000),
    plans: buildMockRoffers(cleanMobile, op),
  };
  setCachedValue(cacheKey, mockResult, ROFFER_TTL_MS);
  return { ...mockResult, cached: false };
}

const planDbPool = require('../config/db');
const planHttpClient = require('axios');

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

const DEFAULT_VALID_PLAN_DENOMINATIONS = {
  JIO: [10, 19, 29, 69, 100, 139, 149, 189, 199, 209, 239, 249, 299, 349, 399, 448, 666, 749, 859, 899, 999, 1199, 2999, 3599],
  AIRTEL: [10, 19, 22, 33, 49, 99, 100, 121, 155, 179, 199, 219, 249, 299, 349, 379, 449, 549, 599, 859, 979, 1799, 2999, 3599],
  VI: [10, 19, 24, 49, 99, 100, 155, 179, 189, 199, 239, 249, 299, 349, 379, 449, 579, 649, 859, 979, 1799, 2999, 3499],
  BSNL: [10, 16, 19, 48, 97, 99, 100, 107, 147, 153, 187, 199, 228, 247, 299, 347, 397, 599, 666, 797, 997, 1499, 1999, 2399],
};

let denominationsTableReady = false;

function normalizePlanOperatorKey(operator) {
  const raw = String(operator || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  if (raw.includes('JIO')) return 'JIO';
  if (raw.includes('AIRTEL') && (raw.includes('DTH') || raw.includes('DIGITAL'))) return 'AIRTEL_DTH';
  if (raw.includes('AIRTEL')) return 'AIRTEL';
  if (raw === 'VI' || raw.includes('VODAFONE') || raw.includes('IDEA')) return 'VI';
  if (raw.includes('BSNL')) return 'BSNL';
  return raw || 'JIO';
}

async function ensurePlanDenominationsTable() {
  if (denominationsTableReady) return;
  try {
    await planDbPool.execute(`
      CREATE TABLE IF NOT EXISTS operator_plan_denominations (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        operator VARCHAR(50) NOT NULL,
        circle VARCHAR(80) NOT NULL DEFAULT 'ALL',
        amount DECIMAL(10, 2) NOT NULL,
        category VARCHAR(50) NOT NULL DEFAULT 'UNLIMITED',
        validity VARCHAR(60) NULL,
        description VARCHAR(255) NULL,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_op_circle_amount (operator, circle, amount)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    const [[countRow]] = await planDbPool.execute(
      `SELECT COUNT(*) AS cnt FROM operator_plan_denominations`
    );
    if (Number(countRow?.cnt || 0) === 0) {
      const seedRows = [];
      for (const [opKey, amounts] of Object.entries(DEFAULT_VALID_PLAN_DENOMINATIONS)) {
        for (const amt of amounts) {
          seedRows.push([opKey, 'ALL', amt, amt <= 100 ? 'TOPUP' : 'UNLIMITED', null, `${opKey} valid plan ₹${amt}`]);
        }
      }
      if (seedRows.length > 0) {
        await planDbPool.query(
          `INSERT IGNORE INTO operator_plan_denominations (operator, circle, amount, category, validity, description) VALUES ?`,
          [seedRows]
        );
      }
    }
    denominationsTableReady = true;
  } catch (err) {
    console.warn('[PlanService] Could not initialize operator_plan_denominations:', err.message);
  }
}

/**
 * Placeholder service hook to detect telecom operator & circle for a 10-digit Indian mobile number.
 * Uses PLAN_API_URL / OPERATOR_LOOKUP_API_URL when configured, otherwise falls back to a local stub.
 */
async function detectOperatorAndCircle(mobile) {
  const cleanMobile = String(mobile || '').trim();
  if (!/^[6-9]\d{9}$/.test(cleanMobile)) {
    throw new Error('Please enter a valid 10-digit mobile number.');
  }

  const lookupUrl = (process.env.OPERATOR_LOOKUP_API_URL || '').trim();
  const apiKey = (process.env.PLAN_API_KEY || '').trim();
  if (lookupUrl && apiKey) {
    try {
      const resp = await planHttpClient.get(lookupUrl, {
        params: { mobile: cleanMobile, apikey: apiKey },
        timeout: 6000,
      });
      const payload = resp.data || {};
      const detectedOp = payload.operator || payload.Operator || payload.op;
      const detectedCircle = payload.circle || payload.Circle || 'ALL';
      if (detectedOp) {
        return {
          mobile: cleanMobile,
          operator: normalizePlanOperatorKey(detectedOp),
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
 * Placeholder / unified service wrapper to fetch browse plans for an operator & circle.
 * Delegates to fetchBrowsePlans so PlanAPI / vendor credentials in .env apply automatically.
 */
async function fetchPlans(operator, circle = 'ALL') {
  return fetchBrowsePlans({ operator, circle });
}

/**
 * Validates recharge amount against configurable minimum threshold and valid plan denominations.
 * Rejects arbitrary invalid amounts (e.g. ₹11) before any wallet deduction occurs.
 */
async function validateExtRechargeAmount({ operator, circle = 'ALL', amount }) {
  const minAmount = Math.max(
    1,
    Number(process.env.EXT_MIN_RECHARGE_AMOUNT || process.env.MIN_RECHARGE_AMOUNT || 10)
  );
  const strictDenominations =
    String(process.env.EXT_STRICT_PLAN_DENOMINATION || 'true').toLowerCase() !== 'false';

  if (!Number.isFinite(amount) || amount < minAmount) {
    return {
      valid: false,
      message: `Invalid recharge amount. Minimum allowed recharge amount is ₹${minAmount}.`,
    };
  }

  if (!strictDenominations) {
    return { valid: true, minAmount, strictDenominations: false };
  }

  const opKey = normalizePlanOperatorKey(operator);
  const circleKey = String(circle || 'ALL').trim().toUpperCase() || 'ALL';
  const allowedSet = new Set();

  await ensurePlanDenominationsTable();

  try {
    const [rows] = await planDbPool.execute(
      `SELECT amount
       FROM operator_plan_denominations
       WHERE is_active = 1
         AND UPPER(operator) IN (?, 'ALL')
         AND UPPER(circle) IN (?, 'ALL')`,
      [opKey, circleKey]
    );
    for (const row of rows) {
      const val = Number(row.amount);
      if (Number.isFinite(val)) allowedSet.add(val);
    }
  } catch (err) {
    console.warn('[PlanService] DB denomination lookup failed, falling back to plan list:', err.message);
  }

  try {
    const planResult = await fetchPlans(operator, circle || 'ALL');
    const plans = Array.isArray(planResult?.plans) ? planResult.plans : [];
    for (const p of plans) {
      const val = Number(p?.amount);
      if (Number.isFinite(val)) allowedSet.add(val);
    }
  } catch (err) {
    console.warn('[PlanService] fetchPlans denomination lookup skipped:', err.message);
  }

  if (allowedSet.size === 0) {
    for (const val of DEFAULT_VALID_PLAN_DENOMINATIONS[opKey] || DEFAULT_VALID_PLAN_DENOMINATIONS.JIO) {
      allowedSet.add(val);
    }
  }

  if (!allowedSet.has(Number(amount))) {
    return {
      valid: false,
      message: `Invalid recharge amount ₹${amount} for ${operator}. Please enter a valid plan denomination (min ₹${minAmount}).`,
    };
  }

  return { valid: true, minAmount, strictDenominations: true };
}

module.exports = {
  BROWSE_TTL_MS,
  ROFFER_TTL_MS,
  fetchBrowsePlans,
  fetchRofferPlans,
  fetchPlans,
  detectOperatorAndCircle,
  validateExtRechargeAmount,
};
