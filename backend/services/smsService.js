const axios = require('axios');
const pool = require('../config/db');

async function getSmsSettings() {
  const [rows] = await pool.execute(
    'SELECT id, provider_name, api_url, sender_id, api_key, template_id, is_active, updated_at FROM sms_api_settings WHERE id = 1 LIMIT 1'
  );
  if (rows.length === 0) {
    return {
      id: 1,
      provider_name: 'MSG91 / Local Mock',
      api_url: '',
      sender_id: 'RECHEX',
      api_key: '',
      template_id: '',
      is_active: 0,
    };
  }
  return rows[0];
}

/**
 * Send an SMS via configured SMS gateway or [SMS-MOCK] console fallback,
 * always recording the attempt into sms_logs.
 */
async function sendSms({ mobile, message, templateId = null }) {
  const settings = await getSmsSettings();
  const effectiveTemplate = templateId || settings.template_id || null;
  const provider = settings.provider_name || 'MOCK';
  const isLiveConfigured =
    Number(settings.is_active) === 1 && Boolean(String(settings.api_url || '').trim());

  let status = 'MOCK_SENT';
  let responseText = '';

  if (!isLiveConfigured) {
    console.log(
      `[SMS-MOCK] To: ${mobile} | Sender: ${settings.sender_id || 'RECHEX'} | Template: ${
        effectiveTemplate || '-'
      } | Message: ${message}`
    );
    responseText = 'Logged in console ([SMS-MOCK]) because SMS gateway is inactive or API URL is empty.';
  } else {
    try {
      let targetUrl = String(settings.api_url).trim();
      if (targetUrl.includes('{mobile}') || targetUrl.includes('{message}')) {
        targetUrl = targetUrl
          .replace(/\{mobile\}/g, encodeURIComponent(mobile))
          .replace(/\{message\}/g, encodeURIComponent(message))
          .replace(/\{sender_id\}/g, encodeURIComponent(settings.sender_id || ''))
          .replace(/\{api_key\}/g, encodeURIComponent(settings.api_key || ''))
          .replace(/\{template_id\}/g, encodeURIComponent(effectiveTemplate || ''));
        const res = await axios.get(targetUrl, { timeout: 8000 });
        status = res.status >= 200 && res.status < 300 ? 'SENT' : 'FAILED';
        responseText =
          typeof res.data === 'string' ? res.data.slice(0, 500) : JSON.stringify(res.data).slice(0, 500);
      } else {
        const res = await axios.post(
          targetUrl,
          {
            mobile,
            message,
            sender_id: settings.sender_id,
            api_key: settings.api_key,
            template_id: effectiveTemplate,
          },
          { timeout: 8000 }
        );
        status = res.status >= 200 && res.status < 300 ? 'SENT' : 'FAILED';
        responseText =
          typeof res.data === 'string' ? res.data.slice(0, 500) : JSON.stringify(res.data).slice(0, 500);
      }
    } catch (err) {
      status = 'FAILED';
      responseText = err.response?.data
        ? JSON.stringify(err.response.data).slice(0, 500)
        : err.message;
    }
  }

  const [insertResult] = await pool.execute(
    `INSERT INTO sms_logs (mobile, message, template_id, provider, status, response_text)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [mobile, message, effectiveTemplate, provider, status, responseText]
  );

  const [rows] = await pool.execute('SELECT * FROM sms_logs WHERE id = ? LIMIT 1', [
    insertResult.insertId,
  ]);
  return rows[0];
}

module.exports = {
  getSmsSettings,
  sendSms,
};
