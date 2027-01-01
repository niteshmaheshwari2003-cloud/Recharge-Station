const axios = require('axios');
const pool = require('../config/db');
const { resolveVendorUrl } = require('./vendorService');

const PLACEHOLDER_TOKENS = [
  '[UUU]',
  '[PPP]',
  '[RRR]',
  '[MMM]',
  '[HHH]',
  '[NNN]',
  '[VVV]',
  '[OOO]',
  '[CMPID]',
  '[CCC]',
  '[AAA]',
  '[EEE]',
  '[DDD]',
  '[TTT]',
  '[FFF1]',
  '[FFF2]',
  '[FFF3]',
  '[FFF4]',
  '[FFFT]',
  '[FFFR]',
  '[KKKN]',
  '[KKKP]',
  '[KKKS]',
  '[KKK1]',
  '[KKK2]',
  '[VVT]',
];

function containsPlaceholders(str) {
  const s = String(str || '');
  return PLACEHOLDER_TOKENS.some((tok) => s.includes(tok));
}

function formatCurrentDateTimeIst() {
  try {
    return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' });
  } catch {
    return new Date().toISOString().replace('T', ' ').slice(0, 19);
  }
}

function replaceVendorPlaceholders(template, ctx, { urlEncode = false } = {}) {
  if (typeof template !== 'string' || template === '') return '';
  const encodeVal = (val) => {
    const str = val === null || val === undefined ? '' : String(val);
    return urlEncode ? encodeURIComponent(str) : str;
  };

  return template
    .replace(/\[UUU\]/g, encodeVal(ctx.loginId))
    .replace(/\[PPP\]/g, encodeVal(ctx.password))
    .replace(/\[RRR\]/g, encodeVal(ctx.token))
    .replace(/\[MMM\]/g, encodeVal(ctx.mobile))
    .replace(/\[HHH\]/g, encodeVal(ctx.account))
    .replace(/\[NNN\]/g, encodeVal(ctx.accountOther))
    .replace(/\[VVV\]/g, encodeVal(ctx.vendorTxnId))
    .replace(/\[OOO\]/g, encodeVal(ctx.vendorOpcode))
    .replace(/\[CMPID\]/g, encodeVal(ctx.complaintId))
    .replace(/\[CCC\]/g, encodeVal(ctx.circleCode))
    .replace(/\[AAA\]/g, encodeVal(ctx.amount))
    .replace(/\[EEE\]/g, encodeVal(ctx.extraUrl))
    .replace(/\[DDD\]/g, encodeVal(ctx.extraData))
    .replace(/\[TTT\]/g, encodeVal(ctx.ourTxnId))
    .replace(/\[FFF1\]/g, encodeVal(ctx.fff1))
    .replace(/\[FFF2\]/g, encodeVal(ctx.fff2))
    .replace(/\[FFF3\]/g, encodeVal(ctx.fff3))
    .replace(/\[FFF4\]/g, encodeVal(ctx.fff4))
    .replace(/\[FFFT\]/g, encodeVal(ctx.currentDateTime))
    .replace(/\[FFFR\]/g, encodeVal(ctx.randomKey))
    .replace(/\[KKKN\]/g, encodeVal(ctx.lapuNumber))
    .replace(/\[KKKP\]/g, encodeVal(ctx.lapuPassword))
    .replace(/\[KKKS\]/g, encodeVal(ctx.lapuPin))
    .replace(/\[KKK1\]/g, encodeVal(ctx.lapuOpt1))
    .replace(/\[KKK2\]/g, encodeVal(ctx.lapuOpt2))
    .replace(/\[VVT\]/g, encodeVal(ctx.requestDate));
}

/**
 * Resolve mapped vendor operator code `[OOO]` plus optional `[EEE]`/`[DDD]` from `vendor_operator_codes`.
 */
async function resolveVendorOpcodeMeta(vendorId, operatorCode) {
  const opUpper = String(operatorCode || '').trim().toUpperCase();
  if (!vendorId || !opUpper) {
    return { vendorOpcode: opUpper, extraUrl: '', extraData: '' };
  }
  try {
    const [rows] = await pool.execute(
      `SELECT vendor_opcode, extra_url, extra_data
       FROM vendor_operator_codes
       WHERE vendor_id = ? AND UPPER(operator_code) = ? AND is_active = 1
       LIMIT 1`,
      [Number(vendorId), opUpper]
    );
    if (rows.length > 0 && rows[0].vendor_opcode && String(rows[0].vendor_opcode).trim() !== '') {
      return {
        vendorOpcode: String(rows[0].vendor_opcode).trim(),
        extraUrl: rows[0].extra_url ? String(rows[0].extra_url).trim() : '',
        extraData: rows[0].extra_data ? String(rows[0].extra_data).trim() : '',
      };
    }
  } catch {
    // Fallback cleanly if column/table isn't initialized yet
  }
  return { vendorOpcode: opUpper, extraUrl: '', extraData: '' };
}

