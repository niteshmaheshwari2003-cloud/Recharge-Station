const nodemailer = require('nodemailer');
const pool = require('../config/db');

async function getEffectiveSmtpConfig() {
  try {
    const [rows] = await pool.execute(
      'SELECT smtp_host, smtp_port, smtp_user, smtp_pass, smtp_from, is_active FROM email_api_settings WHERE id = 1 LIMIT 1'
    );
    if (rows.length > 0 && Number(rows[0].is_active) === 1) {
      const dbCfg = rows[0];
      const host = String(dbCfg.smtp_host || '').trim();
      const port = Number(dbCfg.smtp_port) || 587;
      const user = String(dbCfg.smtp_user || '').trim();
      const pass = String(dbCfg.smtp_pass || '').trim();
      const from = String(dbCfg.smtp_from || user || 'no-reply@recharge-exchange.local').trim();
      if (host && user && pass) {
        return { configured: true, source: 'database', host, port, user, pass, from };
      }
    }
  } catch {
    // Fall back to .env if settings table is unavailable
  }

  const host = (process.env.SMTP_HOST || '').trim();
  const port = Number(process.env.SMTP_PORT) || 587;
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').trim();
  const from = (process.env.SMTP_FROM || user || 'no-reply@recharge-exchange.local').trim();
  const configured = Boolean(host && user && pass);
  return { configured, source: configured ? 'env' : 'console', host, port, user, pass, from };
}

function buildTransporter(cfg) {
  if (!cfg.configured) return null;
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
  });
}

/**
 * Send a 6-digit OTP via configured SMTP or log clearly in dev mode.
 */
async function sendOtpEmail(toEmail, otp, options = {}) {
  const cfg = await getEffectiveSmtpConfig();
  const transporter = buildTransporter(cfg);
  const subject = options.subject || 'Your Recharge Station Login OTP';

  if (!transporter) {
    console.log(
      `[EmailOTP][DEV MODE] To: ${toEmail} | Subject: ${subject} | 6-digit OTP: ${otp} (valid 5 minutes)`
    );
    return { delivered: false, mode: 'console' };
  }

  await transporter.sendMail({
    from: cfg.from,
    to: toEmail,
    subject,
    text: `Your 6-digit verification OTP is: ${otp}. It expires in 5 minutes.`,
    html: `<p>Your 6-digit verification OTP is: <strong>${otp}</strong></p><p>It expires in 5 minutes.</p>`,
  });

  return { delivered: true, mode: cfg.source || 'smtp' };
}

/**
 * Send a test email using DB/env SMTP config or dev console fallback.
 */
async function sendTestEmail(toEmail, subject, message) {
  const cfg = await getEffectiveSmtpConfig();
  const transporter = buildTransporter(cfg);
  const cleanSubject = subject || 'Recharge Station Test Email';
  const cleanText = message || 'This is a test email from Recharge Station Admin Settings.';

  if (!transporter) {
    console.log(`[EMAIL-MOCK] To: ${toEmail} | Subject: ${cleanSubject} | Body: ${cleanText}`);
    return {
      delivered: false,
      mode: 'mock_console',
      from: cfg.from,
      message: 'SMTP not active/configured; test email logged in backend console ([EMAIL-MOCK]).',
    };
  }

  const info = await transporter.sendMail({
    from: cfg.from,
    to: toEmail,
    subject: cleanSubject,
    text: cleanText,
    html: `<p>${cleanText}</p>`,
  });

  return {
    delivered: true,
    mode: cfg.source || 'smtp',
    from: cfg.from,
    messageId: info.messageId || null,
    message: `Test email sent via ${cfg.host}:${cfg.port}.`,
  };
}

module.exports = {
  getEffectiveSmtpConfig,
  sendOtpEmail,
  sendTestEmail,
};
