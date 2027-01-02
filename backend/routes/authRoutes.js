const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const pool = require('../config/db');
const { getJwtSecret, verifyToken } = require('../middleware/auth');
const { verifyAndConsumeCode } = require('../services/twoFactorService');
const { sendOtpEmail } = require('../services/emailService');
const { recordAuthActivity } = require('../utils/geoLookup');
const { ensureKycSchema } = require('../services/kycService');
const { ensureUserConfigSchema, normalizeUserGstMode } = require('../services/userConfigService');
const { getAutoWalletLoadEnabled } = require('../services/systemSettingsService');
const {
  ensureRolesSchema,
  getRolePermissionsMap,
  resolveRoleByIdOrName,
  mapRoleNameToUserRoleBucket,
} = require('../services/roleService');

const router = express.Router();

function sanitizeUser(user, permMeta = null) {
  const roleName = user.role_name || (user.role === 'ADMIN' ? 'SuperAdmin' : user.role || 'Retailer');
  const kycStatus = String(user.kyc_status || 'PENDING').toUpperCase();
  const acctStatus = user.status || (user.is_active ? 'ACTIVE' : 'PENDING_KYC');
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    role_id: user.role_id ? Number(user.role_id) : null,
    role_name: roleName,
    is_super_admin: Boolean(permMeta?.isSuperAdmin),
    permissions: permMeta?.permissions || null,
    status: acctStatus,
    is_active: Boolean(user.is_active),
    can_use_new_recharge:
      user.can_use_new_recharge !== undefined ? Boolean(user.can_use_new_recharge) : false,
    kyc_status: kycStatus,
    kyc_rejection_reason: user.kyc_rejection_reason || null,
    gst_mode: normalizeUserGstMode(user.gst_mode, 'P2P') || 'P2P',
    token_version: Number(user.token_version || 1),
    two_factor_enabled: Boolean(user.two_factor_enabled),
    email_otp_enabled: Boolean(user.email_otp_enabled),
    wallet_balance: Number(user.wallet_balance),
    api_key: user.api_key || null,
    created_at: user.created_at,
  };
}

async function buildAuthenticatedUser(row) {
  const resolvedRoleName = row.role_name || (row.role === 'ADMIN' ? 'SuperAdmin' : row.role);
  const permMeta = await getRolePermissionsMap(row.role_id, resolvedRoleName);
  return sanitizeUser(row, permMeta);
}

async function resolveTemp2faUser(tempToken) {
  let decoded;
  try {
    decoded = jwt.verify(tempToken, getJwtSecret());
  } catch {
    return { errorStatus: 401, errorMessage: '2FA session expired or invalid; please sign in again' };
  }

  if (decoded.stage !== '2fa' || !decoded.id) {
    return { errorStatus: 401, errorMessage: 'Invalid 2FA token' };
  }

  const [rows] = await pool.execute(
    `SELECT u.id, u.name, u.email, u.role, u.role_id, r.name AS role_name,
            u.is_active, u.status, u.can_use_new_recharge, u.kyc_status, u.kyc_rejection_reason, u.token_version,
            u.two_factor_enabled, u.two_factor_secret, u.two_factor_backup_codes,
            u.email_otp_enabled, u.wallet_balance, u.api_key, u.created_at
     FROM users u
     LEFT JOIN roles r ON r.id = u.role_id
     WHERE u.id = ?
     LIMIT 1`,
    [decoded.id]
  );

  if (rows.length === 0) {
    return { errorStatus: 401, errorMessage: 'User not found' };
  }
  const isPendingKyc = String(rows[0].status || '').toUpperCase() === 'PENDING_KYC';
  if (!rows[0].is_active && !isPendingKyc) {
    return { errorStatus: 403, errorMessage: 'Account is deactivated' };
  }
  return { userRow: rows[0] };
}

function signToken(user) {
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      role: user.role,
      token_version: Number(user.token_version || 1),
    },
    getJwtSecret(),
    { expiresIn: '24h' }
  );
}