async function resolveVendorOpcode(vendorId, operatorCode) {
  const meta = await resolveVendorOpcodeMeta(vendorId, operatorCode);
  return meta.vendorOpcode;
}

function buildPlaceholderContext(vendor, txn = {}, opcodeMeta = {}) {
  const resolvedMeta =
    typeof opcodeMeta === 'string'
      ? { vendorOpcode: opcodeMeta, extraUrl: '', extraData: '' }
      : opcodeMeta || {};
  const amountNum = Number(txn.amount);
  const amountStr = Number.isFinite(amountNum) && amountNum > 0 ? String(amountNum) : '';
  const randomKey = String(Math.floor(10000000 + Math.random() * 90000000));
  const nowStr = formatCurrentDateTimeIst();
  return {
    loginId: vendor?.login_id || '',
    password: vendor?.api_password || '',
    token: vendor?.api_token || vendor?.api_key || vendor?.remark || '',
    mobile: txn.mobile || txn.number || '',
    account: txn.account || txn.customer_no || txn.mobile || '',
    accountOther: txn.account_other || txn.circle || '',
    vendorTxnId: txn.vendor_txn_id || '',
    vendorOpcode: resolvedMeta.vendorOpcode || txn.operator || '',
    complaintId: txn.complaint_id || txn.cmp_id || '',
    circleCode: txn.circle || '',
    amount: amountStr,
    extraUrl: resolvedMeta.extraUrl || txn.extra_url || '',
    extraData: resolvedMeta.extraData || txn.extra_data || '',
    ourTxnId: txn.our_txn_id || txn.txn_id || '',
    fff1: txn.fff1 || vendor?.optional1 || '',
    fff2: txn.fff2 || vendor?.optional2 || '',
    fff3: txn.fff3 || vendor?.optional3 || '',
    fff4: txn.fff4 || vendor?.optional4 || '',
    currentDateTime: nowStr,
    randomKey,
    lapuNumber: vendor?.lapu_number || vendor?.contact_no || vendor?.login_id || '',
    lapuPassword: vendor?.lapu_password || vendor?.api_password || '',
    lapuPin: vendor?.lapu_pin || vendor?.api_token || '',
    lapuOpt1: vendor?.lapu_opt1 || '',
    lapuOpt2: vendor?.lapu_opt2 || '',
    requestDate: vendor?.request_date || nowStr.slice(0, 10),
  };
}

function buildPostRequestConfig(rawParamsStr, ctx, responseType = 'JSON') {
  const replaced = replaceVendorPlaceholders(rawParamsStr, ctx, { urlEncode: false }).trim();
  const normRespType = String(responseType || '').toUpperCase();
  if (!replaced) {
    return { data: undefined, headers: {} };
  }
  if (!normRespType.includes('FORMDATA') && (replaced.startsWith('{') || replaced.startsWith('['))) {
    try {
      return {
        data: JSON.parse(replaced),
        headers: { 'Content-Type': 'application/json' },
      };
    } catch {
      // Send raw string if invalid JSON
    }
  }
  return {
    data: replaced,
    headers: {
      'Content-Type': replaced.startsWith('<')
        ? 'application/xml'
        : 'application/x-www-form-urlencoded',
    },
  };
}

function extractXmlTagValue(xmlStr, tagNames = []) {
  for (const tag of tagNames) {
    const regex = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
    const match = xmlStr.match(regex);
    if (match && match[1]) {
      return match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim();
    }
  }
  return null;
}

function normalizeParsedStatus(rawVal) {
  const s = String(rawVal || '').trim().toUpperCase();
  if (!s) return null;
  if (
    s === 'SUCCESS' ||
    s === 'OK' ||
    s === 'COMPLETED' ||
    s === 'PROCESSED' ||
    s === '1' ||
    s === 'TXN_SUCCESS'
  ) {
    return 'SUCCESS';
  }
  if (
    s === 'FAILED' ||
    s === 'FAIL' ||
    s === 'FAILURE' ||
    s === 'ERROR' ||
    s === 'REJECTED' ||
    s === 'REFUNDED' ||
    s === '3' ||
    s === '0'
  ) {
    return 'FAILED';
  }
  if (
    s === 'PENDING' ||
    s === 'ACCEPTED' ||
    s === 'PROCESSING' ||
    s === 'IN_PROGRESS' ||
    s === 'QUEUED' ||
    s === '2'
  ) {
    return 'PENDING';
  }
  return null;
}

