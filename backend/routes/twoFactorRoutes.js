const crypto = require('crypto');
const express = require('express');
const speakeasy = require('speakeasy');
const qrcode = require('qrcode');
const pool = require('../config/db');
const { verifyToken, requireAdmin } = require('../middleware/auth');
const {
  verifyTotpCode,
  generateBackupCodes,
  verifyAndConsumeCode,
} = require('../services/twoFactorService');
const { sendOtpEmail } = require('../services/emailService');

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const router = express.Router();

router.post('/2fa/setup', verifyToken, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      'SELECT id, name, email, two_factor_enabled FROM users WHERE id = ? LIMIT 1',
      [req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'User not found' });
    }

    const user = rows[0];
    if (user.two_factor_enabled) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'Two-factor authentication is already enabled. Disable it first to reconfigure.',
      });
    }

    const label = user.email || user.name || `user-${user.id}`;
    const secret = speakeasy.generateSecret({
      name: `Recharge Station (${label})`,
      issuer: 'Recharge Station',
    });

    await pool.execute(
      `UPDATE users
       SET two_factor_secret = ?, two_factor_enabled = 0, two_factor_backup_codes = NULL
       WHERE id = ?`,
      [secret.base32, user.id]
    );

    const qrCodeDataUrl = await qrcode.toDataURL(secret.otpauth_url);

    return res.status(200).json({
      status: 'OK',
      qrCodeDataUrl,
      manualEntryKey: secret.base32,
    });
  } catch (err) {
    console.error('2FA setup error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.post('/2fa/verify-enable', verifyToken, async (req, res) => {
  const token = String(req.body?.token || '').trim();
  if (!token) {
    return res.status(400).json({
      status: 'ERROR',
      message: '6-digit authenticator token is required',
    });
  }

  try {
    const [rows] = await pool.execute(
      'SELECT id, two_factor_enabled, two_factor_secret FROM users WHERE id = ? LIMIT 1',
      [req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'User not found' });
    }

    const user = rows[0];
    if (!user.two_factor_secret) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'Please initiate 2FA setup first',
      });
    }

    if (!verifyTotpCode(user.two_factor_secret, token)) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'Invalid 6-digit authenticator code',
      });
    }

    const { plainCodes, hashedCodes } = generateBackupCodes(6);
    await pool.execute(
      `UPDATE users
       SET two_factor_enabled = 1, two_factor_backup_codes = ?
       WHERE id = ?`,
      [JSON.stringify(hashedCodes), user.id]
    );

    return res.status(200).json({
      status: 'OK',
      backupCodes: plainCodes,
    });
  } catch (err) {
    console.error('2FA verify-enable error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.post('/2fa/disable', verifyToken, async (req, res) => {
  const token = String(req.body?.token || '').trim();
  if (!token) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Current 6-digit authenticator code or backup code is required',
    });
  }

  try {
    const [rows] = await pool.execute(
      `SELECT id, two_factor_enabled, two_factor_secret, two_factor_backup_codes
       FROM users
       WHERE id = ?
       LIMIT 1`,
      [req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'User not found' });
    }

    const user = rows[0];
    if (!user.two_factor_enabled) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'Two-factor authentication is not enabled',
      });
    }

    const check = verifyAndConsumeCode(user, token);
    if (!check.valid) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'Invalid authenticator or backup code',
      });
    }

    await pool.execute(
      `UPDATE users
       SET two_factor_enabled = 0, two_factor_secret = NULL, two_factor_backup_codes = NULL
       WHERE id = ?`,
      [user.id]
    );

    return res.status(200).json({
      status: 'OK',
      message: 'Two-factor authentication disabled',
    });
  } catch (err) {
    console.error('2FA disable error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.post('/2fa/email-otp/toggle', verifyToken, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      'SELECT id, email, email_otp_enabled FROM users WHERE id = ? LIMIT 1',
      [req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'User not found' });
    }

    const user = rows[0];
    const nextEnabled =
      req.body?.enabled !== undefined ? Boolean(req.body.enabled) : !Boolean(user.email_otp_enabled);

    if (nextEnabled && !user.email) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'A registered email address is required to enable Email OTP',
      });
    }

    await pool.execute('UPDATE users SET email_otp_enabled = ? WHERE id = ?', [
      nextEnabled ? 1 : 0,
      user.id,
    ]);

    return res.status(200).json({
      status: 'OK',
      email_otp_enabled: nextEnabled,
    });
  } catch (err) {
    console.error('Toggle Email OTP error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.post('/2fa/email/send-update-otp', verifyToken, async (req, res) => {
  const newEmail =
    typeof req.body?.new_email === 'string' ? req.body.new_email.trim().toLowerCase() : '';

  if (!newEmail || !EMAIL_PATTERN.test(newEmail) || newEmail.length > 255) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid email address is required',
    });
  }

  try {
    const [userRows] = await pool.execute('SELECT id, email FROM users WHERE id = ? LIMIT 1', [
      req.user.id,
    ]);
    if (userRows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'User not found' });
    }

    if (userRows[0].email && userRows[0].email.toLowerCase() === newEmail) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'This is already your registered security email address',
      });
    }

    const [dupRows] = await pool.execute(
      'SELECT id FROM users WHERE email = ? AND id <> ? LIMIT 1',
      [newEmail, req.user.id]
    );
    if (dupRows.length > 0) {
      return res.status(409).json({
        status: 'CONFLICT',
        message: 'Email address is already used by another account',
      });
    }

    const otp = String(crypto.randomInt(100000, 1000000));

    await pool.execute(
      "UPDATE email_otps SET is_used = 1 WHERE user_id = ? AND purpose = 'EMAIL_UPDATE' AND is_used = 0",
      [req.user.id]
    );

    await pool.execute(
      `INSERT INTO email_otps (user_id, otp_code, purpose, target_email, expires_at, is_used)
       VALUES (?, ?, 'EMAIL_UPDATE', ?, DATE_ADD(NOW(), INTERVAL 5 MINUTE), 0)`,
      [req.user.id, otp, newEmail]
    );

    await sendOtpEmail(newEmail, otp, {
      subject: 'Verify Your Security / OTP Email Address',
    });

    return res.status(200).json({
      status: 'OK',
      message: `6-digit verification OTP sent to ${newEmail}.`,
    });
  } catch (err) {
    console.error('Send email update OTP error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.post('/2fa/email/verify-update', verifyToken, async (req, res) => {
  const newEmail =
    typeof req.body?.new_email === 'string' ? req.body.new_email.trim().toLowerCase() : '';
  const otp =
    typeof req.body?.otp === 'string' ? req.body.otp.trim() : String(req.body?.otp || '').trim();

  if (!newEmail || !EMAIL_PATTERN.test(newEmail) || !otp) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid new_email and 6-digit OTP are required',
    });
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [otpRows] = await conn.execute(
      `SELECT id, otp_code
       FROM email_otps
       WHERE user_id = ?
         AND purpose = 'EMAIL_UPDATE'
         AND target_email = ?
         AND is_used = 0
         AND expires_at > NOW()
       ORDER BY id DESC
       LIMIT 1
       FOR UPDATE`,
      [req.user.id, newEmail]
    );

    if (otpRows.length === 0 || otpRows[0].otp_code !== otp) {
      await conn.rollback();
      return res.status(400).json({
        status: 'ERROR',
        message: 'Invalid or expired OTP for this email address',
      });
    }

    const [dupRows] = await conn.execute(
      'SELECT id FROM users WHERE email = ? AND id <> ? LIMIT 1',
      [newEmail, req.user.id]
    );
    if (dupRows.length > 0) {
      await conn.rollback();
      return res.status(409).json({
        status: 'CONFLICT',
        message: 'Email address is already used by another account',
      });
    }

    await conn.execute('UPDATE email_otps SET is_used = 1 WHERE id = ? AND is_used = 0', [
      otpRows[0].id,
    ]);

    await conn.execute('UPDATE users SET email = ? WHERE id = ?', [newEmail, req.user.id]);

    const [updatedRows] = await conn.execute(
      `SELECT id, name, email, role, is_active, two_factor_enabled, email_otp_enabled,
              wallet_balance, api_key, created_at
       FROM users WHERE id = ? LIMIT 1`,
      [req.user.id]
    );

    await conn.commit();

    const updatedUser = updatedRows[0];
    return res.status(200).json({
      status: 'OK',
      message: `Security email updated to ${newEmail}.`,
      email: updatedUser.email,
      user: {
        ...updatedUser,
        is_active: Boolean(updatedUser.is_active),
        two_factor_enabled: Boolean(updatedUser.two_factor_enabled),
        email_otp_enabled: Boolean(updatedUser.email_otp_enabled),
        wallet_balance: Number(updatedUser.wallet_balance),
      },
    });
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_) {
        // Ignore rollback error
      }
    }
    console.error('Verify email update error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  } finally {
    if (conn) {
      conn.release();
    }
  }
});

router.post('/admin/users/:id/reset-2fa', verifyToken, requireAdmin, async (req, res) => {
  const targetUserId = Number(req.params.id);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid user ID is required',
    });
  }

  try {
    const [result] = await pool.execute(
      `UPDATE users
       SET two_factor_enabled = 0, two_factor_secret = NULL, two_factor_backup_codes = NULL,
           email_otp_enabled = 0
       WHERE id = ?`,
      [targetUserId]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'User not found',
      });
    }

    return res.status(200).json({
      status: 'OK',
      message: 'Two-factor authentication has been reset for user',
      user_id: targetUserId,
    });
  } catch (err) {
    console.error('Admin reset 2FA error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

module.exports = router;