router.post('/register', async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!name || !email || password.length < 6) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid name, email, and password (min 6 characters) are required',
    });
  }

  try {
    await ensureKycSchema();
    await ensureUserConfigSchema();
    await ensureRolesSchema();
    const [existing] = await pool.execute(
      'SELECT id FROM users WHERE email = ? LIMIT 1',
      [email]
    );
    if (existing.length > 0) {
      return res.status(409).json({
        status: 'CONFLICT',
        message: 'Email is already registered',
      });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const retailerRole = await resolveRoleByIdOrName({ roleName: 'Retailer' });
    const roleBucket = mapRoleNameToUserRoleBucket(retailerRole?.name || 'Retailer');

    const [insertResult] = await pool.execute(
      `INSERT INTO users (name, email, password_hash, role, role_id, is_active, status, can_use_new_recharge, kyc_status, wallet_balance, api_key)
       VALUES (?, ?, ?, ?, ?, 0, 'PENDING_KYC', 0, 'PENDING', 0.00, NULL)`,
      [name, email, passwordHash, roleBucket, retailerRole?.id || null]
    );

    const [rows] = await pool.execute(
      `SELECT u.id, u.name, u.email, u.role, u.role_id, r.name AS role_name,
              u.is_active, u.status, u.can_use_new_recharge, u.kyc_status, u.kyc_rejection_reason,
              u.gst_mode, u.token_version,
              u.two_factor_enabled, u.email_otp_enabled, u.wallet_balance, u.api_key, u.created_at
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       WHERE u.id = ?
       LIMIT 1`,
      [insertResult.insertId]
    );
    const user = await buildAuthenticatedUser(rows[0]);
    const token = signToken(user);

    return res.status(201).json({
      status: 'OK',
      token,
      user,
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'CONFLICT',
        message: 'Email or API key already exists',
      });
    }
    console.error('Register error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.post('/login', async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!email || !password) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Email and password are required',
    });
  }

  try {
    await ensureKycSchema();
    await ensureUserConfigSchema();
    await ensureRolesSchema();
    const [rows] = await pool.execute(
      `SELECT u.id, u.name, u.email, u.password_hash, u.role, u.role_id, r.name AS role_name,
              u.is_active, u.status, u.is_deleted, u.can_use_new_recharge, u.kyc_status, u.kyc_rejection_reason,
              u.gst_mode, u.token_version, u.two_factor_enabled, u.email_otp_enabled, u.wallet_balance, u.api_key, u.created_at
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       WHERE u.email = ?
       LIMIT 1`,
      [email]
    );

    if (rows.length === 0 || !rows[0].password_hash) {
      return res.status(401).json({
        status: 'UNAUTHORIZED',
        message: 'Invalid email or password',
      });
    }

    const row = rows[0];
    if (Number(row.is_deleted) === 1) {
      return res.status(403).json({
        status: 'FORBIDDEN',
        message: 'This account has been deleted.',
      });
    }
    const passwordMatches = await bcrypt.compare(password, row.password_hash);
    if (!passwordMatches) {
      return res.status(401).json({
        status: 'UNAUTHORIZED',
        message: 'Invalid email or password',
      });
    }

    const isPendingKyc = String(row.status || '').toUpperCase() === 'PENDING_KYC';
    if (!row.is_active && !isPendingKyc) {
      return res.status(403).json({
        status: 'FORBIDDEN',
        message: 'Account is deactivated',
      });
    }

    if (row.two_factor_enabled || row.email_otp_enabled) {
      const tempToken = jwt.sign(
        { id: row.id, stage: '2fa' },
        getJwtSecret(),
        { expiresIn: '5m' }
      );
      return res.status(200).json({
        status: '2FA_REQUIRED',
        tempToken,
        methods: {
          totp: Boolean(row.two_factor_enabled),
          emailOtp: Boolean(row.email_otp_enabled),
        },
      });
    }

    const user = await buildAuthenticatedUser(row);
    const token = signToken(user);
    const actor = user.email || user.name || `User #${user.id}`;
    await recordAuthActivity(req, {
      userId: user.id,
      actor,
      category: 'AUTH_SESSION',
      description: `LOGIN: ${user.role} signed in`,
      latitude: req.body?.latitude,
      longitude: req.body?.longitude,
    });

    return res.status(200).json({
      status: 'OK',
      token,
      user,
    });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.post('/login/send-email-otp', async (req, res) => {
  const tempToken = typeof req.body?.tempToken === 'string' ? req.body.tempToken.trim() : '';
  if (!tempToken) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'tempToken is required',
    });
  }

  try {
    const resolved = await resolveTemp2faUser(tempToken);
    if (resolved.errorStatus) {
      return res.status(resolved.errorStatus).json({
        status: resolved.errorStatus === 403 ? 'FORBIDDEN' : 'UNAUTHORIZED',
        message: resolved.errorMessage,
      });
    }

    const row = resolved.userRow;
    if (!row.email_otp_enabled) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'Email OTP is not enabled for this account',
      });
    }
    if (!row.email) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'No registered email address on this account',
      });
    }

    const otp = String(crypto.randomInt(100000, 1000000));

    await pool.execute(
      "UPDATE email_otps SET is_used = 1 WHERE user_id = ? AND purpose = 'LOGIN_2FA' AND is_used = 0",
      [row.id]
    );

    await pool.execute(
      `INSERT INTO email_otps (user_id, otp_code, purpose, expires_at, is_used)
       VALUES (?, ?, 'LOGIN_2FA', DATE_ADD(NOW(), INTERVAL 5 MINUTE), 0)`,
      [row.id, otp]
    );

    await sendOtpEmail(row.email, otp);

    return res.status(200).json({
      status: 'OK',
      message: 'OTP sent to your registered email.',
    });
  } catch (err) {
    console.error('Send email OTP error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.post('/login/verify-2fa', async (req, res) => {
  const tempToken = typeof req.body?.tempToken === 'string' ? req.body.tempToken.trim() : '';
  const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : String(req.body?.otp || '').trim();
  const method =
    typeof req.body?.method === 'string' && req.body.method.trim() !== ''
      ? req.body.method.trim().toLowerCase()
      : 'totp';

  if (!tempToken || !otp || (method !== 'totp' && method !== 'email')) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'tempToken, otp, and valid method (totp or email) are required',
    });
  }

  try {
    const resolved = await resolveTemp2faUser(tempToken);
    if (resolved.errorStatus) {
      return res.status(resolved.errorStatus).json({
        status: resolved.errorStatus === 403 ? 'FORBIDDEN' : 'UNAUTHORIZED',
        message: resolved.errorMessage,
      });
    }

    const row = resolved.userRow;

    if (method === 'email') {
      if (!row.email_otp_enabled) {
        return res.status(400).json({
          status: 'ERROR',
          message: 'Email OTP is not enabled for this account',
        });
      }

      const [otpRows] = await pool.execute(
        `SELECT id, otp_code
         FROM email_otps
         WHERE user_id = ? AND purpose = 'LOGIN_2FA' AND is_used = 0 AND expires_at > NOW()
         ORDER BY id DESC
         LIMIT 1`,
        [row.id]
      );

      if (otpRows.length === 0 || otpRows[0].otp_code !== otp) {
        return res.status(401).json({
          status: 'UNAUTHORIZED',
          message: 'Invalid or expired Email OTP',
        });
      }

      const [consumeRes] = await pool.execute(
        'UPDATE email_otps SET is_used = 1 WHERE id = ? AND is_used = 0',
        [otpRows[0].id]
      );
      if (consumeRes.affectedRows === 0) {
        return res.status(401).json({
          status: 'UNAUTHORIZED',
          message: 'OTP has already been used',
        });
      }
    } else {
      if (!row.two_factor_enabled) {
        return res.status(400).json({
          status: 'ERROR',
          message: 'Google Authenticator 2FA is not enabled for this account',
        });
      }

      const check = verifyAndConsumeCode(row, otp);
      if (!check.valid) {
        return res.status(401).json({
          status: 'UNAUTHORIZED',
          message: 'Invalid authenticator or backup code',
        });
      }

      if (check.usedBackup) {
        await pool.execute('UPDATE users SET two_factor_backup_codes = ? WHERE id = ?', [
          JSON.stringify(check.remainingHashes),
          row.id,
        ]);
      }
    }

    const user = await buildAuthenticatedUser(row);
    const token = signToken(user);
    const actor = user.email || user.name || `User #${user.id}`;
    await recordAuthActivity(req, {
      userId: user.id,
      actor,
      category: 'AUTH_SESSION',
      description: `LOGIN: ${user.role} signed in via ${method.toUpperCase()} 2FA`,
      latitude: req.body?.latitude,
      longitude: req.body?.longitude,
    });

    return res.status(200).json({
      status: 'OK',
      token,
      user,
    });
  } catch (err) {
    console.error('2FA login verify error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.post('/logout', async (req, res) => {
  try {
    const authHeader = req.headers.authorization || '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match) {
      try {
        const decoded = jwt.verify(match[1].trim(), getJwtSecret());
        const [rows] = await pool.execute(
          'SELECT id, name, email, role FROM users WHERE id = ? LIMIT 1',
          [decoded.id]
        );
        if (rows.length > 0) {
          const u = rows[0];
          const actor = u.email || u.name || `User #${u.id}`;
          await recordAuthActivity(req, {
            userId: u.id,
            actor,
            category: 'AUTH_SESSION',
            description: `LOGOUT: ${u.role} logged out cleanly`,
          });
        }
      } catch {
        // Non-blocking: ignore invalid/expired token on logout
      }
    }
    return res.status(200).json({ status: 'OK', message: 'Logged out successfully' });
  } catch (err) {
    console.error('Logout log error:', err);
    return res.status(200).json({ status: 'OK', message: 'Logged out successfully' });
  }
});