/**
 * Parse JSON, XML, or plain TEXT response from arbitrary B2B recharge vendors.
 */
function parseVendorResponse(rawData, responseType = 'JSON') {
  const mode = String(responseType || 'JSON').trim().toUpperCase();
  const rawText =
    typeof rawData === 'string' ? rawData : JSON.stringify(rawData === undefined ? {} : rawData);

  let parsedObj = null;
  if (rawData && typeof rawData === 'object') {
    parsedObj = rawData;
  } else if (typeof rawData === 'string') {
    const trimmed = rawData.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        parsedObj = JSON.parse(trimmed);
      } catch {
        parsedObj = null;
      }
    }
  }

  if (parsedObj && (mode.includes('JSON') || mode.includes('FORMDATA') || !String(rawData).trim().startsWith('<'))) {
    const rawStatus =
      parsedObj.status ??
      parsedObj.Status ??
      parsedObj.STATUS ??
      parsedObj.txn_status ??
      parsedObj.result ??
      parsedObj.rstatus ??
      parsedObj.errorcode;
    const status = normalizeParsedStatus(rawStatus) || 'PENDING';
    const opRefId =
      parsedObj.op_ref_id ||
      parsedObj.opRefId ||
      parsedObj.op_txn_id ||
      parsedObj.opid ||
      parsedObj.OPID ||
      parsedObj.rpid ||
      parsedObj.ref_id ||
      parsedObj.utr ||
      null;
    const vendorTxnId =
      parsedObj.vendor_txn_id || parsedObj.txnid || parsedObj.rpid || opRefId || null;
    const balanceRaw =
      parsedObj.balance ?? parsedObj.Balance ?? parsedObj.v_bal_inr ?? parsedObj.bal ?? parsedObj.wallet_balance;
    const balance = balanceRaw !== undefined && balanceRaw !== null && Number.isFinite(Number(balanceRaw))
      ? Math.round(Number(balanceRaw) * 100) / 100
      : null;
    const message =
      parsedObj.message ||
      parsedObj.Message ||
      parsedObj.msg ||
      parsedObj.MSG ||
      parsedObj.error ||
      rawText.slice(0, 300);

    return {
      status,
      opRefId: opRefId ? String(opRefId).trim() : null,
      vendorTxnId: vendorTxnId ? String(vendorTxnId).trim() : null,
      balance,
      message: String(message || status),
      rawText: rawText.slice(0, 1500),
    };
  }

  if (mode === 'XML' || rawText.trim().startsWith('<')) {
    const xmlStatus = extractXmlTagValue(rawText, ['status', 'Status', 'txn_status', 'result', 'rstatus']);
    const status = normalizeParsedStatus(xmlStatus) || 'PENDING';
    const opRefId = extractXmlTagValue(rawText, ['opid', 'op_ref_id', 'op_txn_id', 'refid', 'utr', 'rpid']);
    const vendorTxnId = extractXmlTagValue(rawText, ['vendor_txn_id', 'txnid', 'orderid']) || opRefId;
    const balStr = extractXmlTagValue(rawText, ['balance', 'Balance', 'bal', 'wallet_balance']);
    const balance = balStr !== null && Number.isFinite(Number(balStr))
      ? Math.round(Number(balStr) * 100) / 100
      : null;
    const message =
      extractXmlTagValue(rawText, ['message', 'Message', 'msg', 'description', 'remark']) ||
      rawText.slice(0, 300);

    return {
      status,
      opRefId,
      vendorTxnId,
      balance,
      message,
      rawText: rawText.slice(0, 1500),
    };
  }

  // TEXT / delimited response parser
  const upperText = rawText.toUpperCase();
  let status = 'PENDING';
  if (/\b(SUCCESS|OK|COMPLETED|PROCESSED)\b/.test(upperText)) {
    status = 'SUCCESS';
  } else if (/\b(FAILED|FAIL|FAILURE|ERROR|REJECTED|INVALID)\b/.test(upperText)) {
    status = 'FAILED';
  }

  const opMatch =
    rawText.match(/(?:op_ref_id|opid|op_txn_id|ref_id|ref|utr|rpid)\s*[:=]\s*([A-Za-z0-9_-]+)/i);
  const txnMatch = rawText.match(/(?:vendor_txn_id|txnid|txn_id|order_id)\s*[:=]\s*([A-Za-z0-9_-]+)/i);
  const balMatch = rawText.match(/(?:balance|bal|wallet)\s*[:=]\s*([0-9]+(?:\.[0-9]+)?)/i) ||
    rawText.match(/^\s*([0-9]+(?:\.[0-9]+)?)\s*$/);

  return {
    status,
    opRefId: opMatch ? opMatch[1] : null,
    vendorTxnId: txnMatch ? txnMatch[1] : opMatch ? opMatch[1] : null,
    balance: balMatch && Number.isFinite(Number(balMatch[1]))
      ? Math.round(Number(balMatch[1]) * 100) / 100
      : null,
    message: rawText.slice(0, 300),
    rawText: rawText.slice(0, 1500),
  };
}

