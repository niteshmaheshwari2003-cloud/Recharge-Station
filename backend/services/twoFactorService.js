const crypto = require('crypto');
const speakeasy = require('speakeasy');

function normalizeCode(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '');
}

function hashBackupCode(normalizedCode) {
  return crypto.createHash('sha256').update(normalizedCode).digest('hex');
}

/**
 * Verify a 6-digit TOTP token against a base32 secret.
 */
function verifyTotpCode(secret, token) {
  if (!secret || !token) return false;
  const cleaned = String(token).trim().replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleaned)) return false;

  return speakeasy.totp.verify({
    secret,
    encoding: 'base32',
    token: cleaned,
    window: 1,
  });
}

/**
 * Generate 6 readable one-time recovery codes and their SHA-256 hashes.
 */
function generateBackupCodes(count = 6) {
  const plainCodes = [];
  const hashedCodes = [];

  for (let i = 0; i < count; i += 1) {
    const raw = crypto.randomBytes(4).toString('hex').toUpperCase();
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
    plainCodes.push(formatted);
    hashedCodes.push(hashBackupCode(raw));
  }

  return { plainCodes, hashedCodes };
}

/**
 * Verify either a live TOTP token or a one-time backup recovery code.
 * If a backup code is matched, returns remainingHashes with that code removed.
 */
function verifyAndConsumeCode(userRow, rawCode) {
  if (verifyTotpCode(userRow.two_factor_secret, rawCode)) {
    return { valid: true, usedBackup: false, remainingHashes: null };
  }

  const normalized = normalizeCode(rawCode);
  if (!normalized || !userRow.two_factor_backup_codes) {
    return { valid: false, usedBackup: false, remainingHashes: null };
  }

  let storedHashes = [];
  try {
    storedHashes = JSON.parse(userRow.two_factor_backup_codes);
  } catch {
    storedHashes = [];
  }
  if (!Array.isArray(storedHashes) || storedHashes.length === 0) {
    return { valid: false, usedBackup: false, remainingHashes: null };
  }

  const candidateHash = hashBackupCode(normalized);
  const idx = storedHashes.findIndex((h) => h === candidateHash);
  if (idx === -1) {
    return { valid: false, usedBackup: false, remainingHashes: null };
  }

  const remainingHashes = storedHashes.filter((_, i) => i !== idx);
  return { valid: true, usedBackup: true, remainingHashes };
}

module.exports = {
  verifyTotpCode,
  generateBackupCodes,
  verifyAndConsumeCode,
};
