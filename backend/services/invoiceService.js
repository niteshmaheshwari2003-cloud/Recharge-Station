const crypto = require('crypto');
const PDFDocument = require('pdfkit');
const pool = require('../config/db');
const { ensureUserConfigSchema, normalizeUserGstMode } = require('./userConfigService');

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONTHLY_SYNTHETIC_ID_PATTERN = /^monthly-(\d{4}-(0[1-9]|1[0-2]))$/;
const GST_RATE = 0.18;

const GST_STATE_CODES = {
  'jammu and kashmir': '01',
  'himachal pradesh': '02',
  punjab: '03',
  chandigarh: '04',
  uttarakhand: '05',
  haryana: '06',
  delhi: '07',
  rajasthan: '08',
  'uttar pradesh': '09',
  bihar: '10',
  sikkim: '11',
  'arunachal pradesh': '12',
  nagaland: '13',
  manipur: '14',
  mizoram: '15',
  tripura: '16',
  meghalaya: '17',
  assam: '18',
  'west bengal': '19',
  jharkhand: '20',
  odisha: '21',
  chhattisgarh: '22',
  'madhya pradesh': '23',
  gujarat: '24',
  'dadra and nagar haveli and daman and diu': '26',
  maharashtra: '27',
  karnataka: '29',
  goa: '30',
  lakshadweep: '31',
  kerala: '32',
  'tamil nadu': '33',
  puducherry: '34',
  'andaman and nicobar islands': '35',
  telangana: '36',
  'andhra pradesh': '37',
  ladakh: '38',
};

let invoiceSchemaReadyPromise = null;

