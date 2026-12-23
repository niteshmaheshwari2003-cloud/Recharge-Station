const crypto = require('crypto');
const PDFDocument = require('pdfkit');
const pool = require('../config/db');

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const GST_RATE = 0.18;

function round2(num) {
  return Math.round(Number(num) * 100) / 100;
}

function getMonthBounds(month) {
  if (!MONTH_PATTERN.test(month)) {
    throw new Error('Month must be in YYYY-MM format (e.g. 2026-12)');
  }
  const [yearStr, monthStr] = month.split('-');
  const year = Number(yearStr);
  const mon = Number(monthStr);
  const start = `${yearStr}-${monthStr}-01 00:00:00`;
  const nextYear = mon === 12 ? year + 1 : year;
  const nextMon = mon === 12 ? 1 : mon + 1;
  const end = `${nextYear}-${String(nextMon).padStart(2, '0')}-01 00:00:00`;
  return { start, end };
}

function computeGstBreakdown(subtotal) {
  const cleanSubtotal = round2(subtotal);
  const gstAmount = round2(cleanSubtotal * GST_RATE);
  const cgstAmount = round2(gstAmount / 2);
  const sgstAmount = round2(gstAmount - cgstAmount);
  const totalAmount = round2(cleanSubtotal + gstAmount);
  return {
    subtotal: cleanSubtotal,
    gst_amount: gstAmount,
    cgst_amount: cgstAmount,
    sgst_amount: sgstAmount,
    total_amount: totalAmount,
  };
}

function formatInvoiceRow(row) {
  const breakdown = computeGstBreakdown(row.subtotal);
  return {
    id: row.id,
    invoice_number: row.invoice_number,
    user_id: row.user_id,
    user_name: row.user_name || undefined,
    user_email: row.user_email !== undefined ? row.user_email : undefined,
    month: row.month,
    subtotal: Number(row.subtotal),
    gst_amount: Number(row.gst_amount),
    cgst_amount: breakdown.cgst_amount,
    sgst_amount: breakdown.sgst_amount,
    total_amount: Number(row.total_amount),
    created_at: row.created_at,
  };
}

async function getSuccessTransactionsForMonth(userId, month) {
  const { start, end } = getMonthBounds(month);
  const [rows] = await pool.execute(
    `SELECT txn_id, mobile, operator, amount, op_ref_id, created_at
     FROM transactions
     WHERE user_id = ?
       AND status = 'SUCCESS'
       AND created_at >= ?
       AND created_at < ?
     ORDER BY created_at ASC`,
    [userId, start, end]
  );
  return rows;
}

/**
 * Generate (or refresh) a monthly GST invoice for a user from SUCCESS transactions.
 */
