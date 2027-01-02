const jwt = require('jsonwebtoken');
const pool = require('../config/db');
const { ensureKycSchema } = require('../services/kycService');
const { ensureUserConfigSchema } = require('../services/userConfigService');
const { ensureRolesSchema, getRolePermissionsMap } = require('../services/roleService');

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
    await ensureRolesSchema();
    const [rows] = await pool.execute(
      `SELECT u.id, u.name, u.email, u.role, u.role_id, r.name AS role_name,
              u.is_active, u.status, u.is_deleted, u.kyc_status, u.kyc_rejection_reason, u.token_version
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       WHERE u.id = ?
       LIMIT 1`,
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
    const isPendingKycAccount = String(user.status || '').toUpperCase() === 'PENDING_KYC';
    if (!user.is_active && !isPendingKycAccount) {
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

    const resolvedRoleName = user.role_name || (user.role === 'ADMIN' ? 'SuperAdmin' : user.role);
    const { isSuperAdmin, permissions } = await getRolePermissionsMap(user.role_id, resolvedRoleName);

    req.user = {
      ...user,
      role_id: user.role_id ? Number(user.role_id) : null,
      role_name: resolvedRoleName,
      is_super_admin: isSuperAdmin,
      permissions,
    };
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

const VALID_ACTIONS = new Set(['view', 'add', 'edit', 'delete']);

function resolveHttpMethodAction(method) {
  const m = String(method || 'GET').toUpperCase();
  if (m === 'POST') return 'add';
  if (m === 'PUT' || m === 'PATCH') return 'edit';
  if (m === 'DELETE') return 'delete';
  return 'view';
}

function requirePermission(moduleName, action = 'view') {
  const mod = String(moduleName || '').trim().toLowerCase();
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        status: 'UNAUTHORIZED',
        message: 'Authentication required',
      });
    }
    if (req.user.is_super_admin) {
      return next();
    }
    const resolvedAction =
      typeof action === 'function' ? action(req) : String(action || 'view').toLowerCase();
    const act = VALID_ACTIONS.has(resolvedAction) ? resolvedAction : 'view';
    const allowed = Boolean(req.user.permissions?.[mod]?.[`can_${act}`]);
    if (!allowed) {
      return res.status(403).json({
        status: 'FORBIDDEN',
        message: `You do not have ${act} permission for the "${mod}" module.`,
      });
    }
    return next();
  };
}

function requireModulePermission(moduleName) {
  return requirePermission(moduleName, (req) => resolveHttpMethodAction(req.method));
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
  const kycStatus = String(req.user.kyc_status || 'PENDING').toUpperCase();
  if (kycStatus !== 'APPROVED') {
    return res.status(403).json({
      status: 'KYC_REQUIRED',
      error_code: 'KYC_PENDING',
      kyc_status: kycStatus,
      kyc_rejection_reason: req.user.kyc_rejection_reason || null,
      message: 'KYC verification pending. Please complete KYC and wait for Admin approval.',
    });
  }
  return next();
}

module.exports = {
  getJwtSecret,
  verifyToken,
  requireAdmin,
  requirePermission,
  requireModulePermission,
  requireKycApproved,
};
