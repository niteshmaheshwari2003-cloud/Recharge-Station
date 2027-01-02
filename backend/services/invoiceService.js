const PDFDocument = require('pdfkit');
const pool = require('../config/db');
const { ensureUserConfigSchema, normalizeUserGstMode } = require('./userConfigService');

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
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

const STATE_ALIASES = {
  mp: 'madhya pradesh',
  'mp cg': 'madhya pradesh',
  'mp and cg': 'madhya pradesh',
  mh: 'maharashtra',
  rj: 'rajasthan',
  gj: 'gujarat',
  dl: 'delhi',
  'new delhi': 'delhi',
  up: 'uttar pradesh',
  'up west': 'uttar pradesh',
  'up east': 'uttar pradesh',
  pb: 'punjab',
  br: 'bihar',
  ka: 'karnataka',
  tn: 'tamil nadu',
  wb: 'west bengal',
  hr: 'haryana',
  ap: 'andhra pradesh',
  ts: 'telangana',
  cg: 'chhattisgarh',
};

let invoiceSchemaReadyPromise = null;

function round2(num) {
  const n = Number(num || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function getPreviousMonthStr(referenceDate = new Date()) {
  const y = referenceDate.getUTCFullYear();
  const m = referenceDate.getUTCMonth(); // 0-indexed current month -> previous month
  const prev = new Date(Date.UTC(y, m - 1, 1));
  return `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`;
}

function getSellerInfo() {
  const gstin = String(process.env.COMPANY_GSTIN || '23AABCR1234F1Z5').trim();
  const state = String(process.env.COMPANY_STATE || 'Madhya Pradesh').trim();
  return {
    name: String(process.env.COMPANY_NAME || 'Recharge Station Platform Pvt. Ltd.').trim(),
    gstin,
    state,
    state_code: getStateCode(state, gstin),
    address: String(
      process.env.COMPANY_ADDRESS || '2nd Floor, Business Center, Indore, Madhya Pradesh 452001'
    ).trim(),
    sac: '9984',
  };
}

function normalizeStateName(value) {
  const cleaned = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return STATE_ALIASES[cleaned] || cleaned;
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
 * Legacy forward-calculation helper kept for existing Admin callers if needed.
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
      round_off: 0,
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
    round_off: 0,
    total_amount: totalAmount,
  };
}

/**
 * Inclusive 18% GST back-calculation with CGST/SGST (same-state) vs IGST (inter-state) + round-off,
 * and zero-GST Bill-of-Supply calculation for WITHOUT_GST statements.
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
      round_off: 0,
      total_amount: cleanTotal,
    };
  }

  const seller = getSellerInfo();
  const resolvedSellerState = sellerState || seller.state;
  const resolvedSellerGstin = sellerGstin || seller.gstin;
  const sameState = isSameStateSupply(
    buyerState,
    buyerGstin,
    resolvedSellerState,
    resolvedSellerGstin
  );

  const taxableValue = round2(cleanTotal / (1 + GST_RATE));
  let cgstAmount = 0;
  let sgstAmount = 0;
  let igstAmount = 0;

  if (sameState) {
    cgstAmount = round2(taxableValue * 0.09);
    sgstAmount = round2(taxableValue * 0.09);
  } else {
    igstAmount = round2(taxableValue * 0.18);
  }

  const gstAmount = round2(cgstAmount + sgstAmount + igstAmount);
  const computedSum = round2(taxableValue + gstAmount);
  const roundOff = round2(cleanTotal - computedSum);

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
    round_off: roundOff,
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

      await pool.execute(`
        CREATE TABLE IF NOT EXISTS invoices (
          id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
          invoice_no VARCHAR(64) NOT NULL UNIQUE,
          user_id BIGINT UNSIGNED NOT NULL,
          month VARCHAR(7) NOT NULL,
          gst_mode VARCHAR(32) NOT NULL DEFAULT 'P2P',
          invoice_type VARCHAR(32) NOT NULL DEFAULT 'WITH_GST',
          tax_type VARCHAR(32) NOT NULL DEFAULT 'INTRA_STATE',
          buyer_state VARCHAR(64) NULL,
          seller_state VARCHAR(64) NULL,
          taxable_value DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
          cgst_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
          sgst_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
          igst_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
          gst_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
          round_off DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
          total_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
          wallet_credit_total DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
          fund_load_count INT NOT NULL DEFAULT 0,
          status VARCHAR(32) NOT NULL DEFAULT 'ISSUED',
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uniq_invoices_user_month (user_id, month),
          INDEX idx_invoices_user_month (user_id, month),
          CONSTRAINT fk_invoices_user FOREIGN KEY (user_id) REFERENCES users(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      // Backfill any legacy rows from gst_invoices into invoices once
      await pool
        .execute(
          `INSERT IGNORE INTO invoices
             (invoice_no, user_id, month, gst_mode, invoice_type, tax_type, buyer_state, seller_state,
              taxable_value, cgst_amount, sgst_amount, igst_amount, gst_amount, round_off, total_amount,
              wallet_credit_total, fund_load_count, status, created_at)
           SELECT gi.invoice_number,
                  gi.user_id,
                  gi.month,
                  COALESCE(u.gst_mode, 'P2P'),
                  CASE WHEN UPPER(COALESCE(u.gst_mode, 'P2P')) = 'WITHOUT_GST' THEN 'WITHOUT_GST' ELSE 'WITH_GST' END,
                  'INTRA_STATE',
                  u.state_id,
                  ?,
                  CASE WHEN UPPER(COALESCE(u.gst_mode, 'P2P')) = 'WITHOUT_GST' THEN 0.00 ELSE gi.subtotal END,
                  ROUND(gi.gst_amount / 2, 2),
                  ROUND(gi.gst_amount - ROUND(gi.gst_amount / 2, 2), 2),
                  0.00,
                  gi.gst_amount,
                  0.00,
                  gi.total_amount,
                  gi.total_amount,
                  0,
                  'ISSUED',
                  gi.created_at
           FROM gst_invoices gi
           JOIN users u ON u.id = gi.user_id`,
          [getSellerInfo().state]
        )
        .catch(() => {});
    } catch (err) {
      invoiceSchemaReadyPromise = null;
      throw err;
    }
  })();

  return invoiceSchemaReadyPromise;
}

function formatInvoiceRow(row) {
  const seller = getSellerInfo();
  const invoiceNo = row.invoice_no || row.invoice_number;
  const effectiveGstMode =
    normalizeUserGstMode(row.gst_mode || row.user_gst_mode, 'P2P') || 'P2P';
  const totalAmount = round2(
    Number(row.total_amount || 0) > 0 ? row.total_amount : row.taxable_value || row.subtotal || 0
  );
  const buyerState = row.buyer_state || row.user_state || row.state_id || '';
  const sellerState = row.seller_state || seller.state;

  const computed = computeInclusiveGstBreakdown({
    totalAmount,
    gstMode: effectiveGstMode,
    buyerState,
    buyerGstin: row.user_gst_number || row.gst_number || '',
    sellerState,
    sellerGstin: seller.gstin,
  });

  // Preserve locked DB columns when present, or fall back to computed breakdown
  const isWithoutGst = computed.invoice_type === 'WITHOUT_GST';
  const taxableValue = isWithoutGst
    ? 0
    : Number(row.taxable_value || 0) > 0
    ? round2(row.taxable_value)
    : computed.taxable_value;
  const cgstAmount = isWithoutGst
    ? 0
    : row.cgst_amount !== undefined && row.cgst_amount !== null && Number(row.gst_amount || 0) > 0
    ? round2(row.cgst_amount)
    : computed.cgst_amount;
  const sgstAmount = isWithoutGst
    ? 0
    : row.sgst_amount !== undefined && row.sgst_amount !== null && Number(row.gst_amount || 0) > 0
    ? round2(row.sgst_amount)
    : computed.sgst_amount;
  const igstAmount = isWithoutGst
    ? 0
    : row.igst_amount !== undefined && row.igst_amount !== null && Number(row.gst_amount || 0) > 0
    ? round2(row.igst_amount)
    : computed.igst_amount;
  const gstAmount = isWithoutGst
    ? 0
    : round2(cgstAmount + sgstAmount + igstAmount || row.gst_amount || computed.gst_amount);
  const roundOff = isWithoutGst
    ? 0
    : row.round_off !== undefined && row.round_off !== null
    ? round2(row.round_off)
    : round2(totalAmount - round2(taxableValue + gstAmount));
  const isIntraState = isWithoutGst
    ? false
    : row.tax_type
    ? String(row.tax_type).toUpperCase() !== 'INTER_STATE'
    : computed.is_intra_state;

  return {
    id: Number(row.id),
    invoice_no: invoiceNo,
    invoice_number: invoiceNo,
    user_id: Number(row.user_id),
    user_name: row.user_name || undefined,
    user_email: row.user_email !== undefined ? row.user_email : undefined,
    user_company: row.user_company || row.company_name || undefined,
    user_state: buyerState || null,
    user_gst_number: row.user_gst_number || row.gst_number || null,
    buyer_state: buyerState || sellerState,
    seller_state: sellerState,
    month: row.month,
    gst_mode: computed.gst_mode,
    invoice_type: computed.invoice_type,
    type_label: computed.type_label,
    tax_type: isWithoutGst ? 'NONE' : isIntraState ? 'INTRA_STATE' : 'INTER_STATE',
    is_intra_state: isIntraState,
    taxable_value: taxableValue,
    subtotal: isWithoutGst ? totalAmount : taxableValue,
    gst_amount: gstAmount,
    cgst_amount: cgstAmount,
    sgst_amount: sgstAmount,
    igst_amount: igstAmount,
    cgst_rate: isWithoutGst ? 0 : isIntraState ? 9 : 0,
    sgst_rate: isWithoutGst ? 0 : isIntraState ? 9 : 0,
    igst_rate: isWithoutGst ? 0 : isIntraState ? 0 : 18,
    round_off: roundOff,
    total_amount: totalAmount,
    wallet_credit_total:
      row.wallet_credit_total !== undefined && Number(row.wallet_credit_total || 0) > 0
        ? round2(row.wallet_credit_total)
        : totalAmount,
    fund_load_count: Number(row.fund_load_count || 0),
    status: row.status || 'ISSUED',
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

async function getNextSequentialInvoiceNo(conn, month, gstMode) {
  const prefix = isWithoutGstMode(gstMode) ? 'BOS' : 'INV';
  const compactMonth = month.replace('-', '');
  const pattern = `${prefix}-${compactMonth}-%`;

  const [rows] = await conn.execute(
    `SELECT invoice_no
     FROM invoices
     WHERE invoice_no LIKE ?
     ORDER BY id DESC
     LIMIT 50`,
    [pattern]
  );

  let maxSeq = 0;
  for (const r of rows) {
    const parts = String(r.invoice_no || '').split('-');
    const lastPart = parts[parts.length - 1];
    const parsed = Number.parseInt(lastPart, 10);
    if (Number.isInteger(parsed) && parsed > maxSeq) {
      maxSeq = parsed;
    }
  }

  return `${prefix}-${compactMonth}-${String(maxSeq + 1).padStart(4, '0')}`;
}

/**
 * List the logged-in user's invoices directly from the `invoices` table.
 * Always returns { gst_mode, invoices: [...] } (never throws 404 when empty).
 */
async function listUserInvoices(userId, filters = {}) {
  await ensureInvoiceSchema();

  const [userRows] = await pool.execute(
    'SELECT id, gst_mode FROM users WHERE id = ? LIMIT 1',
    [userId]
  );
  const userGstMode =
    userRows.length > 0 ? normalizeUserGstMode(userRows[0].gst_mode, 'P2P') || 'P2P' : 'P2P';

  const conditions = ['i.user_id = ?'];
  const params = [userId];

  if (filters.month && String(filters.month).trim() !== '') {
    conditions.push('i.month = ?');
    params.push(String(filters.month).trim());
  }
  if (filters.type && String(filters.type).trim() !== '' && String(filters.type).toUpperCase() !== 'ALL') {
    conditions.push('UPPER(i.invoice_type) = ?');
    params.push(String(filters.type).trim().toUpperCase());
  }
  if (filters.search && String(filters.search).trim() !== '') {
    const like = `%${String(filters.search).trim()}%`;
    conditions.push('(i.invoice_no LIKE ? OR i.month LIKE ? OR i.gst_mode LIKE ?)');
    params.push(like, like, like);
  }

  const [rows] = await pool.execute(
    `SELECT i.*, u.name AS user_name, u.email AS user_email, u.phone AS user_phone,
            u.company_name AS user_company, u.firm_name AS user_firm_name,
            u.gst_mode AS user_gst_mode, u.state_id AS user_state,
            u.gst_number AS user_gst_number
     FROM invoices i
     JOIN users u ON u.id = i.user_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY i.month DESC, i.created_at DESC, i.id DESC`,
    params
  );

  return {
    gst_mode: userGstMode,
    invoices: rows.map(formatInvoiceRow),
  };
}

/**
 * Resolve an invoice row from `invoices` by id (or invoice_no) and enforce ownership.
 */
async function resolveInvoiceForViewer(invoiceIdParam, requestingUser) {
  await ensureInvoiceSchema();
  const rawId = String(invoiceIdParam || '').trim();
  const numericId = Number(rawId);

  let rows;
  if (Number.isInteger(numericId) && numericId > 0) {
    [rows] = await pool.execute(
      `SELECT i.*, u.name AS user_name, u.email AS user_email, u.phone AS user_phone,
              u.company_name AS user_company, u.firm_name AS user_firm_name,
              u.gst_mode AS user_gst_mode, u.state_id AS user_state,
              u.gst_number AS user_gst_number
       FROM invoices i
       JOIN users u ON u.id = i.user_id
       WHERE i.id = ?
       LIMIT 1`,
      [numericId]
    );
  } else if (rawId) {
    [rows] = await pool.execute(
      `SELECT i.*, u.name AS user_name, u.email AS user_email, u.phone AS user_phone,
              u.company_name AS user_company, u.firm_name AS user_firm_name,
              u.gst_mode AS user_gst_mode, u.state_id AS user_state,
              u.gst_number AS user_gst_number
       FROM invoices i
       JOIN users u ON u.id = i.user_id
       WHERE i.invoice_no = ?
       LIMIT 1`,
      [rawId]
    );
  } else {
    return { errorStatus: 400, errorMessage: 'Valid invoice ID is required' };
  }

  if (!rows || rows.length === 0) {
    return { errorStatus: 404, errorMessage: 'Invoice not found' };
  }

  const row = rows[0];
  if (requestingUser.role !== 'ADMIN' && Number(row.user_id) !== Number(requestingUser.id)) {
    return { errorStatus: 403, errorMessage: 'You are not authorized to view this invoice' };
  }

  return { invoice: formatInvoiceRow(row), targetUserId: Number(row.user_id) };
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

  const buyerState = invoice.buyer_state || user.state_id || seller.state;
  const buyerGstin = user.gst_number || invoice.user_gst_number || '';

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
      gst_mode: invoice.gst_mode,
    },
    tax_breakdown: {
      gst_mode: invoice.gst_mode,
      invoice_type: invoice.invoice_type,
      type_label: invoice.type_label,
      tax_type: invoice.tax_type,
      is_intra_state: invoice.is_intra_state,
      subtotal: invoice.taxable_value,
      taxable_value: invoice.taxable_value,
      cgst_rate: invoice.cgst_rate,
      sgst_rate: invoice.sgst_rate,
      igst_rate: invoice.igst_rate,
      cgst_9: invoice.cgst_amount,
      sgst_9: invoice.sgst_amount,
      cgst_amount: invoice.cgst_amount,
      sgst_amount: invoice.sgst_amount,
      igst_amount: invoice.igst_amount,
      gst_total: invoice.gst_amount,
      round_off: invoice.round_off,
      total_amount: invoice.total_amount,
      amount_in_words: numberToIndianWords(invoice.total_amount),
    },
    seller,
  };
}