async function generateMonthlyInvoice(userId, month) {
  const [userRows] = await pool.execute(
    'SELECT id, name, email FROM users WHERE id = ? LIMIT 1',
    [userId]
  );
  if (userRows.length === 0) {
    const err = new Error('User not found');
    err.statusCode = 404;
    throw err;
  }

  const txns = await getSuccessTransactionsForMonth(userId, month);
  const rawSubtotal = txns.reduce((sum, txn) => sum + Number(txn.amount), 0);
  const { subtotal, gst_amount, cgst_amount, sgst_amount, total_amount } =
    computeGstBreakdown(rawSubtotal);

  const [existingRows] = await pool.execute(
    'SELECT id, invoice_number FROM gst_invoices WHERE user_id = ? AND month = ? LIMIT 1',
    [userId, month]
  );

  let invoiceId;
  if (existingRows.length > 0) {
    invoiceId = existingRows[0].id;
    await pool.execute(
      `UPDATE gst_invoices
       SET subtotal = ?, gst_amount = ?, total_amount = ?
       WHERE id = ?`,
      [subtotal, gst_amount, total_amount, invoiceId]
    );
  } else {
    const compactMonth = month.replace('-', '');
    const invoiceNumber = `INV-${compactMonth}-${String(userId).padStart(4, '0')}-${crypto
      .randomBytes(2)
      .toString('hex')
      .toUpperCase()}`;

    const [insertResult] = await pool.execute(
      `INSERT INTO gst_invoices (invoice_number, user_id, month, subtotal, gst_amount, total_amount)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [invoiceNumber, userId, month, subtotal, gst_amount, total_amount]
    );
    invoiceId = insertResult.insertId;
  }

  const [invoiceRows] = await pool.execute(
    `SELECT gi.*, u.name AS user_name, u.email AS user_email
     FROM gst_invoices gi
     JOIN users u ON u.id = gi.user_id
     WHERE gi.id = ?`,
    [invoiceId]
  );

  return {
    invoice: formatInvoiceRow(invoiceRows[0]),
    cgst_amount,
    sgst_amount,
    transaction_count: txns.length,
  };
}

/**
 * Stream a formatted A4 GST Tax Invoice PDF to a writable HTTP response stream.
 */
async function streamInvoicePdf(invoiceRow, res) {
  const [userRows] = await pool.execute(
    'SELECT id, name, email FROM users WHERE id = ? LIMIT 1',
    [invoiceRow.user_id]
  );
  const user = userRows[0] || { id: invoiceRow.user_id, name: 'Retailer', email: null };
  const txns = await getSuccessTransactionsForMonth(invoiceRow.user_id, invoiceRow.month);
  const breakdown = computeGstBreakdown(invoiceRow.subtotal);

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${invoiceRow.invoice_number}.pdf"`
  );

  const doc = new PDFDocument({ size: 'A4', margin: 45 });
  doc.pipe(res);

  // Header
  doc.fontSize(20).font('Helvetica-Bold').text('TAX INVOICE', { align: 'left' });
  doc.fontSize(10).font('Helvetica').fillColor('#444444');
  doc.text('Recharge Station Platform (SAC 9984 - Telecommunication Services)');
  doc.moveDown(0.5);

  const headerTop = doc.y;
  doc.fillColor('#000000').fontSize(10);
  doc.font('Helvetica-Bold').text('Billed To:', 45, headerTop);
  doc.font('Helvetica');
  doc.text(`${user.name} (User ID: ${user.id})`, 45, headerTop + 14);
  doc.text(`Email: ${user.email || 'N/A'}`, 45, headerTop + 28);

  doc.font('Helvetica-Bold').text('Invoice Details:', 330, headerTop);
  doc.font('Helvetica');
  doc.text(`Invoice No: ${invoiceRow.invoice_number}`, 330, headerTop + 14);
  doc.text(`Billing Month: ${invoiceRow.month}`, 330, headerTop + 28);
  doc.text(
    `Generated: ${new Date(invoiceRow.created_at).toISOString().slice(0, 10)}`,
    330,
    headerTop + 42
  );

  doc.moveDown(3);
  doc.moveTo(45, doc.y).lineTo(550, doc.y).strokeColor('#cccccc').stroke();
  doc.moveDown(0.8);

  // Transactions Table Header
  const colX = { date: 45, txn: 120, mobile: 265, op: 345, ref: 405, amt: 495 };
  const drawTableHeader = () => {
    const y = doc.y;
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#222222');
    doc.text('Date', colX.date, y);
    doc.text('Transaction ID', colX.txn, y);
    doc.text('Mobile', colX.mobile, y);
    doc.text('Operator', colX.op, y);
    doc.text('Op Ref ID', colX.ref, y);
    doc.text('Amount', colX.amt, y, { width: 55, align: 'right' });
    doc.moveDown(0.4);
    doc.moveTo(45, doc.y).lineTo(550, doc.y).strokeColor('#dddddd').stroke();
    doc.moveDown(0.4);
  };

  drawTableHeader();
  doc.font('Helvetica').fontSize(8.5).fillColor('#000000');

  if (txns.length === 0) {
    doc.text('No SUCCESS transactions recorded for this billing period.', 45, doc.y);
    doc.moveDown(1);
  } else {
    for (const txn of txns) {
      if (doc.y > 680) {
        doc.addPage();
        drawTableHeader();
        doc.font('Helvetica').fontSize(8.5).fillColor('#000000');
      }
      const rowY = doc.y;
      const dateStr = new Date(txn.created_at).toISOString().slice(0, 10);
      doc.text(dateStr, colX.date, rowY);
      doc.text(String(txn.txn_id), colX.txn, rowY, { width: 140 });
      doc.text(String(txn.mobile), colX.mobile, rowY);
      doc.text(String(txn.operator), colX.op, rowY);
      doc.text(String(txn.op_ref_id || '-'), colX.ref, rowY, { width: 85 });
      doc.text(`INR ${Number(txn.amount).toFixed(2)}`, colX.amt - 10, rowY, {
        width: 65,
        align: 'right',
      });
      doc.moveDown(0.6);
    }
  }

  doc.moveDown(0.8);
  doc.moveTo(45, doc.y).lineTo(550, doc.y).strokeColor('#cccccc').stroke();
  doc.moveDown(0.8);

  if (doc.y > 670) {
    doc.addPage();
  }

  // GST Summary Box
  const summaryXLabel = 340;
  const summaryXVal = 460;
  const addSummaryLine = (label, value, bold = false) => {
    const y = doc.y;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11 : 10);
    doc.text(label, summaryXLabel, y);
    doc.text(`INR ${Number(value).toFixed(2)}`, summaryXVal, y, {
      width: 90,
      align: 'right',
    });
    doc.moveDown(0.5);
  };

  addSummaryLine('Taxable Subtotal:', invoiceRow.subtotal);
  addSummaryLine('CGST (9%):', breakdown.cgst_amount);
  addSummaryLine('SGST (9%):', breakdown.sgst_amount);
  addSummaryLine('Total GST (18%):', invoiceRow.gst_amount);
  doc.moveTo(340, doc.y).lineTo(550, doc.y).strokeColor('#333333').stroke();
  doc.moveDown(0.4);
  addSummaryLine('Grand Total:', invoiceRow.total_amount, true);

  doc.moveDown(2);
  doc
    .font('Helvetica')
    .fontSize(8.5)
    .fillColor('#666666')
    .text(
      `This is a computer-generated GST invoice covering ${txns.length} successful transaction(s) for ${invoiceRow.month}.`,
      45,
      doc.y,
      { align: 'center', width: 505 }
    );

  doc.end();
}

module.exports = {
  MONTH_PATTERN,
  formatInvoiceRow,
  generateMonthlyInvoice,
  streamInvoicePdf,
};