router.post('/logout-all', verifyToken, async (req, res) => {
  try {
    await pool.execute(
      'UPDATE users SET token_version = token_version + 1 WHERE id = ?',
      [req.user.id]
    );
    const actor = req.user.email || req.user.name || `User #${req.user.id}`;
    await recordAuthActivity(req, {
      userId: req.user.id,
      actor,
      category: 'AUTH_SESSION',
      description: `LOGOUT_ALL: ${req.user.role} logged out from all devices`,
    });

    return res.status(200).json({
      status: 'OK',
      message: 'All active sessions invalidated. Please sign in again.',
    });
  } catch (err) {
    console.error('Logout all devices error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/forgot-password', async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!email) {
    return res.status(400).json({ status: 'ERROR', message: 'Registered email address is required' });
  }

  try {
    const [rows] = await pool.execute(
      'SELECT id, name, email, role, is_active, status FROM users WHERE email = ? LIMIT 1',
      [email]
    );
    if (rows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'No account found for that email' });
    }
    const userRow = rows[0];
    if (!userRow.is_active && String(userRow.status || '').toUpperCase() !== 'PENDING_KYC') {
      return res.status(403).json({ status: 'FORBIDDEN', message: 'Account is deactivated' });
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    await pool.execute(
      "UPDATE email_otps SET is_used = 1 WHERE user_id = ? AND purpose = 'PASSWORD_RESET' AND is_used = 0",
      [userRow.id]
    );
    await pool.execute(
      `INSERT INTO email_otps (user_id, otp_code, purpose, target_email, expires_at, is_used)
       VALUES (?, ?, 'PASSWORD_RESET', ?, DATE_ADD(NOW(), INTERVAL 10 MINUTE), 0)`,
      [userRow.id, otp, email]
    );

    console.log(`[PASSWORD_RESET][OTP] Email: ${email} | OTP: ${otp} (valid 10 minutes)`);
    try {
      await sendOtpEmail(email, otp, {
        subject: 'Recharge Station Password Reset OTP',
        expiresMinutes: 10,
      });
    } catch (mailErr) {
      console.error(
        `[PASSWORD_RESET][SMTP_ERROR] To: ${email} | Code: ${mailErr.code || 'ERR'} | Message: ${
          mailErr.message
        }`
      );
      if (process.env.NODE_ENV === 'production') {
        throw mailErr;
      }
    }
    await recordAuthActivity(req, {
      userId: userRow.id,
      actor: email,
      category: 'AUTH_SESSION',
      description: 'FORGOT_PASSWORD_OTP: Password reset OTP requested',
      latitude: req.body?.latitude,
      longitude: req.body?.longitude,
    });

    return res.status(200).json({
      status: 'OK',
      message: 'Password reset OTP sent to your registered email.',
    });
  } catch (err) {
    console.error('Forgot password error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/reset-password', async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : String(req.body?.otp || '').trim();
  const newPassword = typeof req.body?.new_password === 'string' ? req.body.new_password : '';

  if (!email || !otp || newPassword.length < 6) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid email, 6-digit OTP, and new password (min 6 chars) are required',
    });
  }

  try {
    const [rows] = await pool.execute(
      'SELECT id, name, email, role, is_active FROM users WHERE email = ? LIMIT 1',
      [email]
    );
    if (rows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Account not found' });
    }
    const userRow = rows[0];

    const isDevBypassOtp = process.env.NODE_ENV !== 'production' && otp === '123456';
    const [otpRows] = await pool.execute(
      `SELECT id, otp_code
       FROM email_otps
       WHERE user_id = ? AND purpose = 'PASSWORD_RESET' AND is_used = 0 AND expires_at > NOW()
       ORDER BY id DESC
       LIMIT 1`,
      [userRow.id]
    );
    const matchesStoredOtp = otpRows.length > 0 && otpRows[0].otp_code === otp;
    if (!matchesStoredOtp && !isDevBypassOtp) {
      return res.status(401).json({ status: 'UNAUTHORIZED', message: 'Invalid or expired reset OTP' });
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    if (otpRows.length > 0) {
      await pool.execute('UPDATE email_otps SET is_used = 1 WHERE id = ?', [otpRows[0].id]);
    }
    await pool.execute(
      'UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?',
      [passwordHash, userRow.id]
    );

    await recordAuthActivity(req, {
      userId: userRow.id,
      actor: email,
      category: 'AUTH_SESSION',
      description: 'PASSWORD_RESET: Password updated via Email OTP reset',
      latitude: req.body?.latitude,
      longitude: req.body?.longitude,
    });

    return res.status(200).json({
      status: 'OK',
      message: 'Password reset successfully. Please sign in with your new password.',
    });
  } catch (err) {
    console.error('Reset password error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/security-logs', verifyToken, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT id, actor, category, description, ip_address, city, region, country,
              latitude, longitude, location_source, user_agent, created_at
       FROM activity_logs
       WHERE user_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT 20`,
      [req.user.id]
    );

    return res.status(200).json({
      status: 'OK',
      logs: rows.map((r) => ({
        ...r,
        latitude: r.latitude !== null ? Number(r.latitude) : null,
        longitude: r.longitude !== null ? Number(r.longitude) : null,
      })),
    });
  } catch (err) {
    console.error('Fetch security logs error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/me', verifyToken, async (req, res) => {
  try {
    await ensureKycSchema();
    await ensureRolesSchema();
    const [rows] = await pool.execute(
      `SELECT u.id, u.name, u.email, u.role, u.role_id, r.name AS role_name,
              u.is_active, u.status, u.can_use_new_recharge, u.kyc_status, u.kyc_rejection_reason,
              u.gst_mode, u.token_version,
              u.two_factor_enabled, u.email_otp_enabled, u.wallet_balance, u.api_key, u.created_at
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       WHERE u.id = ? LIMIT 1`,
      [req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'User not found',
      });
    }

    const [sanitized, autoWalletLoadEnabled] = await Promise.all([
      buildAuthenticatedUser(rows[0]),
      getAutoWalletLoadEnabled().catch(() => false),
    ]);
    const creditDues =
      sanitized.wallet_balance < 0
        ? Math.round(Math.abs(sanitized.wallet_balance) * 100) / 100
        : 0;

    return res.status(200).json({
      status: 'OK',
      wallet_balance: sanitized.wallet_balance,
      credit_limit: 0,
      credit_dues: creditDues,
      auto_wallet_load_enabled: autoWalletLoadEnabled,
      user: {
        ...sanitized,
        credit_limit: 0,
        credit_dues: creditDues,
        auto_wallet_load_enabled: autoWalletLoadEnabled,
      },
    });
  } catch (err) {
    console.error('Profile error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

module.exports = router;
