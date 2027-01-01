const jwt = require('jsonwebtoken');
const pool = require('../config/db');
const { ensureKycSchema } = require('../services/kycService');
const { ensureUserConfigSchema } = require('../services/userConfigService');

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is not configured');
  }
  return secret;
}

/**
 * Verify Bearer JWT token and load active user context onto req.user.
 */
async function verifyToken(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return res.status(401).json({
      status: 'UNAUTHORIZED',
      message: 'Bearer token is required',
    });
  }

  try {
    const decoded = jwt.verify(match[1].trim(), getJwtSecret());
    if (decoded.stage === '2fa') {
      return res.status(401).json({
        status: 'UNAUTHORIZED',
        message: '2FA verification required before accessing this resource',
      });
    }
    await ensureKycSchema();
    await ensureUserConfigSchema();
    const [rows] = await pool.execute(
      'SELECT id, name, email, role, is_active, is_deleted, kyc_status, kyc_rejection_reason, token_version FROM users WHERE id = ? LIMIT 1',
      [decoded.id]
    );

    if (rows.length === 0) {
      return res.status(401).json({
        status: 'UNAUTHORIZED',
        message: 'User not found',
      });
    }

    const user = rows[0];
    if (Number(user.is_deleted) === 1) {
      return res.status(403).json({
        status: 'FORBIDDEN',
        message: 'Account has been deleted',
      });
    }
    if (!user.is_active) {
      return res.status(403).json({
        status: 'FORBIDDEN',
        message: 'Account is deactivated',
      });
    }

    const dbTokenVersion = Number(user.token_version || 1);
    const jwtTokenVersion = Number(decoded.token_version || 1);
    if (jwtTokenVersion !== dbTokenVersion) {
      return res.status(401).json({
        status: 'UNAUTHORIZED',
        message: 'Session invalidated. Please sign in again.',
      });
    }

    req.user = user;
    return next();
  } catch (err) {
    return res.status(401).json({
      status: 'UNAUTHORIZED',
      message: 'Invalid or expired token',
    });
  }
}

/**
 * Require req.user to hold the ADMIN role. Must be used after verifyToken.
 */
function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'ADMIN') {
    return res.status(403).json({
      status: 'FORBIDDEN',
      message: 'Admin access required',
    });
  }
  return next();
}

function requireKycApproved(req, res, next) {
  if (!req.user) {
    return res.status(401).json({
      status: 'UNAUTHORIZED',
      message: 'Authentication required',
    });
  }
  if (req.user.role === 'ADMIN') {
    return next();
  }
  const kycStatus = String(req.user.kyc_status || 'pending').toLowerCase();
  if (kycStatus !== 'approved') {
    return res.status(403).json({
      status: 'KYC_REQUIRED',
      kyc_status: kycStatus,
      kyc_rejection_reason: req.user.kyc_rejection_reason || null,
      message: 'KYC verification is required before accessing Partner dashboard features.',
    });
  }
  return next();
}

module.exports = {
  getJwtSecret,
  verifyToken,
  requireAdmin,
  requireKycApproved,
};
