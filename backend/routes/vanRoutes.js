const crypto = require('crypto');
const express = require('express');
const pool = require('../config/db');
const { verifyToken, requireAdmin, requirePermission, requireKycApproved } = require('../middleware/auth');
const { creditUserWallet } = require('../services/settlement');
const {
  getAutoWalletLoadEnabled,
  setAutoWalletLoadEnabled,
  parseBoolSetting,
} = require('../services/systemSettingsService');
const { emitToRoom } = require('../services/socketService');

const router = express.Router();

const ALLOWED_VAN_MODES = new Set(['IMPS', 'NEFT', 'RTGS']);

function getVanConfig() {
  return {
    provider: (process.env.VAN_PROVIDER || 'MOCK').trim().toUpperCase(),
    prefix: (process.env.VAN_PREFIX || 'RECH').trim().toUpperCase(),
    bankName: (process.env.VAN_BASE_BANK_NAME || 'ICICI Bank').trim(),
    ifscCode: (process.env.VAN_BASE_IFSC || 'ICIC0000104').trim().toUpperCase(),
    webhookSecret: (process.env.VAN_WEBHOOK_SECRET || 'your_van_webhook_secret').trim(),
  };
}

function formatVirtualAccount(row) {
  return {
    id: row.id,
    user_id: row.user_id,
    user_name: row.user_name || undefined,
    van_number: row.van_number,
    ifsc_code: row.ifsc_code,
    bank_name: row.bank_name,
    account_holder_name: row.account_holder_name,
    allowed_modes: row.allowed_modes,
    is_active: Boolean(row.is_active),
    created_at: row.created_at,
  };
}

function formatVanTransaction(row) {
  return {
    id: row.id,
    user_id: row.user_id,
    user_name: row.user_name || undefined,
    user_email: row.user_email !== undefined ? row.user_email : undefined,
    van_number: row.van_number,
    utr: row.utr,
    mode: row.mode,
    amount: Number(row.amount),
    sender_name: row.sender_name,
    sender_account: row.sender_account,
    sender_ifsc: row.sender_ifsc,
    status: row.status,
    created_at: row.created_at,
  };
}

function verifyVanWebhookSecret(req) {
  const { webhookSecret } = getVanConfig();
  const authHeader = String(req.headers.authorization || '').trim();
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const candidate = String(
    req.headers['x-van-webhook-secret'] ||
      req.headers['x-webhook-secret'] ||
      req.headers['x-razorpay-signature'] ||
      req.headers['x-cashfree-signature'] ||
      bearerToken ||
      ''
  ).trim();

  if (!candidate || !webhookSecret) {
    return false;
  }

  if (candidate === webhookSecret) {
    return true;
  }

  const expectedHmac = crypto
    .createHmac('sha256', webhookSecret)
    .update(JSON.stringify(req.body || {}))
    .digest('hex');

  const candBuf = Buffer.from(candidate);
  const hmacBuf = Buffer.from(expectedHmac);
  return candBuf.length === hmacBuf.length && crypto.timingSafeEqual(candBuf, hmacBuf);
}

async function getOrCreateVirtualAccount(userRow) {
  const [existing] = await pool.execute(
    'SELECT * FROM virtual_accounts WHERE user_id = ? LIMIT 1',
    [userRow.id]
  );
  if (existing.length > 0) {
    return existing[0];
  }

  const cfg = getVanConfig();
  const vanNumber = `${cfg.prefix}${String(userRow.id).padStart(6, '0')}`;
  const holderName = String(userRow.name || `Retailer #${userRow.id}`).trim().slice(0, 150);

  await pool.execute(
    `INSERT IGNORE INTO virtual_accounts
       (user_id, van_number, ifsc_code, bank_name, account_holder_name, allowed_modes, is_active)
     VALUES (?, ?, ?, ?, ?, 'IMPS,NEFT,RTGS', 1)`,
    [userRow.id, vanNumber, cfg.ifscCode, cfg.bankName, holderName]
  );

  const [rows] = await pool.execute(
    'SELECT * FROM virtual_accounts WHERE user_id = ? LIMIT 1',
    [userRow.id]
  );
  return rows[0];
}