function round2(num) {
  const n = Number(num || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function getSellerInfo() {
  const gstin = String(process.env.COMPANY_GSTIN || '27AABCR1234F1Z5').trim();
  const state = String(process.env.COMPANY_STATE || 'Maharashtra').trim();
  return {
    name: String(process.env.COMPANY_NAME || 'Recharge Station Platform Pvt. Ltd.').trim(),
    gstin,
    state,
    state_code: getStateCode(state, gstin),
    address: String(
      process.env.COMPANY_ADDRESS || '2nd Floor, Tech Park, Andheri East, Mumbai, Maharashtra 400069'
    ).trim(),
    sac: '9984',
  };
}

function normalizeStateName(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getStateCode(stateName, gstin = '') {
  const g = String(gstin || '').trim();
  if (/^\d{2}/.test(g)) return g.slice(0, 2);
  const norm = normalizeStateName(stateName);
  return GST_STATE_CODES[norm] || '';
}

function isSameStateSupply(buyerState, buyerGstin, sellerState, sellerGstin) {
  const normBuyer = normalizeStateName(buyerState);
  const normSeller = normalizeStateName(sellerState);
  if (normBuyer && normSeller) {
    return normBuyer === normSeller;
  }
  const buyerCode = getStateCode(buyerState, buyerGstin);
  const sellerCode = getStateCode(sellerState, sellerGstin);
  if (buyerCode && sellerCode) {
    return buyerCode === sellerCode;
  }
  return true;
}

function isWithoutGstMode(gstMode) {
  return normalizeUserGstMode(gstMode, 'P2P') === 'WITHOUT_GST';
}

function getMonthBounds(month) {
  if (!MONTH_PATTERN.test(month)) {
    throw new Error('Month must be in YYYY-MM format (e.g. 2026-12)');
  }
  const [yearStr, monthStr] = month.split('-');
  const year = Number(yearStr);
  const mon = Number(monthStr);
  const start = `${yearStr}-${monthStr}-01 00:00:00`;
  const nextYear = mon === 12 ? year + 1 : year;
  const nextMon = mon === 12 ? 1 : mon + 1;
  const end = `${nextYear}-${String(nextMon).padStart(2, '0')}-01 00:00:00`;
  return { start, end };
}

/**
 * Legacy forward-calculation helper preserved for Admin invoice generation compatibility.
 */
function computeGstBreakdown(subtotal, gstMode = 'P2P') {
  const cleanSubtotal = round2(subtotal);
  if (isWithoutGstMode(gstMode)) {
    return {
      subtotal: cleanSubtotal,
      gst_amount: 0,
      cgst_amount: 0,
      sgst_amount: 0,
      igst_amount: 0,
      total_amount: cleanSubtotal,
    };
  }
  const gstAmount = round2(cleanSubtotal * GST_RATE);
  const cgstAmount = round2(gstAmount / 2);
  const sgstAmount = round2(gstAmount - cgstAmount);
  const totalAmount = round2(cleanSubtotal + gstAmount);
  return {
    subtotal: cleanSubtotal,
    gst_amount: gstAmount,
    cgst_amount: cgstAmount,
    sgst_amount: sgstAmount,
    igst_amount: 0,
    total_amount: totalAmount,
  };
}

/**
 * Inclusive 18% GST back-calculation for WITH_GST / P2P / P2A invoices,
 * and zero-GST bill-of-supply calculation for WITHOUT_GST statements.
 */
function computeInclusiveGstBreakdown({
  totalAmount,
  gstMode = 'P2P',
  buyerState = '',
  buyerGstin = '',
  sellerState = '',
  sellerGstin = '',
}) {
  const cleanTotal = round2(totalAmount);
  const normalizedMode = normalizeUserGstMode(gstMode, 'P2P') || 'P2P';

  if (normalizedMode === 'WITHOUT_GST') {
    return {
      gst_mode: 'WITHOUT_GST',
      invoice_type: 'WITHOUT_GST',
      type_label: 'Without GST Statement',
      tax_type: 'NONE',
      is_intra_state: false,
      taxable_value: 0,
      subtotal: cleanTotal,
      gst_amount: 0,
      cgst_amount: 0,
      sgst_amount: 0,
      igst_amount: 0,
      cgst_rate: 0,
      sgst_rate: 0,
      igst_rate: 0,
      total_amount: cleanTotal,
    };
  }

  const seller = getSellerInfo();
  const sameState = isSameStateSupply(
    buyerState,
    buyerGstin,
    sellerState || seller.state,
    sellerGstin || seller.gstin
  );

  const taxableValue = round2(cleanTotal / (1 + GST_RATE));
  const gstAmount = round2(cleanTotal - taxableValue);
  const cgstAmount = sameState ? round2(gstAmount / 2) : 0;
  const sgstAmount = sameState ? round2(gstAmount - cgstAmount) : 0;
  const igstAmount = sameState ? 0 : gstAmount;

  return {
    gst_mode: normalizedMode,
    invoice_type: 'WITH_GST',
    type_label: 'GST Tax Invoice',
    tax_type: sameState ? 'INTRA_STATE' : 'INTER_STATE',
    is_intra_state: sameState,
    taxable_value: taxableValue,
    subtotal: taxableValue,
    gst_amount: gstAmount,
    cgst_amount: cgstAmount,
    sgst_amount: sgstAmount,
    igst_amount: igstAmount,
    cgst_rate: sameState ? 9 : 0,
    sgst_rate: sameState ? 9 : 0,
    igst_rate: sameState ? 0 : 18,
    total_amount: cleanTotal,
  };
}

function numberToIndianWords(amount) {
  const num = Math.floor(Math.max(0, Number(amount || 0)));
  const paise = Math.round((Math.max(0, Number(amount || 0)) - num) * 100);
  const ones = [
    '',
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
    'Thirteen',
    'Fourteen',
    'Fifteen',
    'Sixteen',
    'Seventeen',
    'Eighteen',
    'Nineteen',
  ];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function twoDigits(n) {
    if (n === 0) return '';
    if (n < 20) return ones[n];
    return `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ''}`;
  }

  function threeDigits(n) {
    if (n === 0) return '';
    if (n < 100) return twoDigits(n);
    return `${ones[Math.floor(n / 100)]} Hundred${n % 100 ? ` ${twoDigits(n % 100)}` : ''}`;
  }

  if (num === 0 && paise === 0) return 'INR Zero Only';

  let rem = num;
  const parts = [];
  const crore = Math.floor(rem / 10000000);
  rem %= 10000000;
  const lakh = Math.floor(rem / 100000);
  rem %= 100000;
  const thousand = Math.floor(rem / 1000);
  rem %= 1000;

  if (crore) parts.push(`${threeDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rem) parts.push(threeDigits(rem));

  const rupeesText = parts.length > 0 ? parts.join(' ') : 'Zero';
  const paiseText = paise > 0 ? ` and ${twoDigits(paise)} Paise` : '';
  return `INR ${rupeesText}${paiseText} Only`;
}

async function ensureInvoiceSchema() {
  if (invoiceSchemaReadyPromise) return invoiceSchemaReadyPromise;

  invoiceSchemaReadyPromise = (async () => {
    try {
      await ensureUserConfigSchema();
      await pool.execute(`
        CREATE TABLE IF NOT EXISTS gst_invoices (
          id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
          invoice_number VARCHAR(64) NOT NULL UNIQUE,
          user_id BIGINT UNSIGNED NOT NULL,
          month VARCHAR(7) NOT NULL,
          subtotal DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
          gst_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
          total_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
          gst_mode VARCHAR(32) NULL DEFAULT 'P2P',
          invoice_type VARCHAR(32) NULL DEFAULT 'WITH_GST',
          tax_type VARCHAR(32) NULL DEFAULT 'INTRA_STATE',
          cgst_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
          sgst_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
          igst_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
          status VARCHAR(32) NOT NULL DEFAULT 'ISSUED',
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uniq_invoice_user_month (user_id, month),
          CONSTRAINT fk_gst_invoices_user FOREIGN KEY (user_id) REFERENCES users(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      const [cols] = await pool.execute('SHOW COLUMNS FROM gst_invoices');
      const existing = new Set(cols.map((c) => String(c.Field).toLowerCase()));
      const alters = [];
      if (!existing.has('gst_mode')) alters.push("ADD COLUMN gst_mode VARCHAR(32) NULL DEFAULT 'P2P'");
      if (!existing.has('invoice_type')) alters.push("ADD COLUMN invoice_type VARCHAR(32) NULL DEFAULT 'WITH_GST'");
      if (!existing.has('tax_type')) alters.push("ADD COLUMN tax_type VARCHAR(32) NULL DEFAULT 'INTRA_STATE'");
      if (!existing.has('cgst_amount')) alters.push('ADD COLUMN cgst_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00');
      if (!existing.has('sgst_amount')) alters.push('ADD COLUMN sgst_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00');
      if (!existing.has('igst_amount')) alters.push('ADD COLUMN igst_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00');
      if (!existing.has('status')) alters.push("ADD COLUMN status VARCHAR(32) NOT NULL DEFAULT 'ISSUED'");

      if (alters.length > 0) {
        await pool.execute(`ALTER TABLE gst_invoices ${alters.join(', ')}`);
      }
    } catch (err) {
      invoiceSchemaReadyPromise = null;
      throw err;
    }
  })();

  return invoiceSchemaReadyPromise;
}

function formatInvoiceRow(row) {
  const seller = getSellerInfo();
  const effectiveGstMode =
    normalizeUserGstMode(row.gst_mode || row.user_gst_mode, 'P2P') || 'P2P';
  const totalAmount = round2(
    Number(row.total_amount || 0) > 0 ? row.total_amount : row.subtotal || 0
  );
  const breakdown = computeInclusiveGstBreakdown({
    totalAmount,
    gstMode: effectiveGstMode,
    buyerState: row.user_state || row.state_id || '',
    buyerGstin: row.user_gst_number || row.gst_number || '',
    sellerState: seller.state,
    sellerGstin: seller.gstin,
  });

  return {
    id: row.id,
    invoice_number: row.invoice_number,
    user_id: Number(row.user_id),
    user_name: row.user_name || undefined,
    user_email: row.user_email !== undefined ? row.user_email : undefined,
    user_company: row.user_company || row.company_name || undefined,
    user_state: row.user_state || row.state_id || null,
    user_gst_number: row.user_gst_number || row.gst_number || null,
    month: row.month,
    gst_mode: breakdown.gst_mode,
    invoice_type: breakdown.invoice_type,
    type_label: breakdown.type_label,
    tax_type: breakdown.tax_type,
    is_intra_state: breakdown.is_intra_state,
    taxable_value: breakdown.taxable_value,
    subtotal: breakdown.invoice_type === 'WITH_GST' ? breakdown.taxable_value : totalAmount,
    gst_amount: breakdown.gst_amount,
    cgst_amount: breakdown.cgst_amount,
    sgst_amount: breakdown.sgst_amount,
    igst_amount: breakdown.igst_amount,
    cgst_rate: breakdown.cgst_rate,
    sgst_rate: breakdown.sgst_rate,
    igst_rate: breakdown.igst_rate,
    total_amount: totalAmount,
    wallet_credit_total:
      row.wallet_credit_total !== undefined ? round2(row.wallet_credit_total) : totalAmount,
    fund_load_count: Number(row.fund_load_count || 0),
    status: row.status || 'ISSUED',
    source: row.source || 'GENERATED',
    created_at: row.created_at,
  };
}

async function getSuccessTransactionsForMonth(userId, month) {
  const { start, end } = getMonthBounds(month);
  const [rows] = await pool.execute(
    `SELECT txn_id, mobile, operator, amount, op_ref_id, created_at
     FROM transactions
     WHERE user_id = ?
       AND status = 'SUCCESS'
       AND created_at >= ?
       AND created_at < ?
     ORDER BY created_at ASC`,
    [userId, start, end]
  );
  return rows;
}

async function getMonthlyWalletLoadsForUser(userId) {
  const [ledgerRows] = await pool
    .execute(
      `SELECT DATE_FORMAT(created_at, '%Y-%m') AS month,
              COUNT(*) AS load_count,
              COALESCE(SUM(amount), 0) AS total_amount,
              MAX(created_at) AS latest_at
       FROM wallet_ledger
       WHERE user_id = ?
         AND (
           txn_type IN ('FUND_LOAD', 'VAN_LOAD', 'CREDIT_GIVEN')
           OR (type = 'CREDIT' AND txn_id IS NULL)
         )
         AND amount > 0
       GROUP BY DATE_FORMAT(created_at, '%Y-%m')
       ORDER BY month DESC`,
      [userId]
    )
    .catch(() => [[]]);

  const [fundRows] = await pool
    .execute(
      `SELECT DATE_FORMAT(COALESCE(approved_at, created_at), '%Y-%m') AS month,
              COUNT(*) AS load_count,
              COALESCE(SUM(amount), 0) AS total_amount,
              MAX(COALESCE(approved_at, created_at)) AS latest_at
       FROM fund_requests
       WHERE user_id = ?
         AND UPPER(status) = 'APPROVED'
         AND amount > 0
       GROUP BY DATE_FORMAT(COALESCE(approved_at, created_at), '%Y-%m')
       ORDER BY month DESC`,
      [userId]
    )
    .catch(() => [[]]);

  const byMonth = new Map();
  for (const r of ledgerRows) {
    if (!r.month) continue;
    byMonth.set(String(r.month), {
      month: String(r.month),
      load_count: Number(r.load_count || 0),
      total_amount: round2(r.total_amount),
      latest_at: r.latest_at,
    });
  }
  for (const f of fundRows) {
    if (!f.month) continue;
    const key = String(f.month);
    const existing = byMonth.get(key);
    const fundTotal = round2(f.total_amount);
    if (!existing || fundTotal > existing.total_amount) {
      byMonth.set(key, {
        month: key,
        load_count: Math.max(Number(f.load_count || 0), existing?.load_count || 0),
        total_amount: Math.max(fundTotal, existing?.total_amount || 0),
        latest_at: f.latest_at || existing?.latest_at,
      });
    }
  }

  return byMonth;
}

async function getWalletLoadEntriesForMonth(userId, month) {
  const { start, end } = getMonthBounds(month);
  const [ledgerEntries] = await pool
    .execute(
      `SELECT id, txn_type, amount, opening_balance, closing_balance, remark, created_at
       FROM wallet_ledger
       WHERE user_id = ?
         AND created_at >= ?
         AND created_at < ?
         AND (
           txn_type IN ('FUND_LOAD', 'VAN_LOAD', 'CREDIT_GIVEN')
           OR (type = 'CREDIT' AND txn_id IS NULL)
         )
         AND amount > 0
       ORDER BY created_at ASC, id ASC`,
      [userId, start, end]
    )
    .catch(() => [[]]);

  if (ledgerEntries.length > 0) {
    return ledgerEntries.map((row) => ({
      id: `LED-${row.id}`,
      date: row.created_at,
      mode: row.txn_type || 'WALLET_LOAD',
      reference: `LED-${row.id}`,
      remark: row.remark || 'Wallet Credit',
      amount: round2(row.amount),
      opening_balance: round2(row.opening_balance),
      closing_balance: round2(row.closing_balance),
    }));
  }

  const [fundEntries] = await pool
    .execute(
      `SELECT id, amount, payment_mode, utr_number, approved_at, created_at
       FROM fund_requests
       WHERE user_id = ?
         AND UPPER(status) = 'APPROVED'
         AND COALESCE(approved_at, created_at) >= ?
         AND COALESCE(approved_at, created_at) < ?
         AND amount > 0
       ORDER BY COALESCE(approved_at, created_at) ASC, id ASC`,
      [userId, start, end]
    )
    .catch(() => [[]]);

  return fundEntries.map((f) => ({
    id: `FR-${f.id}`,
    date: f.approved_at || f.created_at,
    mode: f.payment_mode || 'IMPS',
    reference: f.utr_number || `FR-${f.id}`,
    remark: `Fund Request Approved (${f.payment_mode || 'IMPS'})`,
    amount: round2(f.amount),
    opening_balance: null,
    closing_balance: null,
  }));
}

/**
 * List the logged-in user's invoices (combining stored gst_invoices and monthly wallet/fund loads).
 */
async function listUserInvoices(userId, filters = {}) {
  await ensureInvoiceSchema();

  const [userRows] = await pool.execute(
    `SELECT id, name, email, phone, company_name, firm_name, gst_number, gst_mode, state_id, address, pincode
     FROM users
     WHERE id = ?
     LIMIT 1`,
    [userId]
  );

  if (userRows.length === 0) {
    return { gst_mode: 'P2P', invoices: [] };
  }

  const user = userRows[0];
  const userGstMode = normalizeUserGstMode(user.gst_mode, 'P2P') || 'P2P';

  const [storedRows, monthlyLoadsMap] = await Promise.all([
    pool.execute(
      `SELECT gi.*, u.name AS user_name, u.email AS user_email, u.phone AS user_phone,
              u.company_name AS user_company, u.firm_name AS user_firm_name,
              u.gst_mode AS user_gst_mode, u.state_id AS user_state,
              u.gst_number AS user_gst_number
       FROM gst_invoices gi
       JOIN users u ON u.id = gi.user_id
       WHERE gi.user_id = ?
       ORDER BY gi.month DESC, gi.created_at DESC, gi.id DESC`,
      [userId]
    ),
    getMonthlyWalletLoadsForUser(userId),
  ]);

  const storedList = storedRows[0] || [];
  const coveredMonths = new Set();
  const combined = [];

  for (const row of storedList) {
    coveredMonths.add(String(row.month));
    const loadMeta = monthlyLoadsMap.get(String(row.month));
    combined.push(
      formatInvoiceRow({
        ...row,
        gst_mode: row.gst_mode || userGstMode,
        wallet_credit_total: loadMeta ? loadMeta.total_amount : row.total_amount,
        fund_load_count: loadMeta ? loadMeta.load_count : 0,
        status: row.status || 'ISSUED',
        source: 'STORED',
      })
    );
  }

  for (const [month, loadMeta] of monthlyLoadsMap.entries()) {
    if (coveredMonths.has(month)) continue;
    if (Number(loadMeta.total_amount || 0) <= 0) continue;
    const prefix = isWithoutGstMode(userGstMode) ? 'BOS' : 'INV';
    const compactMonth = month.replace('-', '');
    const invoiceNumber = `${prefix}-${compactMonth}-${String(userId).padStart(4, '0')}`;

    combined.push(
      formatInvoiceRow({
        id: `monthly-${month}`,
        invoice_number: invoiceNumber,
        user_id: user.id,
        user_name: user.name,
        user_email: user.email,
        user_company: user.company_name || user.firm_name,
        user_state: user.state_id,
        user_gst_number: user.gst_number,
        user_gst_mode: userGstMode,
        gst_mode: userGstMode,
        month,
        total_amount: loadMeta.total_amount,
        wallet_credit_total: loadMeta.total_amount,
        fund_load_count: loadMeta.load_count,
        status: 'ISSUED',
        source: 'MONTHLY_WALLET_LOAD',
        created_at: loadMeta.latest_at || `${month}-01T00:00:00.000Z`,
      })
    );
  }

  let filtered = combined;
  if (filters.month && String(filters.month).trim() !== '') {
    const m = String(filters.month).trim();
    filtered = filtered.filter((inv) => inv.month === m);
  }
  if (filters.type && String(filters.type).trim() !== '' && String(filters.type).toUpperCase() !== 'ALL') {
    const t = String(filters.type).trim().toUpperCase();
    filtered = filtered.filter((inv) => inv.invoice_type === t);
  }
  if (filters.search && String(filters.search).trim() !== '') {
    const q = String(filters.search).trim().toLowerCase();
    filtered = filtered.filter(
      (inv) =>
        String(inv.invoice_number || '').toLowerCase().includes(q) ||
        String(inv.month || '').toLowerCase().includes(q) ||
        String(inv.type_label || '').toLowerCase().includes(q)
    );
  }

  filtered.sort((a, b) => {
    const monthCmp = String(b.month || '').localeCompare(String(a.month || ''));
    if (monthCmp !== 0) return monthCmp;
    return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
  });

  return {
    gst_mode: userGstMode,
    invoices: filtered,
  };
}

/**
 * Resolve either a stored numeric gst_invoices.id or synthetic monthly-YYYY-MM invoice for preview/download.
 */
async function resolveInvoiceForViewer(invoiceIdParam, requestingUser) {
  await ensureInvoiceSchema();
  const rawId = String(invoiceIdParam || '').trim();
  const monthlyMatch = rawId.match(MONTHLY_SYNTHETIC_ID_PATTERN);

  if (monthlyMatch) {
    const month = monthlyMatch[1];
    const targetUserId =
      requestingUser.role === 'ADMIN' && requestingUser.targetUserId
        ? Number(requestingUser.targetUserId)
        : Number(requestingUser.id);
    const { invoices } = await listUserInvoices(targetUserId, { month });
    const match = invoices.find((inv) => String(inv.id) === rawId) || invoices[0] || null;
    if (!match) return { errorStatus: 404, errorMessage: 'Invoice not found' };
    return { invoice: match, targetUserId };
  }

  const numericId = Number(rawId);
  if (!Number.isInteger(numericId) || numericId <= 0) {
    return { errorStatus: 400, errorMessage: 'Valid invoice ID is required' };
  }

  const [rows] = await pool.execute(
    `SELECT gi.*, u.name AS user_name, u.email AS user_email, u.phone AS user_phone,
            u.company_name AS user_company, u.firm_name AS user_firm_name,
            u.gst_mode AS user_gst_mode, u.state_id AS user_state,
            u.gst_number AS user_gst_number
     FROM gst_invoices gi
     JOIN users u ON u.id = gi.user_id
     WHERE gi.id = ?
     LIMIT 1`,
    [numericId]
  );

  if (rows.length === 0) {
    return { errorStatus: 404, errorMessage: 'Invoice not found' };
  }

  const row = rows[0];
  if (requestingUser.role !== 'ADMIN' && Number(row.user_id) !== Number(requestingUser.id)) {
    return { errorStatus: 403, errorMessage: 'You are not authorized to view this invoice' };
  }

  const monthlyLoadsMap = await getMonthlyWalletLoadsForUser(row.user_id);
  const loadMeta = monthlyLoadsMap.get(String(row.month));
  const formatted = formatInvoiceRow({
    ...row,
    wallet_credit_total: loadMeta ? loadMeta.total_amount : row.total_amount,
    fund_load_count: loadMeta ? loadMeta.load_count : 0,
    source: 'STORED',
  });

  return { invoice: formatted, targetUserId: Number(row.user_id) };
}

async function buildInvoicePreviewPayload(invoice) {
  const seller = getSellerInfo();
  const [userRows, aggRows, walletLoads] = await Promise.all([
    pool.execute(
      `SELECT id, name, email, phone, company_name, firm_name, gst_number, gst_mode, state_id, address, pincode
       FROM users
       WHERE id = ?
       LIMIT 1`,
      [invoice.user_id]
    ),
    pool.execute(
      `SELECT COUNT(*) AS txn_count, COALESCE(SUM(amount), 0) AS txn_volume
       FROM transactions
       WHERE user_id = ?
         AND status = 'SUCCESS'
         AND DATE_FORMAT(created_at, '%Y-%m') = ?`,
      [invoice.user_id, invoice.month]
    ),
    getWalletLoadEntriesForMonth(invoice.user_id, invoice.month),
  ]);

  const user = userRows[0][0] || {};
  const txnCount = Number(aggRows[0][0]?.txn_count || 0);
  const txnVolume = round2(aggRows[0][0]?.txn_volume || 0);
  const walletCreditTotal =
    walletLoads.length > 0
      ? round2(walletLoads.reduce((s, item) => s + Number(item.amount || 0), 0))
      : round2(invoice.wallet_credit_total || invoice.total_amount);

  const buyerState = user.state_id || invoice.user_state || '';
  const buyerGstin = user.gst_number || invoice.user_gst_number || '';
  const breakdown = computeInclusiveGstBreakdown({
    totalAmount: invoice.total_amount,
    gstMode: invoice.gst_mode,
    buyerState,
    buyerGstin,
    sellerState: seller.state,
    sellerGstin: seller.gstin,
  });

  return {
    ...invoice,
    user_phone: user.phone || null,
    user_company: user.company_name || user.firm_name || null,
    user_firm_name: user.firm_name || null,
    user_address: user.address || null,
    user_pincode: user.pincode || null,
    user_state: buyerState || null,
    user_gst_number: buyerGstin || null,
    txn_count: txnCount,
    txn_volume: txnVolume,
    wallet_credit_total: walletCreditTotal,
    fund_load_count: walletLoads.length || invoice.fund_load_count || 0,
    wallet_loads: walletLoads,
    buyer: {
      id: invoice.user_id,
      name: user.name || invoice.user_name || `User #${invoice.user_id}`,
      company_name: user.company_name || user.firm_name || user.name || '',
      gstin: buyerGstin || 'Unregistered',
      state: buyerState || seller.state,
      state_code: getStateCode(buyerState, buyerGstin),
      address: user.address || '',
      pincode: user.pincode || '',
      email: user.email || invoice.user_email || '',
      phone: user.phone || '',
      gst_mode: breakdown.gst_mode,
    },
    tax_breakdown: {
      gst_mode: breakdown.gst_mode,
      invoice_type: breakdown.invoice_type,
      type_label: breakdown.type_label,
      tax_type: breakdown.tax_type,
      is_intra_state: breakdown.is_intra_state,
      subtotal: breakdown.taxable_value,
      taxable_value: breakdown.taxable_value,
      cgst_rate: breakdown.cgst_rate,
      sgst_rate: breakdown.sgst_rate,
      igst_rate: breakdown.igst_rate,
      cgst_9: breakdown.cgst_amount,
      sgst_9: breakdown.sgst_amount,
      cgst_amount: breakdown.cgst_amount,
      sgst_amount: breakdown.sgst_amount,
      igst_amount: breakdown.igst_amount,
      gst_total: breakdown.gst_amount,
      total_amount: breakdown.total_amount,
      amount_in_words: numberToIndianWords(breakdown.total_amount),
    },
    seller,
  };
}

/**
 * Generate (or refresh) a monthly GST invoice for a user from wallet loads (fallback: SUCCESS txns).
 */
async function generateMonthlyInvoice(userId, month) {
  await ensureInvoiceSchema();

  const [userRows] = await pool.execute(
    'SELECT id, name, email, gst_mode, state_id, gst_number FROM users WHERE id = ? LIMIT 1',
    [userId]
  );
  if (userRows.length === 0) {
    const err = new Error('User not found');
    err.statusCode = 404;
    throw err;
  }

  const user = userRows[0];
  const userGstMode = normalizeUserGstMode(user.gst_mode, 'P2P') || 'P2P';
  const [txns, walletLoads] = await Promise.all([
    getSuccessTransactionsForMonth(userId, month),
    getWalletLoadEntriesForMonth(userId, month),
  ]);

  const walletTotal = round2(walletLoads.reduce((sum, item) => sum + Number(item.amount || 0), 0));
  const txnTotal = round2(txns.reduce((sum, txn) => sum + Number(txn.amount || 0), 0));
  const grossTotal = walletTotal > 0 ? walletTotal : txnTotal;

  const seller = getSellerInfo();
  const breakdown = computeInclusiveGstBreakdown({
    totalAmount: grossTotal,
    gstMode: userGstMode,
    buyerState: user.state_id || '',
    buyerGstin: user.gst_number || '',
    sellerState: seller.state,
    sellerGstin: seller.gstin,
  });

  const storedSubtotal =
    breakdown.invoice_type === 'WITH_GST' ? breakdown.taxable_value : breakdown.total_amount;

  const [existingRows] = await pool.execute(
    'SELECT id, invoice_number FROM gst_invoices WHERE user_id = ? AND month = ? LIMIT 1',
    [userId, month]
  );

  let invoiceId;
  if (existingRows.length > 0) {
    invoiceId = existingRows[0].id;
    await pool.execute(
      `UPDATE gst_invoices
       SET subtotal = ?, gst_amount = ?, total_amount = ?,
           gst_mode = ?, invoice_type = ?, tax_type = ?,
           cgst_amount = ?, sgst_amount = ?, igst_amount = ?, status = 'ISSUED'
       WHERE id = ?`,
      [
        storedSubtotal,
        breakdown.gst_amount,
        breakdown.total_amount,
        breakdown.gst_mode,
        breakdown.invoice_type,
        breakdown.tax_type,
        breakdown.cgst_amount,
        breakdown.sgst_amount,
        breakdown.igst_amount,
        invoiceId,
      ]
    );
  } else {
    const compactMonth = month.replace('-', '');
    const prefix = breakdown.invoice_type === 'WITHOUT_GST' ? 'BOS' : 'INV';
    const invoiceNumber = `${prefix}-${compactMonth}-${String(userId).padStart(4, '0')}-${crypto
      .randomBytes(2)
      .toString('hex')
      .toUpperCase()}`;

    const [insertResult] = await pool.execute(
      `INSERT INTO gst_invoices
         (invoice_number, user_id, month, subtotal, gst_amount, total_amount,
          gst_mode, invoice_type, tax_type, cgst_amount, sgst_amount, igst_amount, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ISSUED')`,
      [
        invoiceNumber,
        userId,
        month,
        storedSubtotal,
        breakdown.gst_amount,
        breakdown.total_amount,
        breakdown.gst_mode,
        breakdown.invoice_type,
        breakdown.tax_type,
        breakdown.cgst_amount,
        breakdown.sgst_amount,
        breakdown.igst_amount,
      ]
    );
    invoiceId = insertResult.insertId;
  }

  const [invoiceRows] = await pool.execute(
    `SELECT gi.*, u.name AS user_name, u.email AS user_email, u.state_id AS user_state,
            u.gst_number AS user_gst_number, u.gst_mode AS user_gst_mode
     FROM gst_invoices gi
     JOIN users u ON u.id = gi.user_id
     WHERE gi.id = ?`,
    [invoiceId]
  );

  return {
    invoice: formatInvoiceRow(invoiceRows[0]),
    cgst_amount: breakdown.cgst_amount,
    sgst_amount: breakdown.sgst_amount,
    igst_amount: breakdown.igst_amount,
    transaction_count: txns.length,
    fund_load_count: walletLoads.length,
  };
}

/**
 * Stream a formatted A4 PDF (Tally-style GST Tax Invoice OR Without GST Wallet Credit Statement).
 */
async function streamInvoicePdf(invoiceRow, res) {
  const preview = await buildInvoicePreviewPayload(
    typeof invoiceRow.invoice_type === 'string' ? invoiceRow : formatInvoiceRow(invoiceRow)
  );
  const isWithoutGst = preview.invoice_type === 'WITHOUT_GST';
  const tb = preview.tax_breakdown;
  const buyer = preview.buyer;
  const seller = preview.seller;

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${preview.invoice_number}.pdf"`
  );

  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  doc.pipe(res);

  // Header Banner
  doc
    .fontSize(18)
    .font('Helvetica-Bold')
    .fillColor('#111827')
    .text(isWithoutGst ? 'WALLET CREDIT STATEMENT (WITHOUT GST)' : 'TAX INVOICE', 40, 40);
  doc
    .fontSize(9.5)
    .font('Helvetica')
    .fillColor('#4b5563')
    .text(
      isWithoutGst
        ? 'Bill of Supply / Non-GST Wallet Credit Summary (No GST Charged)'
        : `${seller.name} | SAC ${seller.sac} — Telecommunication & Digital Recharge Services`
    );

  doc.moveDown(0.7);
  const topBoxY = doc.y;
  doc.rect(40, topBoxY, 515, 86).strokeColor('#cbd5e1').stroke();
  doc.moveTo(300, topBoxY).lineTo(300, topBoxY + 86).strokeColor('#cbd5e1').stroke();

  // Left box: Seller (if GST) or Account Holder (if Without GST)
  doc.font('Helvetica-Bold').fontSize(9).fillColor('#111827');
  if (isWithoutGst) {
    doc.text('Account Holder / Partner:', 48, topBoxY + 8);
    doc.font('Helvetica').fontSize(8.5).fillColor('#374151');
    doc.text(buyer.company_name || buyer.name, 48, topBoxY + 22, { width: 244 });
    doc.text(`Contact: ${buyer.name}${buyer.phone ? ` (${buyer.phone})` : ''}`, 48, topBoxY + 36, {
      width: 244,
    });
    doc.text(`Email: ${buyer.email || 'N/A'}`, 48, topBoxY + 49, { width: 244 });
    doc.text(`State: ${buyer.state || 'N/A'}`, 48, topBoxY + 62, { width: 244 });
  } else {
    doc.text('Supplier / Seller:', 48, topBoxY + 8);
    doc.font('Helvetica-Bold').fontSize(9).text(seller.name, 48, topBoxY + 21, { width: 244 });
    doc.font('Helvetica').fontSize(8.5).fillColor('#374151');
    doc.text(`GSTIN: ${seller.gstin}`, 48, topBoxY + 34, { width: 244 });
    doc.text(`State: ${seller.state}${seller.state_code ? ` (${seller.state_code})` : ''}`, 48, topBoxY + 47, {
      width: 244,
    });
    doc.text(seller.address, 48, topBoxY + 60, { width: 244 });
  }

  // Right box: Invoice metadata
  doc.font('Helvetica-Bold').fontSize(9).fillColor('#111827');
  doc.text('Statement / Invoice Details:', 310, topBoxY + 8);
  doc.font('Helvetica').fontSize(8.5).fillColor('#374151');
  doc.text(`No: ${preview.invoice_number}`, 310, topBoxY + 22);
  doc.text(`Billing Month: ${preview.month}`, 310, topBoxY + 35);
  doc.text(
    `Date: ${new Date(preview.created_at || Date.now()).toISOString().slice(0, 10)}`,
    310,
    topBoxY + 48
  );
  doc.text(`GST Mode: ${preview.gst_mode} | Status: ${preview.status}`, 310, topBoxY + 61);

  doc.y = topBoxY + 96;

  if (!isWithoutGst) {
    const buyerBoxY = doc.y;
    doc.rect(40, buyerBoxY, 515, 62).strokeColor('#cbd5e1').stroke();
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#111827');
    doc.text('Buyer / Billed To:', 48, buyerBoxY + 7);
    doc.font('Helvetica').fontSize(8.5).fillColor('#374151');
    doc.text(`${buyer.company_name || buyer.name} (User ID: ${buyer.id})`, 48, buyerBoxY + 20, {
      width: 310,
    });
    doc.text(`GSTIN: ${buyer.gstin} | Email: ${buyer.email || 'N/A'}`, 48, buyerBoxY + 33, {
      width: 310,
    });
    doc.text(
      `Place of Supply: ${buyer.state}${buyer.state_code ? ` (${buyer.state_code})` : ''} | ${
        tb.is_intra_state ? 'Intra-State (CGST+SGST)' : 'Inter-State (IGST)'
      }`,
      48,
      buyerBoxY + 46,
      { width: 495 }
    );
    doc.y = buyerBoxY + 74;
  }

  // Wallet Load / Credit Entries Table
  const entries = preview.wallet_loads || [];
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#111827').text(
    isWithoutGst ? 'Wallet Credit & Fund Load Summary' : 'Monthly Wallet Loads / Billing Particulars',
    40,
    doc.y
  );
  doc.moveDown(0.4);

  const drawHeader = () => {
    const y = doc.y;
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#1f2937');
    doc.text('Date', 40, y);
    doc.text('Mode', 120, y);
    doc.text('Reference / UTR', 200, y);
    doc.text('Particulars', 310, y);
    doc.text('Amount (INR)', 475, y, { width: 80, align: 'right' });
    doc.moveDown(0.35);
    doc.moveTo(40, doc.y).lineTo(555, doc.y).strokeColor('#cbd5e1').stroke();
    doc.moveDown(0.35);
  };

  drawHeader();
  doc.font('Helvetica').fontSize(8.5).fillColor('#111827');

  if (entries.length === 0) {
    doc.text(
      `Monthly consolidated billing record for ${preview.month} (${preview.txn_count} successful recharge(s)).`,
      40,
      doc.y
    );
    doc.moveDown(0.8);
  } else {
    for (const item of entries) {
      if (doc.y > 670) {
        doc.addPage();
        drawHeader();
        doc.font('Helvetica').fontSize(8.5).fillColor('#111827');
      }
      const rowY = doc.y;
      const dateStr = item.date ? new Date(item.date).toISOString().slice(0, 10) : preview.month;
      doc.text(dateStr, 40, rowY, { width: 75 });
      doc.text(String(item.mode || 'LOAD'), 120, rowY, { width: 75 });
      doc.text(String(item.reference || '-'), 200, rowY, { width: 105 });
      doc.text(String(item.remark || 'Wallet Credit'), 310, rowY, { width: 160 });
      doc.text(Number(item.amount || 0).toFixed(2), 475, rowY, { width: 80, align: 'right' });
      doc.moveDown(0.6);
    }
  }

  doc.moveDown(0.6);
  doc.moveTo(40, doc.y).lineTo(555, doc.y).strokeColor('#cbd5e1').stroke();
  doc.moveDown(0.8);

  if (doc.y > 650) doc.addPage();

  const labelX = 320;
  const valX = 465;
  const addLine = (label, val, bold = false) => {
    const y = doc.y;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 10.5 : 9.5).fillColor('#111827');
    doc.text(label, labelX, y, { width: 145 });
    doc.text(`INR ${Number(val || 0).toFixed(2)}`, valX, y, { width: 90, align: 'right' });
    doc.moveDown(0.5);
  };

  if (isWithoutGst) {
    addLine('Total Amount Received:', preview.total_amount);
    const cntY = doc.y;
    doc.font('Helvetica').fontSize(9.5).fillColor('#111827');
    doc.text('Wallet Credits Count:', labelX, cntY, { width: 145 });
    doc.text(String(preview.fund_load_count || entries.length), valX, cntY, {
      width: 90,
      align: 'right',
    });
    doc.moveDown(0.5);
    doc.moveTo(320, doc.y).lineTo(555, doc.y).strokeColor('#111827').stroke();
    doc.moveDown(0.4);
    addLine('Net Wallet Credited:', preview.wallet_credit_total, true);
    doc.moveDown(0.5);
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor('#4b5563')
      .text(`Amount in Words: ${tb.amount_in_words}`, 40, doc.y);
  } else {
    addLine('Taxable Value (Total / 1.18):', tb.taxable_value);
    if (tb.is_intra_state) {
      addLine('CGST (9%):', tb.cgst_amount);
      addLine('SGST (9%):', tb.sgst_amount);
    } else {
      addLine('IGST (18%):', tb.igst_amount);
    }
    addLine('Total GST (18% Incl.):', tb.gst_total);
    doc.moveTo(320, doc.y).lineTo(555, doc.y).strokeColor('#111827').stroke();
    doc.moveDown(0.4);
    addLine('Grand Total (Incl. GST):', tb.total_amount, true);
    doc.moveDown(0.5);
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor('#374151')
      .text(`Amount Chargeable (in words): ${tb.amount_in_words}`, 40, doc.y);
  }

  doc.moveDown(2);
  doc
    .font('Helvetica')
    .fontSize(8)
    .fillColor('#6b7280')
    .text(
      `Computer-generated ${isWithoutGst ? 'Wallet Credit Statement (Without GST)' : 'GST Tax Invoice'} for ${preview.month}.`,
      40,
      doc.y,
      { align: 'center', width: 515 }
    );

  doc.end();
}

module.exports = {
  MONTH_PATTERN,
  ensureInvoiceSchema,
  getSellerInfo,
  computeGstBreakdown,
  computeInclusiveGstBreakdown,
  formatInvoiceRow,
  listUserInvoices,
  resolveInvoiceForViewer,
  buildInvoicePreviewPayload,
  generateMonthlyInvoice,
  streamInvoicePdf,
};
