const axios = require('axios');
const pool = require('../config/db');

function normalizePhone(raw) {
  return String(raw || '').replace(/\D/g, '');
}

async function getWhatsAppSettings() {
  const [rows] = await pool.execute(
    'SELECT bot_enabled, low_balance_alerts_enabled, alert_cooldown_hours, updated_at FROM whatsapp_settings WHERE id = 1 LIMIT 1'
  );
  if (rows.length === 0) {
    return {
      bot_enabled: String(process.env.WHATSAPP_BOT_ENABLED || '').toLowerCase() === 'true',
      low_balance_alerts_enabled: false,
      alert_cooldown_hours: 6,
      updated_at: null,
    };
  }
  const row = rows[0];
  return {
    bot_enabled: Boolean(row.bot_enabled),
    low_balance_alerts_enabled: Boolean(row.low_balance_alerts_enabled),
    alert_cooldown_hours: Number(row.alert_cooldown_hours || 6),
    updated_at: row.updated_at,
  };
}

/**
 * Send a WhatsApp text message via Meta Cloud API when configured and enabled,
 * otherwise log [WA-MOCK] cleanly to console for local development.
 */
async function sendWhatsAppText(toNumber, message) {
  const digits = normalizePhone(toNumber);
  if (!digits) {
    return { sent: false, mode: 'skipped', reason: 'NO_PHONE' };
  }

  const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const accessToken = (process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
  const settings = await getWhatsAppSettings();
  const envBotEnabled = String(process.env.WHATSAPP_BOT_ENABLED || '').toLowerCase() === 'true';

  if (phoneNumberId && accessToken && (settings.bot_enabled || envBotEnabled)) {
    const url = `https://graph.facebook.com/v20.0/${phoneNumberId}/messages`;
    const response = await axios.post(
      url,
      {
        messaging_product: 'whatsapp',
        to: digits,
        type: 'text',
        text: { body: message },
      },
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        timeout: 15000,
      }
    );
    return {
      sent: true,
      mode: 'cloud_api',
      to: digits,
      message_id: response.data?.messages?.[0]?.id || null,
    };
  }

  console.log(`[WA-MOCK] To: ${digits} | Message: ${message}`);
  return {
    sent: true,
    mode: 'mock',
    to: digits,
    message,
  };
}

/**
 * Check whether user's balance dropped below their low_balance_threshold,
 * enforce alert_cooldown_hours atomically, and send a WhatsApp alert if due.
 */
async function checkAndSendLowBalanceAlert(userId) {
  const settings = await getWhatsAppSettings();
  if (!settings.low_balance_alerts_enabled) {
    return { alerted: false, reason: 'GLOBAL_ALERTS_DISABLED' };
  }

  const [rows] = await pool.execute(
    `SELECT id, name, whatsapp_number, whatsapp_alerts_enabled, low_balance_threshold,
            last_low_balance_alert_at, wallet_balance
     FROM users
     WHERE id = ?
     LIMIT 1`,
    [userId]
  );
  if (rows.length === 0) {
    return { alerted: false, reason: 'USER_NOT_FOUND' };
  }

  const user = rows[0];
  if (!user.whatsapp_alerts_enabled) {
    return { alerted: false, reason: 'USER_ALERTS_DISABLED' };
  }

  const phone = normalizePhone(user.whatsapp_number);
  if (!phone) {
    return { alerted: false, reason: 'NO_WHATSAPP_NUMBER' };
  }

  const balance = Number(user.wallet_balance);
  const threshold = Number(user.low_balance_threshold);
  if (!(balance < threshold)) {
    return { alerted: false, reason: 'ABOVE_THRESHOLD', balance, threshold };
  }

  const cooldownHours = Math.max(1, Number(settings.alert_cooldown_hours || 6));
  const [claimResult] = await pool.execute(
    `UPDATE users
     SET last_low_balance_alert_at = NOW()
     WHERE id = ?
       AND (last_low_balance_alert_at IS NULL OR last_low_balance_alert_at <= DATE_SUB(NOW(), INTERVAL ? HOUR))`,
    [user.id, cooldownHours]
  );

  if (claimResult.affectedRows === 0) {
    return { alerted: false, reason: 'COOLDOWN_ACTIVE', cooldown_hours: cooldownHours };
  }

  const message = `Low Balance Alert (${user.name}): Your wallet balance is Rs.${balance.toFixed(
    2
  )}, below your threshold of Rs.${threshold.toFixed(2)}. Please add funds to continue recharges.`;
  const delivery = await sendWhatsAppText(user.whatsapp_number, message);

  return {
    alerted: true,
    to: phone,
    balance,
    threshold,
    delivery,
  };
}

module.exports = {
  normalizePhone,
  getWhatsAppSettings,
  sendWhatsAppText,
  checkAndSendLowBalanceAlert,
};
