const express = require('express');
const pool = require('../config/db');
const { verifyToken, requireAdmin, requireKycApproved } = require('../middleware/auth');
const {
  MONTH_PATTERN,
  ensureInvoiceSchema,
  getPreviousMonthStr,
  formatInvoiceRow,
  listUserInvoices,
  resolveInvoiceForViewer,
  buildInvoicePreviewPayload,
  generateMonthlyInvoice,
  generateMonthlyInvoices,
  streamInvoicePdf,
} = require('../services/invoiceService');

const router = express.Router();

async function handleUserInvoicesList(req, res) {
  try {
    const result = await listUserInvoices(req.user.id, req.query);
    return res.status(200).json({
      status: 'OK',
      gst_mode: result.gst_mode,
      invoices: Array.isArray(result.invoices) ? result.invoices : [],
    });
  } catch (err) {
    console.error('List user invoices error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
}

router.get('/user/invoices', verifyToken, requireKycApproved, handleUserInvoicesList);
router.get('/retailer/invoices', verifyToken, requireKycApproved, handleUserInvoicesList);
router.get('/partner/invoices', verifyToken, requireKycApproved, handleUserInvoicesList);

router.get('/invoices', verifyToken, requireKycApproved, async (req, res) => {
  try {
    const isAdmin = req.user.role === 'ADMIN';
    if (!isAdmin) {
      return handleUserInvoicesList(req, res);
    }

    await ensureInvoiceSchema();

    const requestedUserId =
      req.query.user_id !== undefined && String(req.query.user_id).trim() !== ''
        ? Number(req.query.user_id)
        : null;

    if (requestedUserId !== null && (!Number.isInteger(requestedUserId) || requestedUserId <= 0)) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'Valid user_id query parameter is required',
      });
    }

    let sql = `
      SELECT i.*, u.name AS user_name, u.email AS user_email, u.phone AS user_phone,
             u.company_name AS user_company, u.firm_name AS user_firm_name,
             u.gst_mode AS user_gst_mode, u.state_id AS user_state,
             u.gst_number AS user_gst_number
      FROM invoices i
      JOIN users u ON u.id = i.user_id
    `;
    const conditions = [];
    const params = [];

    if (requestedUserId !== null) {
      conditions.push('i.user_id = ?');
      params.push(requestedUserId);
    }

    if (req.query.month && String(req.query.month).trim() !== '') {
      conditions.push('i.month = ?');
      params.push(String(req.query.month).trim());
    }
    if (req.query.date_from) {
      conditions.push('DATE(i.created_at) >= ?');
      params.push(String(req.query.date_from).trim());
    }
    if (req.query.date_to) {
      conditions.push('DATE(i.created_at) <= ?');
      params.push(String(req.query.date_to).trim());
    }
    if (req.query.search && String(req.query.search).trim() !== '') {
      const like = `%${String(req.query.search).trim()}%`;
      conditions.push('(i.invoice_no LIKE ? OR u.name LIKE ? OR u.email LIKE ?)');
      params.push(like, like, like);
    }

    if (conditions.length > 0) {
      sql += ' WHERE ' + conditions.join(' AND ');
    }

    sql += ' ORDER BY i.month DESC, i.created_at DESC, i.id DESC';

    const [rows] = await pool.execute(sql, params);
    return res.status(200).json({
      status: 'OK',
      invoices: rows.map(formatInvoiceRow),
    });
  } catch (err) {
    console.error('List invoices error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.post('/admin/invoices/generate', verifyToken, requireAdmin, async (req, res) => {
  const userId = Number(req.body?.user_id);
  const month = typeof req.body?.month === 'string' ? req.body.month.trim() : '';

  if (!Number.isInteger(userId) || userId <= 0 || !MONTH_PATTERN.test(month)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid user_id and month (YYYY-MM) are required',
    });
  }

  try {
    const result = await generateMonthlyInvoice(userId, month);
    return res.status(201).json({
      status: 'OK',
      ...result,
    });
  } catch (err) {
    if (err.statusCode === 404) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: err.message,
      });
    }
    console.error('Generate invoice error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.post('/admin/invoices/generate-monthly', verifyToken, requireAdmin, async (req, res) => {
  const rawMonth = typeof req.body?.month === 'string' ? req.body.month.trim() : '';
  const targetMonth = rawMonth || getPreviousMonthStr();

  if (!MONTH_PATTERN.test(targetMonth)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'month must be in YYYY-MM format',
    });
  }

  try {
    const result = await generateMonthlyInvoices(targetMonth);
    return res.status(200).json({
      status: 'OK',
      message: `Generated/updated ${result.generated_count} invoice(s) for ${result.month}.`,
      ...result,
    });
  } catch (err) {
    console.error('Generate monthly invoices batch error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

async function handleInvoicePreview(req, res) {
  try {
    const resolved = await resolveInvoiceForViewer(req.params.id, req.user);
    if (resolved.errorStatus) {
      return res.status(resolved.errorStatus).json({
        status:
          resolved.errorStatus === 404
            ? 'NOT_FOUND'
            : resolved.errorStatus === 403
            ? 'FORBIDDEN'
            : 'ERROR',
        message: resolved.errorMessage,
      });
    }

    const preview = await buildInvoicePreviewPayload(resolved.invoice);
    return res.status(200).json({
      status: 'OK',
      preview,
    });
  } catch (err) {
    console.error('Invoice preview error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
}

router.get('/invoices/:id/preview', verifyToken, requireKycApproved, handleInvoicePreview);
router.get('/user/invoices/:id/preview', verifyToken, requireKycApproved, handleInvoicePreview);
router.get('/retailer/invoices/:id/preview', verifyToken, requireKycApproved, handleInvoicePreview);
router.get('/partner/invoices/:id/preview', verifyToken, requireKycApproved, handleInvoicePreview);

async function handleInvoiceDownload(req, res) {
  try {
    const resolved = await resolveInvoiceForViewer(req.params.id, req.user);
    if (resolved.errorStatus) {
      return res.status(resolved.errorStatus).json({
        status:
          resolved.errorStatus === 404
            ? 'NOT_FOUND'
            : resolved.errorStatus === 403
            ? 'FORBIDDEN'
            : 'ERROR',
        message: resolved.errorMessage,
      });
    }

    return await streamInvoicePdf(resolved.invoice, res);
  } catch (err) {
    console.error('Download invoice error:', err);
    if (!res.headersSent) {
      return res.status(500).json({
        status: 'ERROR',
        message: 'Internal server error',
      });
    }
  }
}

router.get('/invoices/:id/download', verifyToken, requireKycApproved, handleInvoiceDownload);
router.get('/user/invoices/:id/download', verifyToken, requireKycApproved, handleInvoiceDownload);
router.get('/retailer/invoices/:id/download', verifyToken, requireKycApproved, handleInvoiceDownload);
router.get('/partner/invoices/:id/download', verifyToken, requireKycApproved, handleInvoiceDownload);

module.exports = router;
