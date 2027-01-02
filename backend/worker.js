const path = require('path');
const axios = require('axios');
const { Worker } = require('bullmq');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });

const pool = require('./config/db');
const { connection, RECHARGE_QUEUE_NAME } = require('./config/queue');
const { finalizeTransaction } = require('./services/settlement');
const { resolveVendorUrl, getVendorUrlRow } = require('./services/vendorService');
const { executeDynamicVendorHttp } = require('./services/vendorExecutionService');
const {
  buildRoutingPlan,
  matchStopRouteMessage,
  disableVendorOnStopRule,
  logKeywordFailoverAlert,
  recordVendorResult,
  createTransactionAttempt,
  completeTransactionAttempt,
} = require('./services/routingService');
const { startStatusCron } = require('./statusCron');
const {
  VENDOR_DISPATCH_CONCURRENCY,
  VENDOR_HTTP_TIMEOUT_MS,
  ensureDispatchColumns,
  vendorDispatchLimiter,
  markDispatchSent,
  recordDispatchError,
  saveVendorRequestPayload,
} = require('./services/dispatchService');

const { emitRechargeUpdated } = require('./services/socketService');
const VALID_STATUSES = new Set(['SUCCESS', 'FAILED', 'PENDING']);

const PRE_SEND_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EAI_AGAIN',
  'ERR_BAD_URL',
  'ERR_INVALID_URL',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
]);

