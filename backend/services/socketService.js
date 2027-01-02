const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const pool = require('../config/db');
const { connection } = require('../config/queue');
const { getJwtSecret } = require('../middleware/auth');
const { getPendingKycCount } = require('./kycService');

const SOCKET_CHANNEL = 'recharge_station:socket_events';

let ioInstance = null;
let subscriberClient = null;

function isOriginAllowed(origin) {
  if (!origin) return true;
  const clean = String(origin).trim();

  const staticAllowed = new Set([
    'http://35.154.65.132',
    'https://35.154.65.132',
    'http://35.154.65.132:5173',
    'http://35.154.65.132:4173',
    'http://localhost',
    'http://localhost:5173',
    'http://localhost:4173',
    'http://127.0.0.1',
    'http://127.0.0.1:5173',
    'http://127.0.0.1:4173',
  ]);
  if (staticAllowed.has(clean)) return true;

  if (/^https?:\/\/(35\.154\.65\.132|localhost|127\.0\.0\.1)(:\d+)?$/i.test(clean)) {
    return true;
  }

  const envOrigins = [
    process.env.FRONTEND_URL,
    process.env.NETLIFY_URL,
    process.env.CORS_ORIGINS,
  ]
    .filter(Boolean)
    .flatMap((val) => String(val).split(','))
    .map((s) => s.trim())
    .filter(Boolean);

  if (envOrigins.includes(clean)) return true;

  if (/^https:\/\/[a-z0-9-]+\.netlify\.app$/i.test(clean)) return true;

  return false;
}

/**
 * Attach Socket.io server to the HTTP server and subscribe to cross-process Redis events
 * emitted by worker.js / statusCron.js.
 */
function attachSocketServer(httpServer) {
  if (ioInstance) return ioInstance;

  const io = new Server(httpServer, {
    cors: {
      origin(origin, callback) {
        if (isOriginAllowed(origin)) {
          return callback(null, true);
        }
        return callback(new Error(`Origin ${origin} not allowed by Socket.io CORS`));
      },
      credentials: true,
      methods: ['GET', 'POST'],
    },
    transports: ['websocket', 'polling'],
  });

  io.use(async (socket, next) => {
    try {
      const rawToken =
        socket.handshake.auth?.token ||
        (typeof socket.handshake.headers?.authorization === 'string'
          ? socket.handshake.headers.authorization.replace(/^Bearer\s+/i, '').trim()
          : '');

      if (!rawToken) {
        return next(new Error('Authentication token required'));
      }

      const decoded = jwt.verify(String(rawToken).trim(), getJwtSecret());
      if (decoded.stage === '2fa') {
        return next(new Error('2FA verification pending'));
      }

      const [rows] = await pool.execute(
        'SELECT id, name, role, is_active, token_version FROM users WHERE id = ? LIMIT 1',
        [decoded.id]
      );
      if (rows.length === 0 || !rows[0].is_active) {
        return next(new Error('User not found or inactive'));
      }

      const user = rows[0];
      const tokenVersion = Number(decoded.token_version ?? 0);
      const currentVersion = Number(user.token_version ?? 0);
      if (tokenVersion !== currentVersion) {
        return next(new Error('Session expired'));
      }

      socket.user = {
        id: Number(user.id),
        name: user.name,
        role: String(user.role || '').toUpperCase(),
      };
      return next();
    } catch (err) {
      return next(new Error('Invalid authentication token'));
    }
  });

  io.on('connection', (socket) => {
    if (socket.user.role === 'ADMIN') {
      socket.join('admin');
    } else {
      socket.join(`retailer:${socket.user.id}`);
      socket.join('retailers');
      socket.join('users');
    }
  });

  subscriberClient = connection.duplicate();
  subscriberClient.subscribe(SOCKET_CHANNEL, (err) => {
    if (err) {
      console.error('[Socket] Redis subscribe error:', err.message);
    }
  });
  subscriberClient.on('message', (channel, rawMsg) => {
    if (channel !== SOCKET_CHANNEL || !ioInstance) return;
    try {
      const parsed = JSON.parse(rawMsg);
      if (parsed?.room && parsed?.event) {
        ioInstance.to(parsed.room).emit(parsed.event, parsed.payload);
      }
    } catch (parseErr) {
      console.error('[Socket] Invalid PubSub payload:', parseErr.message);
    }
  });

  ioInstance = io;
  return io;
}

async function emitToRoom(room, event, payload) {
  if (!room || !event) return;
  if (ioInstance) {
    ioInstance.to(room).emit(event, payload);
    return;
  }
  try {
    await connection.publish(SOCKET_CHANNEL, JSON.stringify({ room, event, payload }));
  } catch (err) {
    console.warn(`[Socket] Publish failed for ${event}:`, err.message);
  }
}

