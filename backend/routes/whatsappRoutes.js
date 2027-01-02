const express = require('express');
const pool = require('../config/db');
const { verifyToken, requireAdmin } = require('../middleware/auth');
const {
  normalizePhone,
  getWhatsAppSettings,
  sendWhatsAppText,
} = require('../services/whatsappService');

const router = express.Router();

const HELP_TEXT =
  'Recharge Station Bot Commands:\n' +
  '1) BAL - Check your current wallet balance\n' +
  '2) STATUS <TxnId> - Check status & OP Txn ID for a recharge\n' +
  '3) LAST - View your last 3 transactions\n' +
  '4) HELP - Show available commands';

function extractIncomingMessage(body) {
  const metaMsg = body?.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
  if (metaMsg) {
    return {
      from: String(metaMsg.from || '').trim(),
      text: String(metaMsg.text?.body || '').trim(),
    };
  }
  if (body && typeof body.from === 'string') {
    const rawText =
      typeof body.text === 'string' ? body.text : typeof body.text?.body === 'string' ? body.text.body : '';
    return {
      from: body.from.trim(),
      text: rawText.trim(),
    };
  }
  return { from: '', text: '' };
}

router.get('/whatsapp/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  const expectedToken = (process.env.WHATSAPP_VERIFY_TOKEN || 'my_recharge_verify_token').trim();

  if (mode === 'subscribe' && token === expectedToken) {
    return res.status(200).send(String(challenge || ''));
  }
  return res.status(403).send('Forbidden');
});

