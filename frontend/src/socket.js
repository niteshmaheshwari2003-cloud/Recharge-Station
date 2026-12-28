import { io } from 'socket.io-client';

function resolveSocketBaseUrl() {
  const raw = import.meta.env.VITE_API_URL || 'http://127.0.0.1:5000';
  try {
    return new URL(raw).origin;
  } catch {
    return 'http://127.0.0.1:5000';
  }
}

export const SOCKET_URL = resolveSocketBaseUrl();

let socketInstance = null;
let connectedToken = null;

/**
 * Shared Socket.io client authenticated via localStorage Bearer JWT.
 * Joins 'admin' or 'retailer:<userId>' room automatically on the backend.
 */
export function getSocket(tokenOverride = null) {
  const token = tokenOverride || localStorage.getItem('token') || null;
  if (!token) return null;

  if (socketInstance && connectedToken === token) {
    if (!socketInstance.connected && !socketInstance.active) {
      socketInstance.connect();
    }
    return socketInstance;
  }

  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }

  connectedToken = token;
  socketInstance = io(SOCKET_URL, {
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1500,
  });

  return socketInstance;
}

export function disconnectSocket() {
  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }
  connectedToken = null;
}

/**
 * Immutably merge a `recharge:updated` socket payload into an array of transaction rows.
 */
export function mergeTransactionSocketUpdate(prevList, payload) {
  if (!Array.isArray(prevList) || !payload?.txn_id) return prevList;
  let found = false;
  const updated = prevList.map((row) => {
    if (row.txn_id !== payload.txn_id) return row;
    found = true;
    return {
      ...row,
      status: payload.status ?? row.status,
      op_ref_id: payload.op_ref_id ?? row.op_ref_id,
      op_txn_id: payload.op_txn_id ?? row.op_txn_id,
      vendor_txn_id: payload.vendor_txn_id ?? row.vendor_txn_id,
      vendor_id: payload.vendor_id ?? row.vendor_id,
      vendor_name: payload.vendor_name ?? row.vendor_name,
      res_time: payload.res_time ?? row.res_time,
      api_sent_at: payload.api_sent_at !== undefined ? payload.api_sent_at : row.api_sent_at,
      last_error: payload.last_error !== undefined ? payload.last_error : row.last_error,
      status_msg: payload.status_msg ?? row.status_msg,
      user_comm: payload.user_comm !== undefined ? payload.user_comm : row.user_comm,
      vendor_comm: payload.vendor_comm !== undefined ? payload.vendor_comm : row.vendor_comm,
      net_debit: payload.net_debit !== undefined ? payload.net_debit : row.net_debit,
      admin_profit: payload.admin_profit !== undefined ? payload.admin_profit : row.admin_profit,
    };
  });
  return found ? updated : prevList;
}