/**
 * Generate (or refresh) a monthly invoice for a single user in `invoices` (and mirror in `gst_invoices`).
 */
async function generateMonthlyInvoice(userId, month, options = {}) {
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
  const grossTotal = options.walletLoadsOnly
    ? walletTotal
    : walletTotal > 0
    ? walletTotal
    : txnTotal;

  if (options.skipIfZero && grossTotal <= 0) {
    return { skipped: true, user_id: userId, month, reason: 'No wallet loads or billing volume' };
  }

  const seller = getSellerInfo();
  const buyerState = user.state_id || seller.state;
  const breakdown = computeInclusiveGstBreakdown({
    totalAmount: grossTotal,
    gstMode: userGstMode,
    buyerState,
    buyerGstin: user.gst_number || '',
    sellerState: seller.state,
    sellerGstin: seller.gstin,
  });

  const conn = await pool.getConnection();
  let invoiceId;
  let invoiceNo;
  try {
    await conn.beginTransaction();

    const [existingRows] = await conn.execute(
      'SELECT id, invoice_no FROM invoices WHERE user_id = ? AND month = ? LIMIT 1 FOR UPDATE',
      [userId, month]
    );

    if (existingRows.length > 0) {
      invoiceId = existingRows[0].id;
      invoiceNo = existingRows[0].invoice_no;
      await conn.execute(
        `UPDATE invoices
         SET gst_mode = ?, invoice_type = ?, tax_type = ?, buyer_state = ?, seller_state = ?,
             taxable_value = ?, cgst_amount = ?, sgst_amount = ?, igst_amount = ?, gst_amount = ?,
             round_off = ?, total_amount = ?, wallet_credit_total = ?, fund_load_count = ?, status = 'ISSUED'
         WHERE id = ?`,
        [
          breakdown.gst_mode,
          breakdown.invoice_type,
          breakdown.tax_type,
          buyerState,
          seller.state,
          breakdown.taxable_value,
          breakdown.cgst_amount,
          breakdown.sgst_amount,
          breakdown.igst_amount,
          breakdown.gst_amount,
          breakdown.round_off,
          breakdown.total_amount,
          walletTotal > 0 ? walletTotal : breakdown.total_amount,
          walletLoads.length,
          invoiceId,
        ]
      );
    } else {
      invoiceNo = await getNextSequentialInvoiceNo(conn, month, breakdown.gst_mode);
      const [insertRes] = await conn.execute(
        `INSERT INTO invoices
           (invoice_no, user_id, month, gst_mode, invoice_type, tax_type, buyer_state, seller_state,
            taxable_value, cgst_amount, sgst_amount, igst_amount, gst_amount, round_off, total_amount,
            wallet_credit_total, fund_load_count, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ISSUED')`,
        [
          invoiceNo,
          userId,
          month,
          breakdown.gst_mode,
          breakdown.invoice_type,
          breakdown.tax_type,
          buyerState,
          seller.state,
          breakdown.taxable_value,
          breakdown.cgst_amount,
          breakdown.sgst_amount,
          breakdown.igst_amount,
          breakdown.gst_amount,
          breakdown.round_off,
          breakdown.total_amount,
          walletTotal > 0 ? walletTotal : breakdown.total_amount,
          walletLoads.length,
        ]
      );
      invoiceId = insertRes.insertId;
    }

    // Mirror into legacy gst_invoices table so any legacy reports stay synced
    await conn
      .execute(
        `INSERT INTO gst_invoices
           (invoice_number, user_id, month, subtotal, gst_amount, total_amount,
            gst_mode, invoice_type, tax_type, cgst_amount, sgst_amount, igst_amount, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ISSUED')
         ON DUPLICATE KEY UPDATE
           subtotal = VALUES(subtotal),
           gst_amount = VALUES(gst_amount),
           total_amount = VALUES(total_amount),
           gst_mode = VALUES(gst_mode),
           invoice_type = VALUES(invoice_type),
           tax_type = VALUES(tax_type),
           cgst_amount = VALUES(cgst_amount),
           sgst_amount = VALUES(sgst_amount),
           igst_amount = VALUES(igst_amount),
           status = 'ISSUED'`,
        [
          invoiceNo,
          userId,
          month,
          breakdown.invoice_type === 'WITH_GST' ? breakdown.taxable_value : breakdown.total_amount,
          breakdown.gst_amount,
          breakdown.total_amount,
          breakdown.gst_mode,
          breakdown.invoice_type,
          breakdown.tax_type,
          breakdown.cgst_amount,
          breakdown.sgst_amount,
          breakdown.igst_amount,
        ]
      )
      .catch(() => {});

    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }

  const [invoiceRows] = await pool.execute(
    `SELECT i.*, u.name AS user_name, u.email AS user_email, u.state_id AS user_state,
            u.gst_number AS user_gst_number, u.gst_mode AS user_gst_mode
     FROM invoices i
     JOIN users u ON u.id = i.user_id
     WHERE i.id = ?`,
    [invoiceId]
  );

  return {
    skipped: false,
    invoice: formatInvoiceRow(invoiceRows[0]),
    cgst_amount: breakdown.cgst_amount,
    sgst_amount: breakdown.sgst_amount,
    igst_amount: breakdown.igst_amount,
    round_off: breakdown.round_off,
    transaction_count: txns.length,
    fund_load_count: walletLoads.length,
  };
}