async function processVanCredit(input, rawPayload = null) {
  const autoWalletLoadEnabled = await getAutoWalletLoadEnabled();
  if (!autoWalletLoadEnabled) {
    return {
      httpStatus: 403,
      body: {
        status: 'DISABLED',
        message: 'Instant Auto Wallet Load is currently disabled by Admin.',
      },
    };
  }

  const vanNumber = String(input?.van_number || '').trim().toUpperCase();
  const utr = String(input?.utr || '').trim().slice(0, 100);
  const mode = String(input?.mode || '').trim().toUpperCase();
  const amount = Math.round(Number(input?.amount) * 100) / 100;
  const senderName =
    typeof input?.sender_name === 'string' && input.sender_name.trim() !== ''
      ? input.sender_name.trim().slice(0, 150)
      : null;
  const senderAccount =
    typeof input?.sender_account === 'string' && input.sender_account.trim() !== ''
      ? input.sender_account.trim().slice(0, 50)
      : null;
  const senderIfsc =
    typeof input?.sender_ifsc === 'string' && input.sender_ifsc.trim() !== ''
      ? input.sender_ifsc.trim().toUpperCase().slice(0, 20)
      : null;

  if (!ALLOWED_VAN_MODES.has(mode)) {
    return {
      httpStatus: 400,
      body: {
        status: 'ERROR',
        message: 'Only IMPS, NEFT, or RTGS transfers are accepted for VAN auto-load',
      },
    };
  }

  if (!vanNumber || !utr || !Number.isFinite(amount) || amount <= 0) {
    return {
      httpStatus: 400,
      body: {
        status: 'ERROR',
        message: 'Valid van_number, utr, mode (IMPS/NEFT/RTGS), and positive amount are required',
      },
    };
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [dupRows] = await conn.execute(
      'SELECT id, status FROM van_transactions WHERE utr = ? LIMIT 1 FOR UPDATE',
      [utr]
    );
    if (dupRows.length > 0) {
      await conn.rollback();
      return {
        httpStatus: 200,
        body: {
          status: 'DUPLICATE_IGNORED',
          message: `Duplicate UTR "${utr}" ignored; wallet already credited.`,
          utr,
        },
      };
    }

    const [vanRows] = await conn.execute(
      'SELECT * FROM virtual_accounts WHERE van_number = ? AND is_active = 1 LIMIT 1',
      [vanNumber]
    );
    if (vanRows.length === 0) {
      await conn.rollback();
      return {
        httpStatus: 404,
        body: {
          status: 'NOT_FOUND',
          message: `Active virtual account "${vanNumber}" not found`,
        },
      };
    }

    const va = vanRows[0];

    const [userRows] = await conn.execute(
      'SELECT id, name, wallet_balance FROM users WHERE id = ? FOR UPDATE',
      [va.user_id]
    );
    if (userRows.length === 0) {
      await conn.rollback();
      return {
        httpStatus: 404,
        body: {
          status: 'NOT_FOUND',
          message: 'Linked retailer user not found',
        },
      };
    }

    let insertResult;
    try {
      [insertResult] = await conn.execute(
        `INSERT INTO van_transactions
           (user_id, van_number, utr, mode, amount, sender_name, sender_account, sender_ifsc, status, raw_payload)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'CREDITED', ?)`,
        [
          va.user_id,
          vanNumber,
          utr,
          mode,
          amount,
          senderName,
          senderAccount,
          senderIfsc,
          rawPayload ? JSON.stringify(rawPayload) : null,
        ]
      );
    } catch (insertErr) {
      if (insertErr.code === 'ER_DUP_ENTRY') {
        await conn.rollback();
        return {
          httpStatus: 200,
          body: {
            status: 'DUPLICATE_IGNORED',
            message: `Duplicate UTR "${utr}" ignored; wallet already credited.`,
            utr,
          },
        };
      }
      throw insertErr;
    }

    const creditRes = await creditUserWallet(conn, {
      userId: va.user_id,
      txnId: null,
      type: 'CREDIT',
      txnType: 'FUND_LOAD',
      amount,
      remark: `Auto Load (${mode}) UTR: ${utr}`,
    });

    await conn.commit();

    const [createdRows] = await pool.execute(
      `SELECT vt.*, u.name AS user_name, u.email AS user_email
       FROM van_transactions vt
       JOIN users u ON u.id = vt.user_id
       WHERE vt.id = ?
       LIMIT 1`,
      [insertResult.insertId]
    );

    return {
      httpStatus: 200,
      body: {
        status: 'OK',
        message: 'Wallet credited automatically',
        newBalance: creditRes.closing_balance,
        transaction: formatVanTransaction(createdRows[0]),
      },
    };
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_) {
        // Ignore rollback error
      }
    }
    console.error('VAN auto-credit error:', err);
    return {
      httpStatus: 500,
      body: { status: 'ERROR', message: 'Internal server error' },
    };
  } finally {
    if (conn) {
      conn.release();
    }
  }
}