// Response-read timeouts occur after bytes may already have been accepted by the vendor;
// keep them PENDING so statusCron verifies rather than double-recharging.
const TIMEOUT_ERROR_CODES = new Set([
  'ECONNABORTED',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

function extractNetworkErrorCode(err) {
  if (!err) return '';
  if (typeof err.code === 'string' && err.code) return err.code.toUpperCase();
  if (typeof err.cause?.code === 'string' && err.cause.code) return err.cause.code.toUpperCase();
  if (Array.isArray(err.errors) && typeof err.errors[0]?.code === 'string') {
    return err.errors[0].code.toUpperCase();
  }
  if (Array.isArray(err.cause?.errors) && typeof err.cause.errors[0]?.code === 'string') {
    return err.cause.errors[0].code.toUpperCase();
  }
  return '';
}

function isPreSendConnectionError(err) {
  if (!err || err.response) {
    return false;
  }
  const code = extractNetworkErrorCode(err);
  if (TIMEOUT_ERROR_CODES.has(code)) {
    return false;
  }
  return PRE_SEND_ERROR_CODES.has(code);
}

/**
 * Send recharge request to a single vendor and classify any response / pre-send error / timeout.
 */
async function attemptVendorCall(vendorCandidate, payload) {
  let vendor = vendorCandidate;
  if (vendorCandidate?.id) {
    const [fullRows] = await pool
      .execute('SELECT * FROM vendors WHERE id = ? LIMIT 1', [vendorCandidate.id])
      .catch(() => [[]]);
    if (fullRows[0]) {
      vendor = { ...vendorCandidate, ...fullRows[0] };
    }
  }

  const minThreshold = Number(vendor.min_amount || 0);
  if (minThreshold > 0 && Number(payload.amount) < minThreshold) {
    const reason = `Amount ₹${payload.amount} below vendor min threshold ₹${minThreshold}`;
    await recordDispatchError(payload.txn_id, reason, { clearApiSentAt: true }).catch(() => {});
    return {
      preSendFailure: true,
      errCode: 'MIN_AMOUNT_BLOCKED',
      status: 'FAILED',
      rawMessage: reason,
      opRefId: null,
      vendorId: vendor.id,
      vendorTxnId: null,
      opTxnId: null,
      statusMsg: `|p${vendor.priority}-v${vendor.id}-Blocked: ${reason}`,
    };
  }

  if (String(vendor.vendor_type || '').toLowerCase() === 'defaultfailed') {
    const reason = `Vendor "${vendor.name}" is configured as DefaultFailed`;
    return {
      preSendFailure: false,
      status: 'FAILED',
      rawMessage: reason,
      opRefId: null,
      vendorId: vendor.id,
      vendorTxnId: null,
      opTxnId: null,
      statusMsg: `|p${vendor.priority}-v${vendor.id}-DefaultFailed`,
    };
  }

  const rechargeUrlCfg = await getVendorUrlRow(vendor, 'RechargeRequest');
  const effectiveUrl = (rechargeUrlCfg?.url && rechargeUrlCfg.url.trim()) || vendor.api_url;
  const effectiveMethod = rechargeUrlCfg?.method || vendor.recharge_method || 'POST';
  const effectiveResponseType =
    rechargeUrlCfg?.response_type || vendor.recharge_response_type || 'JSON';
  const effectivePostParams =
    rechargeUrlCfg?.post_parameter !== undefined && rechargeUrlCfg?.post_parameter !== ''
      ? rechargeUrlCfg.post_parameter
      : vendor.recharge_post_params || '';

  const supplierUrl = resolveVendorUrl(effectiveUrl, '/api/supplier/recharge');

  try {
    const { requestMeta, parsed } = await vendorDispatchLimiter.run(async () => {
      await markDispatchSent(payload.txn_id, {
        txn_id: payload.txn_id,
        our_txn_id: payload.our_txn_id,
        user_id: payload.user_id,
        mobile: payload.mobile,
        operator: payload.operator,
        circle: payload.circle || null,
        amount: payload.amount,
        vendor_id: vendor.id,
        supplier_url: supplierUrl,
        method: effectiveMethod,
        response_type: effectiveResponseType,
      }).catch(() => {});

      const execResult = await executeDynamicVendorHttp({
        vendor,
        urlTemplate: effectiveUrl,
        defaultPath: '/api/supplier/recharge',
        method: effectiveMethod,
        responseType: effectiveResponseType,
        postParamsTemplate: effectivePostParams,
        txn: payload,
        timeoutMs: VENDOR_HTTP_TIMEOUT_MS,
        legacyJsonPayload: payload,
      });

      await saveVendorRequestPayload(payload.txn_id, {
        request: execResult.requestMeta,
        raw_response: execResult.parsed.rawText,
      }).catch(() => {});

      return execResult;
    });

    const rawStatus = String(parsed.status || '').toUpperCase();
    const status = VALID_STATUSES.has(rawStatus) ? rawStatus : 'PENDING';
    const opRefId = parsed.opRefId || null;
    const vendorTxnId = parsed.vendorTxnId || opRefId || null;
    const opTxnId = opRefId || null;
    const cleanRespMsg = parsed.message || parsed.rawText || status;
    const msgPart = cleanRespMsg ? ` and msg=${String(cleanRespMsg).slice(0, 120)}` : '';
    let statusMsg = `|p${vendor.priority}-v${vendor.id}-status=${status}${msgPart}${
      opRefId ? ` ref=${opRefId}` : ''
    }`;

    if (status === 'SUCCESS') {
      await recordVendorResult(vendor.id, payload.operator, true);
    } else if (status === 'FAILED') {
      const routingOutcome = await recordVendorResult(vendor.id, payload.operator, false);
      if (routingOutcome?.failover_triggered) {
        statusMsg += `|failover-to=${routingOutcome.to_vendor_id || 'none'}`;
      }
    }

    return {
      preSendFailure: false,
      status,
      rawMessage: `${cleanRespMsg} [RAW: ${String(parsed.rawText || '').slice(0, 200)}]`,
      requestMeta,
      opRefId,
      vendorId: vendor.id,
      vendorTxnId,
      opTxnId,
      statusMsg,
    };
  } catch (err) {
    const errCode = extractNetworkErrorCode(err);
    const errMsg = err.response?.data?.message || errCode || err.message || 'request error';
    const detailedErr = [
      errCode || null,
      err.response?.status ? `HTTP ${err.response.status}` : null,
      err.response?.data?.message || err.message || null,
    ]
      .filter(Boolean)
      .join(': ');
    const routingOutcome = await recordVendorResult(vendor.id, payload.operator, false).catch(
      () => null
    );

    if (isPreSendConnectionError(err)) {
      await recordDispatchError(payload.txn_id, detailedErr || errMsg, {
        clearApiSentAt: true,
      }).catch(() => {});
      const reasonCode = errCode || 'CONN_ERROR';
      let statusMsg = `|p${vendor.priority}-v${vendor.id}-Not hit at vendor: ${reasonCode}`;
      if (routingOutcome?.failover_triggered) {
        statusMsg += `|failover-to=${routingOutcome.to_vendor_id || 'none'}`;
      }
      return {
        preSendFailure: true,
        errCode: reasonCode,
        status: 'FAILED',
        rawMessage: `Not hit: ${reasonCode}`,
        opRefId: null,
        vendorId: vendor.id,
        vendorTxnId: null,
        opTxnId: null,
        statusMsg,
      };
    }

    await recordDispatchError(payload.txn_id, detailedErr || errMsg, {
      clearApiSentAt: false,
    }).catch(() => {});

    // Read timeout (ETIMEDOUT / ECONNABORTED) or post-send uncertainty -> stay PENDING unless vendor explicitly returned FAILED
    const errStatus = String(err.response?.data?.status || '').toUpperCase();
    const finalStatus = errStatus === 'FAILED' ? 'FAILED' : 'PENDING';
    let statusMsg = `|p${vendor.priority}-v${vendor.id}-status=${finalStatus} and msg=${errMsg}`;
    if (routingOutcome?.failover_triggered) {
      statusMsg += `|failover-to=${routingOutcome.to_vendor_id || 'none'}`;
    }

    return {
      preSendFailure: false,
      status: finalStatus,
      rawMessage: errMsg,
      opRefId: err.response?.data?.op_ref_id || null,
      vendorId: vendor.id,
      vendorTxnId: err.response?.data?.vendor_txn_id || null,
      opTxnId: err.response?.data?.op_txn_id || null,
      statusMsg,
    };
  }
}

function formatAttemptTraceSegment(priorityOrder, vendorName, attempt) {
  const label = `p${priorityOrder}-${vendorName}`;
  const reason = attempt.rawMessage ? String(attempt.rawMessage).trim().slice(0, 80) : '';
  if (attempt.status === 'SUCCESS') {
    return `[${label}: SUCCESS${attempt.opTxnId ? ` (${attempt.opTxnId})` : ''}]`;
  }
  if (attempt.status === 'PENDING') {
    return `[${label}: PENDING${reason ? ` - ${reason}` : ''}]`;
  }
  return `[${label}: FAIL${reason ? ` - ${reason}` : ''}]`;
}

/**
 * Call routed vendor(s) using route_blocks, operator_circle_switches (AUTO vs MANUAL),
 * vendor_backup_routes priority chain (P1 -> P2 -> P3), and stop_route_messages rules,
 * recording every attempt in transaction_attempts.
 */
async function callSupplier(payload) {
  let plan;
  if (payload.target_vendor_id) {
    const [targetRows] = await pool.execute(
      'SELECT * FROM vendors WHERE id = ? AND is_active = 1 LIMIT 1',
      [Number(payload.target_vendor_id)]
    );
    if (targetRows.length > 0) {
      plan = {
        blocked: false,
        forcedCallbackPending: false,
        routingMode: 'MANUAL',
        candidates: [targetRows[0]],
        reason: 'bulk-resend-target-vendor',
      };
    }
  }

  if (!plan) {
    plan = await buildRoutingPlan({
      user_id: payload.user_id,
      operator: payload.operator,
      circle: payload.circle,
      amount: payload.amount,
    });
  }

  if (plan.forcedCallbackPending) {
    await saveVendorRequestPayload(payload.txn_id, payload).catch(() => {});
    await recordDispatchError(payload.txn_id, plan.reason || 'forced-callback-pending', {
      clearApiSentAt: true,
    }).catch(() => {});
    return {
      status: 'PENDING',
      opRefId: null,
      vendorId: null,
      vendorTxnId: null,
      opTxnId: null,
      statusMsg: `[${plan.reason}]`,
    };
  }

  if (plan.blocked || !plan.candidates || plan.candidates.length === 0) {
    if (!plan.blocked) {
      const [[activeVendorRow]] = await pool
        .execute('SELECT COUNT(*) AS cnt FROM vendors WHERE is_active = 1')
        .catch(() => [[{ cnt: 0 }]]);
      if (Number(activeVendorRow?.cnt || 0) === 0) {
        await saveVendorRequestPayload(payload.txn_id, payload).catch(() => {});
        await recordDispatchError(payload.txn_id, 'No active vendor configured', {
          clearApiSentAt: true,
        }).catch(() => {});
        return {
          status: 'PROCESSING',
          opRefId: null,
          vendorId: null,
          vendorTxnId: null,
          opTxnId: null,
          statusMsg: '[demo-mode: no active vendor configured, awaiting admin action]',
        };
      }
    }

    await saveVendorRequestPayload(payload.txn_id, payload).catch(() => {});
    await recordDispatchError(payload.txn_id, plan.reason || 'no-eligible-vendor', {
      clearApiSentAt: true,
    }).catch(() => {});
    return {
      status: 'PROCESSING',
      opRefId: null,
      vendorId: null,
      vendorTxnId: null,
      opTxnId: null,
      statusMsg: `[not-sent: ${plan.reason || 'no-eligible-vendor'}]`,
    };
  }

  const baseOffset = Number(payload.attemptOffset || 0);
  const traceSegments = [];

  for (let idx = 0; idx < plan.candidates.length; idx += 1) {
    const vendor = plan.candidates[idx];
    const priorityOrder = baseOffset + idx + 1;

    const attemptId = await createTransactionAttempt({
      transactionId: payload.transaction_id,
      ourTxnId: payload.our_txn_id,
      priorityOrder,
      vendorId: vendor.id,
      vendorName: vendor.name,
    });

    const attempt = await attemptVendorCall(vendor, payload);

    await completeTransactionAttempt(attemptId, {
      status: attempt.status,
      vendorTxnId: attempt.vendorTxnId,
      opTxnId: attempt.opTxnId,
      responseMsg: attempt.rawMessage || attempt.statusMsg,
    });

    traceSegments.push(formatAttemptTraceSegment(priorityOrder, vendor.name, attempt));

    if (plan.routingMode === 'MANUAL') {
      return {
        ...attempt,
        statusMsg: `${traceSegments.join(' | ')} (MANUAL)`,
      };
    }

    if (attempt.status === 'SUCCESS' || (attempt.status === 'PENDING' && !attempt.preSendFailure)) {
      return {
        ...attempt,
        statusMsg: traceSegments.join(' | '),
      };
    }

    const nextVendor = plan.candidates[idx + 1] || null;

    if (attempt.preSendFailure) {
      if (!nextVendor) {
        return {
          status: 'PROCESSING',
          opRefId: null,
          vendorId: attempt.vendorId,
          vendorTxnId: null,
          opTxnId: null,
          statusMsg: traceSegments.join(' | '),
        };
      }
      continue;
    }

    const matchedRule = await matchStopRouteMessage(
      vendor.id,
      attempt.rawMessage || attempt.statusMsg
    );

    if (matchedRule?.action === 'STOP_ROUTE') {
      traceSegments.push(`[STOP_ROUTE: ${matchedRule.match_keyword}]`);
      return {
        ...attempt,
        status: 'FAILED',
        statusMsg: traceSegments.join(' | '),
      };
    }

    if (matchedRule?.action === 'DISABLE_VENDOR') {
      await disableVendorOnStopRule(vendor.id, payload.operator, matchedRule.match_keyword).catch(
        () => {}
      );
    } else if (matchedRule?.action === 'AUTO_FAILOVER') {
      await logKeywordFailoverAlert(
        payload.operator,
        vendor.id,
        nextVendor?.id || null,
        matchedRule.match_keyword
      ).catch(() => {});
    }

    if (nextVendor) {
      continue;
    }

    return {
      ...attempt,
      status: 'FAILED',
      statusMsg: traceSegments.join(' | '),
    };
  }

  const lastVendor = plan.candidates[plan.candidates.length - 1] || null;
  return {
    status: 'FAILED',
    opRefId: null,
    vendorId: lastVendor?.id ?? null,
    vendorTxnId: null,
    opTxnId: null,
    statusMsg: traceSegments.join(' | ') || 'all-routes-exhausted',
  };
}

async function processRechargeJob(job) {
  const { txn_id, user_id, mobile, operator, circle, amount, our_txn_id } = job.data;

  const [txnMetaRows] = await pool.execute(
    `SELECT t.id, t.our_txn_id, u.assigned_vendor_id,
            (SELECT COALESCE(MAX(ta.priority_order), 0)
             FROM transaction_attempts ta
             WHERE ta.transaction_id = t.id) AS max_attempt
     FROM transactions t
     LEFT JOIN users u ON u.id = t.user_id
     WHERE t.txn_id = ?
     LIMIT 1`,
    [txn_id]
  );

  const transactionId = txnMetaRows[0]?.id || null;
  const resolvedOurTxnId = txnMetaRows[0]?.our_txn_id || our_txn_id || txn_id;
  const attemptOffset = Number(txnMetaRows[0]?.max_attempt || 0);
  const resolvedTargetVendorId =
    job.data.target_vendor_id || txnMetaRows[0]?.assigned_vendor_id || null;

  const { status: finalStatus, opRefId, vendorId, vendorTxnId, opTxnId, statusMsg } =
    await callSupplier({
      txn_id,
      transaction_id: transactionId,
      our_txn_id: resolvedOurTxnId,
      attemptOffset,
      user_id,
      mobile,
      operator,
      circle,
      amount,
      preferred_vendor_id: job.data.preferred_vendor_id || null,
      target_vendor_id: resolvedTargetVendorId,
    });

  if (finalStatus === 'PROCESSING') {
    await pool.execute(
      `UPDATE transactions
       SET status = 'PROCESSING',
           vendor_id = COALESCE(?, vendor_id),
           status_msg = CASE WHEN ? IS NOT NULL THEN CONCAT(COALESCE(status_msg, ''), ?) ELSE status_msg END
       WHERE txn_id = ? AND status IN ('PROCESSING', 'ACCEPTED')`,
      [vendorId ?? null, statusMsg || null, statusMsg || null, txn_id]
    );
    await emitRechargeUpdated({ txnId: txn_id, userId: user_id });
    return { txn_id, status: 'PROCESSING', unhit: true };
  }

  const result = await finalizeTransaction(
    txn_id,
    finalStatus,
    opRefId,
    ['PROCESSING', 'ACCEPTED', 'PENDING'],
    vendorId,
    { setResTime: true, statusMsg, vendorTxnId, opTxnId }
  );
  if (!result.found) {
    throw new Error(`Transaction ${txn_id} not found`);
  }
  if (result.skipped) {
    return { txn_id, status: result.status, skipped: true };
  }

  return { txn_id, status: result.status, op_ref_id: result.op_ref_id };
}

if (require.main === module) {
  ensureDispatchColumns().catch((err) => {
    console.error('[Worker] Failed to ensure dispatch columns:', err.message);
  });

  const worker = new Worker(RECHARGE_QUEUE_NAME, processRechargeJob, {
    connection,
    concurrency: VENDOR_DISPATCH_CONCURRENCY,
  });

  worker.on('completed', (job, result) => {
    console.log(`Job ${job.id} completed:`, result);
  });

  worker.on('failed', (job, err) => {
    console.error(`Job ${job?.id} failed:`, err.message);
  });

  console.log(`Recharge worker started with concurrency ${VENDOR_DISPATCH_CONCURRENCY}`);

  const emitWorkerHeartbeat = () => {
    connection
      .set(
        'service:heartbeat:worker',
        JSON.stringify({
          pid: process.pid,
          concurrency: VENDOR_DISPATCH_CONCURRENCY,
          updated_at: new Date().toISOString(),
        }),
        'EX',
        45
      )
      .catch(() => {});
  };
  emitWorkerHeartbeat();
  setInterval(emitWorkerHeartbeat, 15000);

  startStatusCron();
}

module.exports = {
  extractNetworkErrorCode,
  isPreSendConnectionError,
  attemptVendorCall,
  callSupplier,
  processRechargeJob,
};
