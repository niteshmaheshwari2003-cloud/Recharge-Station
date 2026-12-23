const { connection } = require('../config/queue');

const DUP_GUARD_TTL_SECONDS = 60;

function normalizeAmountKeyPart(amount) {
  const numeric = Number(amount);
  if (!Number.isFinite(numeric)) {
    return String(amount || '');
  }
  return String(Math.round(numeric * 100) / 100);
}

/**
 * Build canonical Redis duplicate-guard key:
 * dup_guard:${user_id}:${number}:${operator}:${amount}
 */
function buildDupGuardKey(userId, number, operator, amount) {
  const cleanUserId = Number(userId);
  const cleanNumber = String(number || '').trim();
  const cleanOperator = String(operator || '').trim().toUpperCase();
  const cleanAmount = normalizeAmountKeyPart(amount);
  return `dup_guard:${cleanUserId}:${cleanNumber}:${cleanOperator}:${cleanAmount}`;
}

/**
 * Acquire a 60-second NX lock in Redis for a recharge tuple.
 */
async function acquireDuplicateGuard({ userId, mobile, operator, amount }) {
  const key = buildDupGuardKey(userId, mobile, operator, amount);
  try {
    const res = await connection.set(key, '1', 'EX', DUP_GUARD_TTL_SECONDS, 'NX');
    return {
      acquired: res === 'OK',
      fallbackToDb: false,
      key,
    };
  } catch (err) {
    console.error('[DupGuard] Redis acquire failed, falling back to MySQL:', err.message);
    return {
      acquired: false,
      fallbackToDb: true,
      key,
    };
  }
}

/**
 * Delete the Redis duplicate-guard lock so a user can immediately retry
 * after pre-insert failure or when a transaction settles as FAILED.
 */
async function releaseDuplicateGuard({ userId, mobile, operator, amount }) {
  if (!userId || !mobile || !operator || amount === undefined || amount === null) {
    return 0;
  }
  const key = buildDupGuardKey(userId, mobile, operator, amount);
  try {
    const deleted = await connection.del(key);
    return Number(deleted || 0);
  } catch (err) {
    console.error(`[DupGuard] Redis release failed for ${key}:`, err.message);
    return 0;
  }
}

module.exports = {
  DUP_GUARD_TTL_SECONDS,
  buildDupGuardKey,
  acquireDuplicateGuard,
  releaseDuplicateGuard,
};