async function getNavCountsSnapshot() {
  const [[pendingTxnRows], [procRows], [compRows], [fundRows], [marginDropRows], pendingKycCount] =
    await Promise.all([
      pool.execute("SELECT COUNT(*) AS cnt FROM transactions WHERE UPPER(status) = 'PENDING'"),
      pool.execute(
        "SELECT COUNT(*) AS cnt FROM transactions WHERE UPPER(status) IN ('PROCESSING', 'ACCEPTED')"
      ),
      pool
        .execute(
          "SELECT COUNT(*) AS cnt FROM complaints WHERE UPPER(status) IN ('PENDING', 'OPEN', 'IN_PROGRESS')"
        )
        .catch(() => [[{ cnt: 0 }]]),
      pool
        .execute("SELECT COUNT(*) AS cnt FROM fund_requests WHERE UPPER(status) = 'PENDING'")
        .catch(() => [[{ cnt: 0 }]]),
      pool
        .execute(
          'SELECT COUNT(*) AS cnt FROM vendor_margin_logs WHERE is_drop = 1 AND is_acknowledged = 0'
        )
        .catch(() => [[{ cnt: 0 }]]),
      getPendingKycCount().catch(() => 0),
    ]);

  const pendingRecharges = Number(pendingTxnRows[0]?.cnt || 0);
  const processingCount = Number(procRows[0]?.cnt || 0);
  const openComplaints = Number(compRows[0]?.cnt || 0);
  const pendingFundRequests = Number(fundRows[0]?.cnt || 0);
  const marginDropCount = Number(marginDropRows[0]?.cnt || 0);

  return {
    pendingRecharges,
    pendingRechargeCount: pendingRecharges,
    processingCount,
    openComplaints,
    pendingComplaintsCount: openComplaints,
    pendingFundRequests,
    pendingFundRequestsCount: pendingFundRequests,
    pendingWalletRequests: pendingFundRequests,
    daybookPendingCount: pendingFundRequests,
    marginDropCount,
    pendingKycCount: Number(pendingKycCount || 0),
    emitted_at: new Date().toISOString(),
  };
}

async function emitAdminNavCounts() {
  try {
    const counts = await getNavCountsSnapshot();
    await emitToRoom('admin', 'admin:nav-counts', counts);
  } catch (err) {
    console.warn('[Socket] emitAdminNavCounts error:', err.message);
  }
}

async function emitRechargeUpdated(data = {}) {
  try {
    const txnId = data.txn_id || data.txnId;
    if (!txnId) return;

    const [rows] = await pool.execute(
      `SELECT t.id, t.txn_id, t.our_txn_id, t.user_id, t.mobile, t.operator, t.circle,
              t.vendor_id, v.name AS vendor_name, t.amount, t.status, t.op_ref_id,
              t.op_txn_id, t.vendor_txn_id, t.req_time, t.res_time, t.api_sent_at, t.last_error, t.status_msg,
              t.user_comm, t.vendor_comm, t.net_debit, t.admin_profit,
              u.wallet_balance
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN vendors v ON v.id = t.vendor_id
       WHERE t.txn_id = ?
       LIMIT 1`,
      [txnId]
    );

    const row = rows[0];
    const userId = Number(data.userId ?? data.user_id ?? row?.user_id ?? 0);
    const walletBalance =
      data.walletBalance !== undefined && data.walletBalance !== null
        ? Number(data.walletBalance)
        : row
        ? Number(row.wallet_balance)
        : null;

    const payload = {
      id: row?.id ?? data.id ?? null,
      txn_id: row?.txn_id || txnId,
      our_txn_id: row?.our_txn_id || data.ourTxnId || null,
      user_id: userId,
      mobile: row?.mobile || data.mobile || null,
      operator: row?.operator || data.operator || null,
      circle: row?.circle || data.circle || null,
      vendor_id: row?.vendor_id ?? data.vendorId ?? null,
      vendor_name: row?.vendor_name || data.vendorName || null,
      amount: row ? Number(row.amount) : Number(data.amount || 0),
      status: row?.status || data.status,
      op_ref_id: row?.op_ref_id || data.opRefId || null,
      op_txn_id: row?.op_txn_id || data.opTxnId || row?.op_ref_id || data.opRefId || null,
      vendor_txn_id: row?.vendor_txn_id || data.vendorTxnId || null,
      req_time: row?.req_time || null,
      res_time: row?.res_time || null,
      api_sent_at: row?.api_sent_at || null,
      last_error: row?.last_error || null,
      status_msg: row?.status_msg || null,
      user_comm: row ? Number(row.user_comm || 0) : 0,
      vendor_comm: row ? Number(row.vendor_comm || 0) : 0,
      net_debit: row ? Number(row.net_debit || 0) : 0,
      admin_profit: row ? Number(row.admin_profit || 0) : 0,
      wallet_balance: walletBalance,
      refunded: Boolean(data.refunded),
      emitted_at: new Date().toISOString(),
    };

    const promises = [emitToRoom('admin', 'recharge:updated', payload)];
    if (userId > 0) {
      const userPayload = {
        ...payload,
        status: String(payload.status || '').toUpperCase() === 'ACCEPTED' ? 'PENDING' : payload.status,
      };
      promises.push(emitToRoom(`retailer:${userId}`, 'recharge:updated', userPayload));
    }
    promises.push(emitAdminNavCounts());

    await Promise.all(promises);
  } catch (err) {
    console.warn('[Socket] emitRechargeUpdated error:', err.message);
  }
}

async function emitStockUpdated(payload = {}) {
  const enriched = {
    ...payload,
    emitted_at: new Date().toISOString(),
  };
  await Promise.all([
    emitToRoom('admin', 'stock:updated', enriched),
    emitToRoom('retailers', 'stock:updated', enriched),
  ]);
}

async function emitMarginUpdated(payload = {}) {
  const enriched = {
    ...payload,
    emitted_at: new Date().toISOString(),
  };
  await Promise.all([
    emitToRoom('admin', 'margin:updated', enriched),
    emitToRoom('retailers', 'margin:updated', enriched),
  ]);
}

module.exports = {
  attachSocketServer,
  isOriginAllowed,
  emitToRoom,
  emitAdminNavCounts,
  emitRechargeUpdated,
  emitStockUpdated,
  emitMarginUpdated,
  getNavCountsSnapshot,
};
