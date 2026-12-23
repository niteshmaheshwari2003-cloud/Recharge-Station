const crypto = require('crypto');
const path = require('path');
const express = require('express');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });

const app = express();
app.use(express.json());

const STATUSES = ['SUCCESS', 'FAILED', 'PENDING'];
const FINAL_STATUSES = ['SUCCESS', 'FAILED'];

function generateOpRefId(status) {
  return status === 'FAILED'
    ? null
    : `OP${Date.now()}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function handleMockRecharge(req, res) {
  const { txn_id, mobile, operator, amount } = req.body || {};
  const status = STATUSES[Math.floor(Math.random() * STATUSES.length)];
  const op_ref_id = generateOpRefId(status);

  return res.json({
    status,
    op_ref_id,
    txn_id: txn_id || null,
    mobile: mobile || null,
    operator: operator || null,
    amount: amount || null,
  });
}

function handleMockStatus(req, res) {
  const orderId = String(req.query.order_id || req.query.txn_id || '').trim();
  if (!orderId) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'order_id or txn_id query parameter is required',
    });
  }

  const status = FINAL_STATUSES[Math.floor(Math.random() * FINAL_STATUSES.length)];
  return res.json({
    status,
    order_id: orderId,
    txn_id: orderId,
    op_ref_id: generateOpRefId(status),
  });
}

function handleMockBalance(req, res) {
  const raw = req.query.mock_balance ?? process.env.MOCK_VENDOR_BALANCE ?? 12500.0;
  const parsed = Number(raw);
  const balance = Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : 12500.0;
  return res.json({
    status: 'SUCCESS',
    balance,
    currency: 'INR',
    checked_at: new Date().toISOString(),
  });
}

app.post('/api/supplier/recharge', handleMockRecharge);
app.post('/recharge', handleMockRecharge);
app.get('/api/supplier/status', handleMockStatus);
app.get('/api/supplier/balance', handleMockBalance);

const MOCK_PORT = Number(process.env.MOCK_PORT) || 5001;
app.listen(MOCK_PORT, () => {
  console.log(`Mock Supplier server listening on port ${MOCK_PORT}`);
});
