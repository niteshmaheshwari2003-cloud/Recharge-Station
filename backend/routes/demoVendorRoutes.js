const crypto = require('crypto');
const axios = require('axios');
const express = require('express');

const router = express.Router();

let demoWalletBalance = 50000.0;
const demoTransactions = new Map();

function round2(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function generateDemoOpRef() {
  const rand = crypto.randomInt(1000, 9999);
  return `DEMO${Date.now()}${rand}`;
}

function resolveCallbackOrigin(req) {
  const port = Number(process.env.PORT) || 5000;
  if (req && req.socket?.localPort) {
    return `http://127.0.0.1:${req.socket.localPort}`;
  }
  return `http://127.0.0.1:${port}`;
}

function scheduleDelayedCallback({
  callbackOrigin,
  clientTxnId,
  vendorTxnId,
  outcomeStatus,
  delayMs,
}) {
  const timer = setTimeout(async () => {
    const existing = demoTransactions.get(clientTxnId);
    const finalStatus = outcomeStatus === 'FAILED' ? 'FAILED' : 'SUCCESS';
    const opRefId = finalStatus === 'SUCCESS' ? generateDemoOpRef() : null;
    const message =
      finalStatus === 'SUCCESS'
        ? 'Delayed webhook confirmation: Recharge SUCCESS (Demo Live Vendor)'
        : 'Delayed webhook confirmation: Operator FAILED (Demo Live Vendor)';

    if (existing) {
      existing.status = finalStatus;
      existing.op_ref_id = opRefId;
      existing.op_txn_id = opRefId;
      existing.message = message;
      existing.updated_at = new Date().toISOString();
      if (finalStatus === 'SUCCESS') {
        demoWalletBalance = Math.max(0, round2(demoWalletBalance - Number(existing.amount || 0)));
      }
    }

    const secret =
      process.env.VENDOR_WEBHOOK_SECRET_DEMO_VENDOR ||
      process.env.VENDOR_WEBHOOK_SECRET ||
      '';

    try {
      await axios.post(
        `${callbackOrigin}/api/v1/callbacks/demo-vendor`,
        {
          txnId: clientTxnId,
          txn_id: clientTxnId,
          client_txn_id: clientTxnId,
          vendor_txn_id: vendorTxnId,
          status: finalStatus,
          opRefId,
          op_ref_id: opRefId,
          op_txn_id: opRefId,
          message,
        },
        {
          headers: secret ? { 'x-webhook-secret': secret } : undefined,
          timeout: 8000,
        }
      );
      console.log(
        `[DemoVendor] Sent delayed ${finalStatus} webhook for ${clientTxnId} -> /api/v1/callbacks/demo-vendor`
      );
    } catch (err) {
      console.warn(
        `[DemoVendor] Delayed webhook delivery failed for ${clientTxnId}:`,
        err.message
      );
    }
  }, delayMs);

  if (typeof timer.unref === 'function') {
    timer.unref();
  }
}

router.get('/balance', (_req, res) => {
  return res.status(200).json({
    status: 'SUCCESS',
    balance: round2(demoWalletBalance),
    currency: 'INR',
    vendor: 'Demo Live Vendor',
  });
});

async function handleDemoRecharge(req, res) {
  const input = {
    ...(req.query && typeof req.query === 'object' ? req.query : {}),
    ...(req.body && typeof req.body === 'object' ? req.body : {}),
  };

  const number = String(input.number || input.mobile || '').trim();
  const operator = String(input.operator || '').trim().toUpperCase();
  const amount = round2(input.amount);
  const clientTxnId = String(
    input.client_txn_id || input.our_txn_id || input.txn_id || `DEMOREQ${Date.now()}`
  ).trim();
  const vendorTxnId = `DV${Date.now()}${crypto.randomInt(100, 999)}`;

  if (!number || !operator || !Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({
      status: 'FAILED',
      client_txn_id: clientTxnId || null,
      vendor_txn_id: null,
      op_ref_id: null,
      message: 'Valid number (or mobile), operator, and positive amount are required',
    });
  }

  const rawDelay = input.delay_ms ?? process.env.DEMO_VENDOR_DELAY_MS;
  const delayMs =
    rawDelay !== undefined && Number.isFinite(Number(rawDelay))
      ? Math.max(0, Number(rawDelay))
      : 2000;

  if (delayMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  const amountFixed = amount.toFixed(2);
  const isForcedFail = amount === 100 || amountFixed.endsWith('.01');
  const isForcedPending = amount === 252 || amountFixed.endsWith('.02');

  if (isForcedFail) {
    const failedRecord = {
      client_txn_id: clientTxnId,
      vendor_txn_id: vendorTxnId,
      number,
      operator,
      amount,
      status: 'FAILED',
      op_ref_id: null,
      op_txn_id: null,
      message: 'Simulated operator failure (amount=100 or .01)',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    demoTransactions.set(clientTxnId, failedRecord);

    return res.status(200).json({
      status: 'FAILED',
      client_txn_id: clientTxnId,
      vendor_txn_id: vendorTxnId,
      op_ref_id: null,
      op_txn_id: null,
      balance: round2(demoWalletBalance),
      message: failedRecord.message,
    });
  }

  if (isForcedPending) {
    const pendingRecord = {
      client_txn_id: clientTxnId,
      vendor_txn_id: vendorTxnId,
      number,
      operator,
      amount,
      status: 'PENDING',
      op_ref_id: null,
      op_txn_id: null,
      message: 'Recharge accepted by operator, final status awaited (amount=252 or .02)',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    demoTransactions.set(clientTxnId, pendingRecord);

    const disableCallback =
      String(input.trigger_callback ?? 'true').toLowerCase() === 'false';
    if (!disableCallback) {
      const callbackDelayMs = Number.isFinite(Number(input.callback_delay_ms))
        ? Math.max(50, Number(input.callback_delay_ms))
        : Number(process.env.DEMO_VENDOR_CALLBACK_DELAY_MS || 15000);
      const callbackOutcome =
        String(input.callback_outcome || 'SUCCESS').trim().toUpperCase() === 'FAILED'
          ? 'FAILED'
          : 'SUCCESS';

      scheduleDelayedCallback({
        callbackOrigin: resolveCallbackOrigin(req),
        clientTxnId,
        vendorTxnId,
        outcomeStatus: callbackOutcome,
        delayMs: callbackDelayMs,
      });
    }

    return res.status(200).json({
      status: 'PENDING',
      client_txn_id: clientTxnId,
      vendor_txn_id: vendorTxnId,
      op_ref_id: null,
      op_txn_id: null,
      balance: round2(demoWalletBalance),
      message: pendingRecord.message,
    });
  }

  const opRefId = generateDemoOpRef();
  demoWalletBalance = Math.max(0, round2(demoWalletBalance - amount));

  const successRecord = {
    client_txn_id: clientTxnId,
    vendor_txn_id: vendorTxnId,
    number,
    operator,
    amount,
    status: 'SUCCESS',
    op_ref_id: opRefId,
    op_txn_id: opRefId,
    message: 'Recharge successful via Demo Live Vendor',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  demoTransactions.set(clientTxnId, successRecord);

  return res.status(200).json({
    status: 'SUCCESS',
    client_txn_id: clientTxnId,
    vendor_txn_id: vendorTxnId,
    op_ref_id: opRefId,
    op_txn_id: opRefId,
    balance: round2(demoWalletBalance),
    message: successRecord.message,
  });
}

router.post('/recharge', handleDemoRecharge);
router.get('/recharge', handleDemoRecharge);

router.get('/status', (req, res) => {
  const lookupKey = String(
    req.query.client_txn_id ||
      req.query.txn_id ||
      req.query.our_txn_id ||
      req.query.order_id ||
      req.query.vendor_txn_id ||
      ''
  ).trim();

  if (!lookupKey) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'client_txn_id query parameter is required',
    });
  }

  let found = demoTransactions.get(lookupKey) || null;
  if (!found) {
    for (const rec of demoTransactions.values()) {
      if (rec.vendor_txn_id === lookupKey) {
        found = rec;
        break;
      }
    }
  }

  if (!found) {
    return res.status(200).json({
      status: 'PENDING',
      client_txn_id: lookupKey,
      vendor_txn_id: null,
      op_ref_id: null,
      op_txn_id: null,
      message: 'Transaction status queued at Demo Live Vendor',
    });
  }

  return res.status(200).json({
    status: found.status,
    client_txn_id: found.client_txn_id,
    vendor_txn_id: found.vendor_txn_id,
    op_ref_id: found.op_ref_id,
    op_txn_id: found.op_txn_id,
    amount: found.amount,
    operator: found.operator,
    number: found.number,
    message: found.message,
    updated_at: found.updated_at,
  });
});

module.exports = router;
module.exports.demoTransactions = demoTransactions;