router.post('/whatsapp/webhook', async (req, res) => {
  const { from, text } = extractIncomingMessage(req.body);
  if (!from || !text) {
    return res.status(200).json({
      status: 'IGNORED',
      message: 'No incoming WhatsApp text message found in payload',
    });
  }

  try {
    const settings = await getWhatsAppSettings();
    const envBotEnabled = String(process.env.WHATSAPP_BOT_ENABLED || '').toLowerCase() === 'true';
    if (!settings.bot_enabled && !envBotEnabled) {
      return res.status(200).json({
        status: 'BOT_DISABLED',
        message: 'WhatsApp auto-reply bot is currently turned OFF',
      });
    }

    const digits = normalizePhone(from);
    if (!digits) {
      return res.status(200).json({ status: 'IGNORED', message: 'Invalid sender phone number' });
    }
    const last10 = digits.length > 10 ? digits.slice(-10) : digits;

    const [userRows] = await pool.execute(
      `SELECT id, name, role, wallet_balance, whatsapp_number
       FROM users
       WHERE REPLACE(REPLACE(REPLACE(COALESCE(whatsapp_number, ''), '+', ''), ' ', ''), '-', '') IN (?, ?)
          OR RIGHT(REPLACE(REPLACE(REPLACE(COALESCE(whatsapp_number, ''), '+', ''), ' ', ''), '-', ''), 10) = ?
       LIMIT 1`,
      [digits, last10, last10]
    );

    if (userRows.length === 0) {
      const reply =
        'Your WhatsApp number is not linked to any Recharge Station account. Please update it in Profile / Alerts.';
      const delivery = await sendWhatsAppText(from, reply);
      return res.status(200).json({
        status: 'UNREGISTERED',
        reply,
        delivery,
      });
    }

    const user = userRows[0];
    const trimmed = text.trim();
    const upper = trimmed.toUpperCase();
    let reply = '';

    if (upper === 'BAL') {
      reply = `Wallet Balance for ${user.name}: Rs.${Number(user.wallet_balance).toFixed(2)}`;
    } else if (upper === 'STATUS' || upper.startsWith('STATUS ')) {
      const txnLookup = trimmed.slice(6).trim();
      if (!txnLookup) {
        reply = 'Please provide a transaction ID. Example: STATUS TXN1797...';
      } else {
        const [txnRows] = await pool.execute(
          user.role === 'ADMIN'
            ? `SELECT txn_id, mobile, operator, amount, status, op_txn_id, op_ref_id
               FROM transactions
               WHERE txn_id = ? OR our_txn_id = ?
               LIMIT 1`
            : `SELECT txn_id, mobile, operator, amount, status, op_txn_id, op_ref_id
               FROM transactions
               WHERE user_id = ? AND (txn_id = ? OR our_txn_id = ?)
               LIMIT 1`,
          user.role === 'ADMIN' ? [txnLookup, txnLookup] : [user.id, txnLookup, txnLookup]
        );

        if (txnRows.length === 0) {
          reply = `Transaction not found: ${txnLookup}`;
        } else {
          const t = txnRows[0];
          reply =
            `Txn: ${t.txn_id} | Status: ${t.status} | Operator: ${t.operator} (${t.mobile}) | ` +
            `Amount: Rs.${Number(t.amount).toFixed(2)} | OP Txn ID: ${t.op_txn_id || t.op_ref_id || 'N/A'}`;
        }
      }
    } else if (upper === 'LAST') {
      const [recentRows] = await pool.execute(
        `SELECT txn_id, mobile, operator, amount, status
         FROM transactions
         WHERE user_id = ?
         ORDER BY created_at DESC, id DESC
         LIMIT 3`,
        [user.id]
      );
      if (recentRows.length === 0) {
        reply = `No transactions found yet for ${user.name}.`;
      } else {
        const lines = recentRows.map(
          (r, i) =>
            `${i + 1}) ${r.txn_id} | ${r.operator} ${r.mobile} | Rs.${Number(r.amount).toFixed(2)} | ${r.status}`
        );
        reply = `Last ${recentRows.length} Transaction(s) for ${user.name}:\n${lines.join('\n')}`;
      }
    } else {
      reply = HELP_TEXT;
    }

    const delivery = await sendWhatsAppText(from, reply);
    return res.status(200).json({
      status: 'OK',
      user_id: user.id,
      command: upper.split(/\s+/)[0] || 'HELP',
      reply,
      delivery,
    });
  } catch (err) {
    console.error('WhatsApp webhook error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.get('/admin/whatsapp/settings', verifyToken, requireAdmin, async (req, res) => {
  try {
    const settings = await getWhatsAppSettings();
    return res.status(200).json({
      status: 'OK',
      settings,
      verify_token: (process.env.WHATSAPP_VERIFY_TOKEN || 'my_recharge_verify_token').trim(),
      cloud_api_configured: Boolean(
        (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim() &&
          (process.env.WHATSAPP_ACCESS_TOKEN || '').trim()
      ),
    });
  } catch (err) {
    console.error('Get WhatsApp settings error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.put('/admin/whatsapp/settings', verifyToken, requireAdmin, async (req, res) => {
  try {
    const current = await getWhatsAppSettings();
    const botEnabled =
      req.body?.bot_enabled !== undefined ? Boolean(req.body.bot_enabled) : current.bot_enabled;
    const lowBalanceAlertsEnabled =
      req.body?.low_balance_alerts_enabled !== undefined
        ? Boolean(req.body.low_balance_alerts_enabled)
        : current.low_balance_alerts_enabled;

    let alertCooldownHours = current.alert_cooldown_hours;
    if (req.body?.alert_cooldown_hours !== undefined) {
      const parsed = Number(req.body.alert_cooldown_hours);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 168) {
        return res.status(400).json({
          status: 'ERROR',
          message: 'alert_cooldown_hours must be an integer between 1 and 168',
        });
      }
      alertCooldownHours = parsed;
    }

    await pool.execute(
      `INSERT INTO whatsapp_settings (id, bot_enabled, low_balance_alerts_enabled, alert_cooldown_hours)
       VALUES (1, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         bot_enabled = VALUES(bot_enabled),
         low_balance_alerts_enabled = VALUES(low_balance_alerts_enabled),
         alert_cooldown_hours = VALUES(alert_cooldown_hours)`,
      [botEnabled ? 1 : 0, lowBalanceAlertsEnabled ? 1 : 0, alertCooldownHours]
    );

    const updated = await getWhatsAppSettings();
    return res.status(200).json({
      status: 'OK',
      settings: updated,
    });
  } catch (err) {
    console.error('Update WhatsApp settings error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.get('/retailer/whatsapp/preferences', verifyToken, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT whatsapp_number, whatsapp_alerts_enabled, low_balance_threshold, last_low_balance_alert_at
       FROM users
       WHERE id = ?
       LIMIT 1`,
      [req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'User not found' });
    }
    const row = rows[0];
    return res.status(200).json({
      status: 'OK',
      preferences: {
        whatsapp_number: row.whatsapp_number || '',
        whatsapp_alerts_enabled: Boolean(row.whatsapp_alerts_enabled),
        low_balance_threshold: Number(row.low_balance_threshold),
        last_low_balance_alert_at: row.last_low_balance_alert_at,
      },
    });
  } catch (err) {
    console.error('Get retailer WhatsApp preferences error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.put('/retailer/whatsapp/preferences', verifyToken, async (req, res) => {
  if (req.body?.gst_mode !== undefined && req.user?.role !== 'ADMIN') {
    return res.status(403).json({
      status: 'FORBIDDEN',
      message: 'GST Mode is managed strictly by Admin and cannot be modified by users.',
    });
  }
  try {
    const [rows] = await pool.execute(
      `SELECT whatsapp_number, whatsapp_alerts_enabled, low_balance_threshold
       FROM users
       WHERE id = ?
       LIMIT 1`,
      [req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'User not found' });
    }
    const current = rows[0];

    const whatsappNumber =
      req.body?.whatsapp_number !== undefined
        ? String(req.body.whatsapp_number || '').trim().slice(0, 20) || null
        : current.whatsapp_number;

    if (whatsappNumber && normalizePhone(whatsappNumber).length < 10) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'WhatsApp number must contain at least 10 digits',
      });
    }

    const whatsappAlertsEnabled =
      req.body?.whatsapp_alerts_enabled !== undefined
        ? Boolean(req.body.whatsapp_alerts_enabled)
        : Boolean(current.whatsapp_alerts_enabled);

    let threshold = Number(current.low_balance_threshold);
    if (req.body?.low_balance_threshold !== undefined) {
      const parsedThreshold = Number(req.body.low_balance_threshold);
      if (!Number.isFinite(parsedThreshold) || parsedThreshold < 0) {
        return res.status(400).json({
          status: 'ERROR',
          message: 'low_balance_threshold must be a non-negative number',
        });
      }
      threshold = Math.round(parsedThreshold * 100) / 100;
    }

    await pool.execute(
      `UPDATE users
       SET whatsapp_number = ?, whatsapp_alerts_enabled = ?, low_balance_threshold = ?
       WHERE id = ?`,
      [whatsappNumber, whatsappAlertsEnabled ? 1 : 0, threshold, req.user.id]
    );

    return res.status(200).json({
      status: 'OK',
      preferences: {
        whatsapp_number: whatsappNumber || '',
        whatsapp_alerts_enabled: whatsappAlertsEnabled,
        low_balance_threshold: threshold,
      },
    });
  } catch (err) {
    console.error('Update retailer WhatsApp preferences error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

module.exports = router;
