const express = require('express');
const pool = require('../config/db');
const { verifyToken, requireAdmin, requireKycApproved } = require('../middleware/auth');
const {
  MONTH_PATTERN,
  formatInvoiceRow,
  generateMonthlyInvoice,
  streamInvoicePdf,
} = require('../services/invoiceService');

const router = express.Router();

router.get('/invoices', verifyToken, requireKycApproved, async (req, res) => {
  try {
    const isAdmin = req.user.role === 'ADMIN';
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
      SELECT gi.*, u.name AS user_name, u.email AS user_email, u.phone AS user_phone, u.company_name AS user_company
      FROM gst_invoices gi
      JOIN users u ON u.id = gi.user_id
    `;
    const conditions = [];
    const params = [];

    if (!isAdmin) {
      conditions.push('gi.user_id = ?');
      params.push(req.user.id);
    } else if (requestedUserId !== null) {
      conditions.push('gi.user_id = ?');
      params.push(requestedUserId);
    }

    if (req.query.month && String(req.query.month).trim() !== '') {
      conditions.push('gi.month = ?');
      params.push(String(req.query.month).trim());
    }
    if (req.query.date_from) {
      conditions.push('DATE(gi.created_at) >= ?');
      params.push(String(req.query.date_from).trim());
    }
    if (req.query.date_to) {
      conditions.push('DATE(gi.created_at) <= ?');
      params.push(String(req.query.date_to).trim());
    }
    if (req.query.search && String(req.query.search).trim() !== '') {
      const like = `%${String(req.query.search).trim()}%`;
      conditions.push('(gi.invoice_number LIKE ? OR u.name LIKE ? OR u.email LIKE ?)');
      params.push(like, like, like);
    }

    if (conditions.length > 0) {
      sql += ' WHERE ' + conditions.join(' AND ');
    }

    sql += ' ORDER BY gi.created_at DESC, gi.id DESC';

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

router.get('/invoices/:id/preview', verifyToken, requireKycApproved, async (req, res) => {
  const invoiceId = Number(req.params.id);
  if (!Number.isInteger(invoiceId) || invoiceId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid invoice ID is required' });
  }

  try {
    const [rows] = await pool.execute(
      `SELECT gi.*, u.name AS user_name, u.email AS user_email, u.phone AS user_phone, u.company_name AS user_company
       FROM gst_invoices gi
       JOIN users u ON u.id = gi.user_id
       WHERE gi.id = ? LIMIT 1`,
      [invoiceId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Invoice not found' });
    }

    const row = rows[0];
    if (req.user.role !== 'ADMIN' && row.user_id !== req.user.id) {
      return res.status(403).json({
        status: 'FORBIDDEN',
        message: 'You are not authorized to view this invoice',
      });
    }

    const [aggRows] = await pool.execute(
      `SELECT COUNT(*) AS txn_count, COALESCE(SUM(amount), 0) AS txn_volume
       FROM transactions
       WHERE user_id = ?
         AND status = 'SUCCESS'
         AND DATE_FORMAT(created_at, '%Y-%m') = ?`,
      [row.user_id, row.month]
    );

    const subtotal = Math.round(Number(row.subtotal || 0) * 100) / 100;
    const gstAmount = Math.round(Number(row.gst_amount || 0) * 100) / 100;
    const halfGst = Math.round((gstAmount / 2) * 100) / 100;
    const totalAmount = Math.round(Number(row.total_amount || 0) * 100) / 100;

    return res.status(200).json({
      status: 'OK',
      preview: {
        ...formatInvoiceRow(row),
        user_phone: row.user_phone || null,
        user_company: row.user_company || null,
        txn_count: Number(aggRows[0]?.txn_count || 0),
        txn_volume: Math.round(Number(aggRows[0]?.txn_volume || 0) * 100) / 100,
        tax_breakdown: {
          subtotal,
          cgst_9: halfGst,
          sgst_9: Math.round((gstAmount - halfGst) * 100) / 100,
          gst_total: gstAmount,
          total_amount: totalAmount,
        },
        seller: {
          name: 'Recharge Station Platform Pvt. Ltd.',
          gstin: process.env.COMPANY_GSTIN || '27AABCR1234F1Z5',
          state: process.env.COMPANY_STATE || 'Maharashtra',
        },
      },
    });
  } catch (err) {
    console.error('Invoice preview error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/invoices/:id/download', verifyToken, requireKycApproved, async (req, res) => {
  const invoiceId = Number(req.params.id);
  if (!Number.isInteger(invoiceId) || invoiceId <= 0) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid invoice ID is required',
    });
  }

  try {
    const [rows] = await pool.execute(
      'SELECT * FROM gst_invoices WHERE id = ? LIMIT 1',
      [invoiceId]
    );
    if (rows.length === 0) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Invoice not found',
      });
    }

    const invoice = rows[0];
    if (req.user.role !== 'ADMIN' && invoice.user_id !== req.user.id) {
      return res.status(403).json({
        status: 'FORBIDDEN',
        message: 'You are not authorized to download this invoice',
      });
    }

    return await streamInvoicePdf(invoice, res);
  } catch (err) {
    console.error('Download invoice error:', err);
    if (!res.headersSent) {
      return res.status(500).json({
        status: 'ERROR',
        message: 'Internal server error',
      });
    }
  }
});

module.exports = router;
