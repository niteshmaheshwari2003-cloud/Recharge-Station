const express = require('express');
const axios = require('axios');
const pool = require('../config/db');
const { connection, rechargeQueue } = require('../config/queue');
const { verifyToken, requireAdmin, requireModulePermission } = require('../middleware/auth');
const { sendSms } = require('../services/smsService');
const { sendTestEmail } = require('../services/emailService');
const { emitToRoom } = require('../services/socketService');
const {
  getAutoWalletLoadEnabled,
  setAutoWalletLoadEnabled,
  parseBoolSetting,
} = require('../services/systemSettingsService');

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const router = express.Router();
router.use(verifyToken, requireAdmin, requireModulePermission('settings'));

// 1. UserProfile (/admin/settings/profile)
router.get('/profile', async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT id, name, email, phone, company_name, role, is_active,
              two_factor_enabled, email_otp_enabled, whatsapp_number, created_at
       FROM users
       WHERE id = ?
       LIMIT 1`,
      [req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Admin user not found' });
    }
    const u = rows[0];
    return res.status(200).json({
      status: 'OK',
      profile: {
        ...u,
        is_active: Boolean(u.is_active),
        two_factor_enabled: Boolean(u.two_factor_enabled),
        email_otp_enabled: Boolean(u.email_otp_enabled),
      },
    });
  } catch (err) {
    console.error('Get admin profile error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.put('/profile', async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : null;
  const companyName =
    typeof req.body?.company_name === 'string' ? req.body.company_name.trim() : null;
  const email =
    typeof req.body?.email === 'string' && req.body.email.trim() !== ''
      ? req.body.email.trim().toLowerCase()
      : null;

  if (!name) {
    return res.status(400).json({ status: 'ERROR', message: 'Name is required' });
  }
  if (email && !EMAIL_PATTERN.test(email)) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid email address is required' });
  }

  try {
    if (email) {
      const [dup] = await pool.execute(
        'SELECT id FROM users WHERE email = ? AND id <> ? LIMIT 1',
        [email, req.user.id]
      );
      if (dup.length > 0) {
        return res.status(409).json({
          status: 'DUPLICATE',
          message: 'Email address is already in use by another account',
        });
      }
    }

    await pool.execute(
      `UPDATE users
       SET name = ?, phone = ?, company_name = ?, email = COALESCE(?, email)
       WHERE id = ?`,
      [name, phone || null, companyName || null, email, req.user.id]
    );

    const [rows] = await pool.execute(
      `SELECT id, name, email, phone, company_name, role, is_active,
              two_factor_enabled, email_otp_enabled, whatsapp_number, created_at
       FROM users
       WHERE id = ?
       LIMIT 1`,
      [req.user.id]
    );
    const u = rows[0];
    return res.status(200).json({
      status: 'OK',
      message: 'Admin profile updated successfully',
      profile: {
        ...u,
        is_active: Boolean(u.is_active),
        two_factor_enabled: Boolean(u.two_factor_enabled),
        email_otp_enabled: Boolean(u.email_otp_enabled),
      },
    });
  } catch (err) {
    console.error('Update admin profile error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// 1.5 Payment / Fund Settings (/admin/settings/payment)
router.get('/payment', async (_req, res) => {
  try {
    const autoWalletLoadEnabled = await getAutoWalletLoadEnabled();
    return res.status(200).json({
      status: 'OK',
      auto_wallet_load_enabled: autoWalletLoadEnabled,
    });
  } catch (err) {
    console.error('Get payment settings error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.put('/payment', async (req, res) => {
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
        : 'Instant Auto Wallet Load (IMPS / NEFT / RTGS) disabled and hidden from User Panel.',
    });
  } catch (err) {
    console.error('Update payment settings error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// 2. SMSAPI (/admin/settings/sms-api)
router.get('/sms-api', async (req, res) => {
  try {
    const [rows] = await pool.execute(
      'SELECT id, provider_name, api_url, sender_id, api_key, template_id, is_active, updated_at FROM sms_api_settings WHERE id = 1 LIMIT 1'
    );
    const settings = rows[0] || {
      id: 1,
      provider_name: 'MSG91 / Local Mock',
      api_url: '',
      sender_id: 'RECHEX',
      api_key: '',
      template_id: '',
      is_active: 0,
    };
    return res.status(200).json({
      status: 'OK',
      settings: {
        ...settings,
        is_active: Boolean(settings.is_active),
      },
    });
  } catch (err) {
    console.error('Get SMS API settings error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.put('/sms-api', async (req, res) => {
  const providerName = String(req.body?.provider_name || 'MSG91 / Local Mock').trim();
  const apiUrl = req.body?.api_url ? String(req.body.api_url).trim() : null;
  const senderId = req.body?.sender_id ? String(req.body.sender_id).trim() : 'RECHEX';
  const apiKey = req.body?.api_key ? String(req.body.api_key).trim() : null;
  const templateId = req.body?.template_id ? String(req.body.template_id).trim() : null;
  const isActive = req.body?.is_active ? 1 : 0;

  try {
    await pool.execute(
      `INSERT INTO sms_api_settings (id, provider_name, api_url, sender_id, api_key, template_id, is_active)
       VALUES (1, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         provider_name = VALUES(provider_name),
         api_url = VALUES(api_url),
         sender_id = VALUES(sender_id),
         api_key = VALUES(api_key),
         template_id = VALUES(template_id),
         is_active = VALUES(is_active)`,
      [providerName, apiUrl, senderId, apiKey, templateId, isActive]
    );

    const [rows] = await pool.execute('SELECT * FROM sms_api_settings WHERE id = 1 LIMIT 1');
    return res.status(200).json({
      status: 'OK',
      message: 'SMS API settings saved successfully',
      settings: {
        ...rows[0],
        is_active: Boolean(rows[0].is_active),
      },
    });
  } catch (err) {
    console.error('Update SMS API settings error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/sms-api/test', async (req, res) => {
  const mobile = String(req.body?.mobile || '').trim();
  const message = String(
    req.body?.message || 'Test SMS from Recharge Station Admin Console.'
  ).trim();
  const templateId = req.body?.template_id ? String(req.body.template_id).trim() : null;

  if (!mobile || mobile.length < 8) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid destination mobile number is required',
    });
  }

  try {
    const log = await sendSms({ mobile, message, templateId });
    return res.status(200).json({
      status: 'OK',
      message:
        log.status === 'MOCK_SENT'
          ? 'SMS logged in console ([SMS-MOCK]) and saved to Sms List.'
          : log.status === 'SENT'
          ? 'Test SMS dispatched via configured gateway.'
          : `Test SMS recorded with status ${log.status}.`,
      log,
    });
  } catch (err) {
    console.error('Test SMS error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Failed to dispatch test SMS' });
  }
});

// 3. EMAILAPI (/admin/settings/email-api)
router.get('/email-api', async (req, res) => {
  try {
    const [rows] = await pool.execute(
      'SELECT id, smtp_host, smtp_port, smtp_user, smtp_pass, smtp_from, is_active, updated_at FROM email_api_settings WHERE id = 1 LIMIT 1'
    );
    const settings = rows[0] || {
      id: 1,
      smtp_host: '',
      smtp_port: 587,
      smtp_user: '',
      smtp_pass: '',
      smtp_from: '',
      is_active: 0,
    };
    return res.status(200).json({
      status: 'OK',
      settings: {
        id: settings.id,
        smtp_host: settings.smtp_host || '',
        smtp_port: Number(settings.smtp_port || 587),
        smtp_user: settings.smtp_user || '',
        smtp_pass: settings.smtp_pass ? '********' : '',
        has_password: Boolean(settings.smtp_pass),
        smtp_from: settings.smtp_from || '',
        is_active: Boolean(settings.is_active),
        updated_at: settings.updated_at || null,
      },
    });
  } catch (err) {
    console.error('Get Email API settings error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.put('/email-api', async (req, res) => {
  const smtpHost = req.body?.smtp_host ? String(req.body.smtp_host).trim() : null;
  const smtpPort = Number(req.body?.smtp_port) || 587;
  const smtpUser = req.body?.smtp_user ? String(req.body.smtp_user).trim() : null;
  const rawPass = typeof req.body?.smtp_pass === 'string' ? req.body.smtp_pass.trim() : '';
  const smtpFrom = req.body?.smtp_from ? String(req.body.smtp_from).trim() : null;
  const isActive = req.body?.is_active ? 1 : 0;

  try {
    const [existingRows] = await pool.execute(
      'SELECT smtp_pass FROM email_api_settings WHERE id = 1 LIMIT 1'
    );
    const effectivePass =
      rawPass && rawPass !== '********' ? rawPass : existingRows[0]?.smtp_pass || null;

    await pool.execute(
      `INSERT INTO email_api_settings (id, smtp_host, smtp_port, smtp_user, smtp_pass, smtp_from, is_active)
       VALUES (1, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         smtp_host = VALUES(smtp_host),
         smtp_port = VALUES(smtp_port),
         smtp_user = VALUES(smtp_user),
         smtp_pass = VALUES(smtp_pass),
         smtp_from = VALUES(smtp_from),
         is_active = VALUES(is_active)`,
      [smtpHost, smtpPort, smtpUser, effectivePass, smtpFrom, isActive]
    );

    return res.status(200).json({
      status: 'OK',
      message: 'Email SMTP settings saved successfully',
      settings: {
        id: 1,
        smtp_host: smtpHost || '',
        smtp_port: smtpPort,
        smtp_user: smtpUser || '',
        smtp_pass: effectivePass ? '********' : '',
        has_password: Boolean(effectivePass),
        smtp_from: smtpFrom || '',
        is_active: Boolean(isActive),
      },
    });
  } catch (err) {
    console.error('Update Email API settings error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/email-api/test', async (req, res) => {
  const toEmail = String(req.body?.to_email || req.user.email || '').trim();
  const subject = String(req.body?.subject || 'Recharge Station Test Email').trim();
  const message = String(
    req.body?.message || 'This is a test email from Recharge Station Admin Settings.'
  ).trim();

  if (!toEmail || !EMAIL_PATTERN.test(toEmail)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid recipient email address is required',
    });
  }

  try {
    const result = await sendTestEmail(toEmail, subject, message);
    return res.status(200).json({
      status: 'OK',
      ...result,
    });
  } catch (err) {
    console.error('Test Email error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: err.message || 'Failed to send test email',
    });
  }
});

// 4. Service Check (/admin/settings/service-check)
router.get('/service-check', async (req, res) => {
  const checkedAt = new Date().toISOString();
  const services = [];

  // Backend API (self)
  services.push({
    key: 'backend_api',
    name: 'Backend API (server.js)',
    status: 'ONLINE',
    latency_ms: 0,
    details: `PID ${process.pid} · Uptime ${Math.floor(process.uptime())}s`,
  });

  // MySQL Database
  const mysqlStart = Date.now();
  try {
    await pool.execute('SELECT 1');
    services.push({
      key: 'mysql',
      name: 'MySQL Database',
      status: 'ONLINE',
      latency_ms: Date.now() - mysqlStart,
      details: `${process.env.DB_HOST || '127.0.0.1'}:${process.env.DB_PORT || 3306} (${
        process.env.DB_NAME || 'recharge_exchange'
      })`,
    });
  } catch (err) {
    services.push({
      key: 'mysql',
      name: 'MySQL Database',
      status: 'OFFLINE',
      latency_ms: Date.now() - mysqlStart,
      details: err.message,
    });
  }

  // Redis Queue
  const redisStart = Date.now();
  let redisOnline = false;
  try {
    const pong = await Promise.race([
      connection.ping(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Redis PING timeout')), 2000)),
    ]);
    const counts = await rechargeQueue.getJobCounts('wait', 'active', 'delayed');
    redisOnline = pong === 'PONG';
    services.push({
      key: 'redis',
      name: 'Redis Queue',
      status: redisOnline ? 'ONLINE' : 'OFFLINE',
      latency_ms: Date.now() - redisStart,
      details: `PING=${pong} · Waiting: ${counts.wait || 0}, Active: ${counts.active || 0}`,
    });
  } catch (err) {
    services.push({
      key: 'redis',
      name: 'Redis Queue',
      status: 'OFFLINE',
      latency_ms: Date.now() - redisStart,
      details: err.message,
    });
  }

  // Background Worker (worker.js heartbeat + BullMQ active workers fallback)
  try {
    let workerStatus = 'OFFLINE';
    let workerDetails = 'No active heartbeat found';
    if (redisOnline) {
      const rawHb = await connection.get('service:heartbeat:worker');
      if (rawHb) {
        const parsed = JSON.parse(rawHb);
        workerStatus = 'ONLINE';
        workerDetails = `Heartbeat PID ${parsed.pid} · Concurrency ${parsed.concurrency || 50}`;
      } else if (typeof rechargeQueue.getWorkers === 'function') {
        const workers = await rechargeQueue.getWorkers();
        if (Array.isArray(workers) && workers.length > 0) {
          workerStatus = 'ONLINE';
          workerDetails = `${workers.length} BullMQ worker client(s) connected`;
        }
      }
    }
    services.push({
      key: 'worker',
      name: 'Background Worker (worker.js)',
      status: workerStatus,
      latency_ms: null,
      details: workerDetails,
    });
  } catch (err) {
    services.push({
      key: 'worker',
      name: 'Background Worker (worker.js)',
      status: 'OFFLINE',
      latency_ms: null,
      details: err.message,
    });
  }

  // Cron Scheduler (statusCron.js heartbeat)
  try {
    let cronStatus = 'OFFLINE';
    let cronDetails = 'No active cron heartbeat found';
    if (redisOnline) {
      const rawCron = await connection.get('service:heartbeat:cron');
      if (rawCron) {
        const parsed = JSON.parse(rawCron);
        cronStatus = 'ONLINE';
        cronDetails = `Scheduled (txns 1m / complaints 5m) · PID ${parsed.pid}`;
      }
    }
    services.push({
      key: 'cron',
      name: 'Cron Scheduler (statusCron.js)',
      status: cronStatus,
      latency_ms: null,
      details: cronDetails,
    });
  } catch (err) {
    services.push({
      key: 'cron',
      name: 'Cron Scheduler (statusCron.js)',
      status: 'OFFLINE',
      latency_ms: null,
      details: err.message,
    });
  }

  // Active Vendors
  let vendors = [];
  try {
    const [vendorRows] = await pool.execute(
      'SELECT id, name, api_url, status_check_url, priority FROM vendors WHERE is_active = 1 ORDER BY priority ASC, id ASC'
    );
    vendors = await Promise.all(
      vendorRows.map(async (v) => {
        const targetUrl = String(v.status_check_url || v.api_url || '').trim();
        const start = Date.now();
        if (!targetUrl) {
          return {
            id: v.id,
            name: v.name,
            priority: v.priority,
            url: '-',
            status: 'OFFLINE',
            latency_ms: 0,
            details: 'No API URL configured',
          };
        }
        try {
          const resp = await axios.get(targetUrl, {
            timeout: 2500,
            validateStatus: () => true,
          });
          const isReachable = resp.status < 500;
          return {
            id: v.id,
            name: v.name,
            priority: v.priority,
            url: targetUrl,
            status: isReachable ? 'ONLINE' : 'OFFLINE',
            latency_ms: Date.now() - start,
            details: `HTTP ${resp.status}`,
          };
        } catch (err) {
          return {
            id: v.id,
            name: v.name,
            priority: v.priority,
            url: targetUrl,
            status: 'OFFLINE',
            latency_ms: Date.now() - start,
            details: err.code || err.message,
          };
        }
      })
    );
  } catch {
    vendors = [];
  }

  return res.status(200).json({
    status: 'OK',
    checked_at: checkedAt,
    services,
    vendors,
  });
});

// 5. Sms List (/admin/settings/sms-list)
router.get('/sms-logs', async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const offset = (page - 1) * limit;

    const conditions = [];
    const params = [];

    if (req.query.status && req.query.status !== 'ALL') {
      conditions.push('status = ?');
      params.push(String(req.query.status).trim().toUpperCase());
    }
    if (req.query.date_from) {
      conditions.push('DATE(created_at) >= ?');
      params.push(String(req.query.date_from).trim());
    }
    if (req.query.date_to) {
      conditions.push('DATE(created_at) <= ?');
      params.push(String(req.query.date_to).trim());
    }
    if (req.query.search && String(req.query.search).trim() !== '') {
      const like = `%${String(req.query.search).trim()}%`;
      conditions.push('(mobile LIKE ? OR message LIKE ? OR template_id LIKE ? OR provider LIKE ?)');
      params.push(like, like, like, like);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const [countRows] = await pool.execute(
      `SELECT COUNT(*) AS total FROM sms_logs ${whereClause}`,
      params
    );
    const [rows] = await pool.execute(
      `SELECT * FROM sms_logs ${whereClause} ORDER BY created_at DESC, id DESC LIMIT ${limit} OFFSET ${offset}`,
      params
    );

    return res.status(200).json({
      status: 'OK',
      total: Number(countRows[0]?.total || 0),
      page,
      limit,
      logs: rows,
    });
  } catch (err) {
    console.error('List SMS logs error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

module.exports = router;