/**
 * Generate monthly invoices for ALL users who had approved wallet/fund loads
 * during the target month (defaults to the previous calendar month).
 */
async function generateMonthlyInvoices(targetMonth = null) {
  await ensureInvoiceSchema();

  const month =
    typeof targetMonth === 'string' && MONTH_PATTERN.test(targetMonth.trim())
      ? targetMonth.trim()
      : getPreviousMonthStr();
  const { start, end } = getMonthBounds(month);

  const [ledgerUsers, fundUsers] = await Promise.all([
    pool
      .execute(
        `SELECT DISTINCT user_id
         FROM wallet_ledger
         WHERE created_at >= ? AND created_at < ?
           AND (
             txn_type IN ('FUND_LOAD', 'VAN_LOAD', 'CREDIT_GIVEN')
             OR (type = 'CREDIT' AND txn_id IS NULL)
           )
           AND amount > 0`,
        [start, end]
      )
      .catch(() => [[]]),
    pool
      .execute(
        `SELECT DISTINCT user_id
         FROM fund_requests
         WHERE UPPER(status) = 'APPROVED'
           AND COALESCE(approved_at, created_at) >= ?
           AND COALESCE(approved_at, created_at) < ?
           AND amount > 0`,
        [start, end]
      )
      .catch(() => [[]]),
  ]);

  const userIdSet = new Set();
  for (const r of ledgerUsers[0] || []) {
    if (r.user_id) userIdSet.add(Number(r.user_id));
  }
  for (const f of fundUsers[0] || []) {
    if (f.user_id) userIdSet.add(Number(f.user_id));
  }

  const generated = [];
  const skipped = [];

  for (const uid of Array.from(userIdSet).sort((a, b) => a - b)) {
    const res = await generateMonthlyInvoice(uid, month, {
      walletLoadsOnly: true,
      skipIfZero: true,
    });
    if (res.skipped) {
      skipped.push(res);
    } else if (res.invoice) {
      generated.push(res.invoice);
    }
  }

  return {
    month,
    total_candidates: userIdSet.size,
    generated_count: generated.length,
    skipped_count: skipped.length,
    invoices: generated,
  };
}