/**
 * Dispatch a dynamic vendor HTTP request using placeholders and configured Method / ResponseType.
 * Falls back cleanly to standard JSON payload for non-placeholder endpoints (e.g. Demo Live Vendor).
 */
async function executeDynamicVendorHttp({
  vendor,
  urlTemplate,
  defaultPath,
  method = 'POST',
  responseType = 'JSON',
  postParamsTemplate = '',
  txn = {},
  timeoutMs = 15000,
  legacyJsonPayload = null,
}) {
  const opcodeMeta = txn.operator
    ? await resolveVendorOpcodeMeta(vendor?.id, txn.operator)
    : { vendorOpcode: '', extraUrl: '', extraData: '' };
  const vendorOpcode = opcodeMeta.vendorOpcode;
  const ctx = buildPlaceholderContext(vendor, txn, opcodeMeta);
  const resolvedBaseUrl = resolveVendorUrl(urlTemplate, defaultPath);
  const hasPlaceholders = containsPlaceholders(resolvedBaseUrl) || containsPlaceholders(postParamsTemplate);
  const finalUrl = replaceVendorPlaceholders(resolvedBaseUrl, ctx, { urlEncode: true });
  const httpMethod = String(method || 'POST').trim().toUpperCase() === 'GET' ? 'GET' : 'POST';

  const baseHeaders = vendor?.api_key
    ? { 'x-api-key': vendor.api_key }
    : vendor?.api_token
    ? { 'x-api-key': vendor.api_token }
    : {};

  let requestMeta;
  let axiosResponse;

  if (httpMethod === 'GET') {
    requestMeta = {
      method: 'GET',
      url: finalUrl,
      vendor_opcode: vendorOpcode || null,
      response_type: responseType,
    };
    axiosResponse = await axios.get(finalUrl, {
      params: hasPlaceholders ? undefined : legacyJsonPayload || undefined,
      headers: Object.keys(baseHeaders).length > 0 ? baseHeaders : undefined,
      timeout: timeoutMs,
      transformResponse: [(data) => data],
    });
  } else {
    const postCfg = hasPlaceholders && postParamsTemplate
      ? buildPostRequestConfig(postParamsTemplate, ctx, responseType)
      : {
          data:
            postParamsTemplate && String(postParamsTemplate).trim() !== ''
              ? buildPostRequestConfig(postParamsTemplate, ctx, responseType).data
              : legacyJsonPayload || undefined,
          headers: { 'Content-Type': 'application/json' },
        };

    const mergedHeaders = {
      ...baseHeaders,
      ...postCfg.headers,
    };
    requestMeta = {
      method: 'POST',
      url: finalUrl,
      body: postCfg.data ?? null,
      vendor_opcode: vendorOpcode || null,
      response_type: responseType,
    };
    axiosResponse = await axios.post(finalUrl, postCfg.data, {
      headers: Object.keys(mergedHeaders).length > 0 ? mergedHeaders : undefined,
      timeout: timeoutMs,
      transformResponse: [(data) => data],
    });
  }

  const parsed = parseVendorResponse(axiosResponse.data, responseType);
  return {
    httpStatus: axiosResponse.status,
    requestMeta,
    parsed,
  };
}

module.exports = {
  PLACEHOLDER_TOKENS,
  containsPlaceholders,
  replaceVendorPlaceholders,
  resolveVendorOpcode,
  resolveVendorOpcodeMeta,
  buildPlaceholderContext,
  parseVendorResponse,
  executeDynamicVendorHttp,
};