async function handleGetFundSettings(_req, res) {
  try {
    const autoWalletLoadEnabled = await getAutoWalletLoadEnabled();
    return res.status(200).json({
      status: 'OK',
      auto_wallet_load_enabled: autoWalletLoadEnabled,
    });
  } catch (err) {
    console.error('Get retailer fund settings error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
}

router.get('/retailer/fund-settings', verifyToken, requireKycApproved, handleGetFundSettings);
router.get('/user/fund-settings', verifyToken, requireKycApproved, handleGetFundSettings);

router.get('/retailer/virtual-account', verifyToken, requireKycApproved, async (req, res) => {
  try {
    const autoWalletLoadEnabled = await getAutoWalletLoadEnabled();
    if (!autoWalletLoadEnabled) {
      return res.status(403).json({
        status: 'FEATURE_DISABLED',
        auto_wallet_load_enabled: false,
        message: 'Instant Auto Wallet Load is currently disabled by Admin.',
      });
    }

    const [userRows] = await pool.execute(
      'SELECT id, name, email, role FROM users WHERE id = ? LIMIT 1',
      [req.user.id]
    );
    if (userRows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'User not found' });
    }

    const va = await getOrCreateVirtualAccount(userRows[0]);
    const [recentRows] = await pool.execute(
      `SELECT * FROM van_transactions
       WHERE user_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT 20`,
      [req.user.id]
    );

    return res.status(200).json({
      status: 'OK',
      auto_wallet_load_enabled: true,
      provider: getVanConfig().provider,
      virtual_account: formatVirtualAccount(va),
      transactions: recentRows.map(formatVanTransaction),
    });
  } catch (err) {
    console.error('Get virtual account error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/webhooks/van-credit', async (req, res) => {
  try {
    const autoWalletLoadEnabled = await getAutoWalletLoadEnabled();
    if (!autoWalletLoadEnabled) {
      return res.status(403).json({
        status: 'DISABLED',
        message: 'Instant Auto Wallet Load is currently disabled by Admin.',
      });
    }
  } catch (err) {
    console.error('Check auto_wallet_load_enabled error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }

  if (!verifyVanWebhookSecret(req)) {
    return res.status(401).json({
      status: 'UNAUTHORIZED',
      message: 'Invalid VAN webhook secret or signature',
    });
  }

  const result = await processVanCredit(req.body, req.body);
  return res.status(result.httpStatus).json(result.body);
});

router.get('/admin/van-settings', verifyToken, requireAdmin, requirePermission('wallet', 'view'), async (_req, res) => {
  try {
    const autoWalletLoadEnabled = await getAutoWalletLoadEnabled();
    return res.status(200).json({
      status: 'OK',
      auto_wallet_load_enabled: autoWalletLoadEnabled,
    });
  } catch (err) {
    console.error('Get VAN settings error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.put('/admin/van-settings', verifyToken, requireAdmin, requirePermission('wallet', 'edit'), async (req, res) => {
  try {
    const current = await getAutoWalletLoadEnabled();
    const nextVal =
      req.body?.auto_wallet_load_enabled !== undefined
        ? parseBoolSetting(req.body.auto_wallet_load_enabled, current)
        : !current;
    const saved = await setAutoWalletLoadEnabled(nextVal);
    await Promise.all([
      emitToRoom('admin', 'fund-settings:updated', { auto_wallet_load_enabled: saved }),
      emitToRoom('retailers', 'fund-settings:updated', { auto_wallet_load_enabled: saved }),
    ]).catch(() => {});
    return res.status(200).json({
      status: 'OK',
      auto_wallet_load_enabled: saved,
      message: saved
        ? 'Instant Auto Wallet Load (IMPS / NEFT / RTGS) enabled.'
        : 'Instant Auto Wallet Load (IMPS / NEFT / RTGS) disabled.',
    });
  } catch (err) {
    console.error('Update VAN settings error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/admin/van-transactions', verifyToken, requireAdmin, requirePermission('wallet', 'view'), async (req, res) => {
  const modeFilter =
    typeof req.query.mode === 'string' && req.query.mode.trim() !== ''
      ? req.query.mode.trim().toUpperCase()
      : 'ALL';
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

  if (modeFilter !== 'ALL' && !ALLOWED_VAN_MODES.has(modeFilter)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Invalid mode filter; expected ALL, IMPS, NEFT, or RTGS',
    });
  }

  const conditions = [];
  const params = [];
  if (modeFilter !== 'ALL') {
    conditions.push('vt.mode = ?');
    params.push(modeFilter);
  }
  if (search) {
    conditions.push(
      '(vt.utr LIKE ? OR vt.van_number LIKE ? OR u.name LIKE ? OR vt.sender_name LIKE ? OR vt.sender_account LIKE ?)'
    );
    params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
  }
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  try {
    const [rows] = await pool.execute(
      `SELECT vt.*, u.name AS user_name, u.email AS user_email
       FROM van_transactions vt
       JOIN users u ON u.id = vt.user_id
       ${whereClause}
       ORDER BY vt.created_at DESC, vt.id DESC
       LIMIT 200`,
      params
    );

    const [vaRows] = await pool.execute(
      `SELECT va.*, u.name AS user_name
       FROM virtual_accounts va
       JOIN users u ON u.id = va.user_id
       ORDER BY va.id ASC`
    );

    const autoWalletLoadEnabled = await getAutoWalletLoadEnabled();

    return res.status(200).json({
      status: 'OK',
      auto_wallet_load_enabled: autoWalletLoadEnabled,
      provider: getVanConfig().provider,
      virtual_accounts: vaRows.map(formatVirtualAccount),
      transactions: rows.map(formatVanTransaction),
    });
  } catch (err) {
    console.error('Admin list VAN transactions error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/admin/van/simulate-credit', verifyToken, requireAdmin, requirePermission('wallet', 'edit'), async (req, res) => {
  let vanNumber = String(req.body?.van_number || '').trim().toUpperCase();
  const userId = req.body?.user_id ? Number(req.body.user_id) : null;

  try {
    if (!vanNumber && Number.isInteger(userId) && userId > 0) {
      const [uRows] = await pool.execute('SELECT id, name FROM users WHERE id = ? LIMIT 1', [
        userId,
      ]);
      if (uRows.length > 0) {
        const va = await getOrCreateVirtualAccount(uRows[0]);
        vanNumber = va.van_number;
      }
    }

    const utr =
      typeof req.body?.utr === 'string' && req.body.utr.trim() !== ''
        ? req.body.utr.trim()
        : `SIMUTR${Date.now()}`;

    const result = await processVanCredit(
      {
        van_number: vanNumber,
        utr,
        mode: req.body?.mode || 'IMPS',
        amount: req.body?.amount,
        sender_name: req.body?.sender_name || 'Simulated Bank Sender',
        sender_account: req.body?.sender_account || '998877665544',
        sender_ifsc: req.body?.sender_ifsc || 'HDFC0000001',
      },
      { simulated: true, triggered_by: req.user.id, payload: req.body }
    );

    return res.status(result.httpStatus).json(result.body);
  } catch (err) {
    console.error('Simulate VAN credit error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

module.exports = router;