/**
 * Stream a formatted A4 PDF (Tally-style GST Tax Invoice OR Without GST Statement)
 * directly to the Express response using pdfkit.
 */
async function streamInvoicePdf(invoiceRow, res) {
  const preview = await buildInvoicePreviewPayload(
    typeof invoiceRow.invoice_type === 'string' && invoiceRow.invoice_no
      ? invoiceRow
      : formatInvoiceRow(invoiceRow)
  );
  const isWithoutGst = preview.invoice_type === 'WITHOUT_GST';
  const tb = preview.tax_breakdown;
  const buyer = preview.buyer;
  const seller = preview.seller;
  const invoiceNo = preview.invoice_no || preview.invoice_number;

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="invoice-${invoiceNo}.pdf"`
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
        ? 'Bill of Supply / Non-GST Wallet Credit Summary (No GST Applied)'
        : `${seller.name} | SAC ${seller.sac} — Telecommunication & Digital Recharge Services`
    );

  doc.moveDown(0.7);
  const topBoxY = doc.y;
  doc.rect(40, topBoxY, 515, 88).strokeColor('#94a3b8').stroke();
  doc.moveTo(300, topBoxY).lineTo(300, topBoxY + 88).strokeColor('#94a3b8').stroke();

  // Left box: Supplier (if GST) or Account Holder (if Without GST)
  doc.font('Helvetica-Bold').fontSize(9).fillColor('#111827');
  if (isWithoutGst) {
    doc.text('Account Holder / Partner:', 48, topBoxY + 8);
    doc.font('Helvetica-Bold').fontSize(9).text(buyer.company_name || buyer.name, 48, topBoxY + 21, {
      width: 244,
    });
    doc.font('Helvetica').fontSize(8.5).fillColor('#374151');
    doc.text(`Partner: ${buyer.name}${buyer.phone ? ` (${buyer.phone})` : ''}`, 48, topBoxY + 35, {
      width: 244,
    });
    doc.text(`Email: ${buyer.email || 'N/A'}`, 48, topBoxY + 48, { width: 244 });
    doc.text(`State: ${buyer.state || 'N/A'}`, 48, topBoxY + 61, { width: 244 });
  } else {
    doc.text('Supplier / Seller:', 48, topBoxY + 8);
    doc.font('Helvetica-Bold').fontSize(9).text(seller.name, 48, topBoxY + 21, { width: 244 });
    doc.font('Helvetica').fontSize(8.5).fillColor('#374151');
    doc.text(`GSTIN/UIN: ${seller.gstin}`, 48, topBoxY + 34, { width: 244 });
    doc.text(`State: ${seller.state}${seller.state_code ? ` (Code: ${seller.state_code})` : ''}`, 48, topBoxY + 47, {
      width: 244,
    });
    doc.text(seller.address, 48, topBoxY + 60, { width: 244 });
  }

  // Right box: Invoice metadata
  doc.font('Helvetica-Bold').fontSize(9).fillColor('#111827');
  doc.text('Invoice / Statement Details:', 310, topBoxY + 8);
  doc.font('Helvetica').fontSize(8.5).fillColor('#374151');
  doc.text(`Invoice No.: ${invoiceNo}`, 310, topBoxY + 22);
  doc.text(`Billing Month: ${preview.month}`, 310, topBoxY + 35);
  doc.text(
    `Dated: ${new Date(preview.created_at || Date.now()).toISOString().slice(0, 10)}`,
    310,
    topBoxY + 48
  );
  doc.text(`GST Mode: ${preview.gst_mode} | Status: ${preview.status}`, 310, topBoxY + 61);

  doc.y = topBoxY + 98;

  if (!isWithoutGst) {
    const buyerBoxY = doc.y;
    doc.rect(40, buyerBoxY, 515, 64).strokeColor('#94a3b8').stroke();
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#111827');
    doc.text('Buyer (Bill To):', 48, buyerBoxY + 7);
    doc.font('Helvetica').fontSize(8.5).fillColor('#374151');
    doc.text(`${buyer.company_name || buyer.name} (User ID: ${buyer.id})`, 48, buyerBoxY + 20, {
      width: 495,
    });
    doc.text(`GSTIN/UIN: ${buyer.gstin} | Email: ${buyer.email || 'N/A'}`, 48, buyerBoxY + 33, {
      width: 495,
    });
    doc.text(
      `Place of Supply: ${buyer.state}${buyer.state_code ? ` (Code: ${buyer.state_code})` : ''} | ${
        tb.is_intra_state ? 'Intra-State (9% CGST + 9% SGST)' : 'Inter-State (18% IGST)'
      }`,
      48,
      buyerBoxY + 46,
      { width: 495 }
    );
    doc.y = buyerBoxY + 76;
  }

  // Wallet Load / Credit Entries Table
  const entries = preview.wallet_loads || [];
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#111827').text(
    isWithoutGst ? 'Wallet Credit & Fund Load Summary' : 'Approved Wallet Loads & Service Particulars',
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
      `Monthly consolidated statement for ${preview.month} (${preview.txn_count} successful recharge(s)).`,
      40,
      doc.y
    );
    doc.moveDown(0.8);
  } else {
    for (const item of entries) {
      if (doc.y > 660) {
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

  if (doc.y > 630) doc.addPage();

  const labelX = 310;
  const valX = 465;
  const addLine = (label, val, bold = false) => {
    const y = doc.y;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 10.5 : 9.5).fillColor('#111827');
    doc.text(label, labelX, y, { width: 155 });
    doc.text(`INR ${Number(val || 0).toFixed(2)}`, valX, y, { width: 90, align: 'right' });
    doc.moveDown(0.5);
  };

  if (isWithoutGst) {
    addLine('Total Funds Received:', preview.total_amount);
    const cntY = doc.y;
    doc.font('Helvetica').fontSize(9.5).fillColor('#111827');
    doc.text('Wallet Credits Count:', labelX, cntY, { width: 155 });
    doc.text(String(preview.fund_load_count || entries.length), valX, cntY, {
      width: 90,
      align: 'right',
    });
    doc.moveDown(0.5);
    doc.moveTo(310, doc.y).lineTo(555, doc.y).strokeColor('#111827').stroke();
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
      addLine('Output CGST (9%):', tb.cgst_amount);
      addLine('Output SGST (9%):', tb.sgst_amount);
    } else {
      addLine('Output IGST (18%):', tb.igst_amount);
    }
    const roundOffVal = Number(tb.round_off || 0);
    const roundOffSign = roundOffVal > 0 ? '+' : '';
    const roY = doc.y;
    doc.font('Helvetica').fontSize(9.5).fillColor('#111827');
    doc.text('Round Off:', labelX, roY, { width: 155 });
    doc.text(`INR ${roundOffSign}${roundOffVal.toFixed(2)}`, valX, roY, {
      width: 90,
      align: 'right',
    });
    doc.moveDown(0.5);

    doc.moveTo(310, doc.y).lineTo(555, doc.y).strokeColor('#111827').stroke();
    doc.moveDown(0.4);
    addLine('Grand Total (Incl. 18% GST):', tb.total_amount, true);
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
      `This is a computer-generated ${
        isWithoutGst ? 'Wallet Credit Statement (Without GST)' : 'GST Tax Invoice'
      } for ${preview.month}.`,
      40,
      doc.y,
      { align: 'center', width: 515 }
    );

  doc.end();
}

module.exports = {
  MONTH_PATTERN,
  ensureInvoiceSchema,
  getPreviousMonthStr,
  getSellerInfo,
  computeGstBreakdown,
  computeInclusiveGstBreakdown,
  formatInvoiceRow,
  listUserInvoices,
  resolveInvoiceForViewer,
  buildInvoicePreviewPayload,
  generateMonthlyInvoice,
  generateMonthlyInvoices,
  streamInvoicePdf,
};
