const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const pool = require('../config/db');
const { verifyToken, requireAdmin, requireModulePermission, requireKycApproved } = require('../middleware/auth');

const router = express.Router();

const VALID_ACCOUNT_TYPES = new Set(['CURRENT', 'SAVINGS']);
const QR_UPLOAD_DIR = path.resolve(__dirname, '../uploads/qr');
const MIME_TO_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

function formatCompanyBank(row) {
  const qrUrl = row.qr_image_url || row.qr_code_url || null;
  return {
    id: row.id,
    bank_name: row.bank_name,
    account_holder_name: row.account_holder_name,
    account_number: row.account_number,
    ifsc_code: row.ifsc_code,
    branch_name: row.branch_name,
    account_type: row.account_type || 'CURRENT',
    upi_id: row.upi_id,
    qr_code_url: qrUrl,
    qr_image_url: qrUrl,
    min_deposit: Number(row.min_deposit ?? 100),
    max_deposit: Number(row.max_deposit ?? 200000),
    is_active: Boolean(row.is_active),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function saveQrDataUrl(dataUrl) {
  const match = String(dataUrl || '').match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!match) {
    throw new Error('Invalid QR image format; expected PNG, JPG, WEBP, or GIF');
  }
  const mime = match[1].toLowerCase();
  const ext = MIME_TO_EXT[mime];
  if (!ext) {
    throw new Error('Unsupported QR image format; please upload PNG, JPG, WEBP, or GIF');
  }

  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length > 2 * 1024 * 1024) {
    throw new Error('QR image file must be under 2 MB');
  }

  fs.mkdirSync(QR_UPLOAD_DIR, { recursive: true });
  const filename = `qr-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(QR_UPLOAD_DIR, filename), buffer);
  return `/uploads/qr/${filename}`;
}

function parseBankPayload(body, existing = null) {
  const bankName =
    body?.bank_name !== undefined
      ? String(body.bank_name || '').trim().slice(0, 100)
      : existing?.bank_name || '';
  const accountHolderName =
    body?.account_holder_name !== undefined
      ? String(body.account_holder_name || '').trim().slice(0, 150)
      : existing?.account_holder_name || '';
  const accountNumber =
    body?.account_number !== undefined
      ? String(body.account_number || '').trim().slice(0, 50)
      : existing?.account_number || '';
  const ifscCode =
    body?.ifsc_code !== undefined
      ? String(body.ifsc_code || '').trim().toUpperCase().slice(0, 20)
      : existing?.ifsc_code || '';
  const branchName =
    body?.branch_name !== undefined
      ? String(body.branch_name || '').trim().slice(0, 100) || null
      : existing?.branch_name ?? null;
  const accountType =
    body?.account_type !== undefined
      ? String(body.account_type || 'CURRENT').trim().toUpperCase()
      : existing?.account_type || 'CURRENT';
  const upiId =
    body?.upi_id !== undefined
      ? String(body.upi_id || '').trim().slice(0, 100) || null
      : existing?.upi_id ?? null;
  const isActive =
    body?.is_active !== undefined ? Boolean(body.is_active) : existing ? Boolean(existing.is_active) : true;

  const rawMin =
    body?.min_deposit !== undefined ? Number(body.min_deposit) : Number(existing?.min_deposit ?? 100);
  const rawMax =
    body?.max_deposit !== undefined
      ? Number(body.max_deposit)
      : Number(existing?.max_deposit ?? 200000);
  const minDeposit = Number.isFinite(rawMin) && rawMin >= 0 ? Math.round(rawMin * 100) / 100 : 100;
  const maxDeposit = Number.isFinite(rawMax) && rawMax >= minDeposit ? Math.round(rawMax * 100) / 100 : 200000;

  let qrCodeUrl = existing?.qr_image_url ?? existing?.qr_code_url ?? null;
  if (typeof body?.qr_code_data_url === 'string' && body.qr_code_data_url.trim() !== '') {
    qrCodeUrl = saveQrDataUrl(body.qr_code_data_url.trim());
  } else if (body?.qr_image_url !== undefined) {
    qrCodeUrl = String(body.qr_image_url || '').trim().slice(0, 255) || null;
  } else if (body?.qr_code_url !== undefined) {
    qrCodeUrl = String(body.qr_code_url || '').trim().slice(0, 255) || null;
  }

  return {
    bankName,
    accountHolderName,
    accountNumber,
    ifscCode,
    branchName,
    accountType,
    upiId,
    qrCodeUrl,
    minDeposit,
    maxDeposit,
    isActive,
  };
}

router.get('/admin/banks', verifyToken, requireAdmin, requireModulePermission('wallet'), async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT * FROM company_banks ORDER BY is_active DESC, id DESC`
    );
    return res.status(200).json({
      status: 'OK',
      banks: rows.map(formatCompanyBank),
    });
  } catch (err) {
    console.error('Admin list company banks error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/admin/banks', verifyToken, requireAdmin, requireModulePermission('wallet'), async (req, res) => {
  let payload;
  try {
    payload = parseBankPayload(req.body);
  } catch (err) {
    return res.status(400).json({ status: 'ERROR', message: err.message });
  }

  if (
    !payload.bankName ||
    !payload.accountHolderName ||
    !payload.accountNumber ||
    !payload.ifscCode
  ) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'bank_name, account_holder_name, account_number, and ifsc_code are required',
    });
  }
  if (!VALID_ACCOUNT_TYPES.has(payload.accountType)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'account_type must be CURRENT or SAVINGS',
    });
  }

  try {
    const [result] = await pool.execute(
      `INSERT INTO company_banks
         (bank_name, account_holder_name, account_number, ifsc_code, branch_name, account_type, upi_id, qr_code_url, qr_image_url, min_deposit, max_deposit, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        payload.bankName,
        payload.accountHolderName,
        payload.accountNumber,
        payload.ifscCode,
        payload.branchName,
        payload.accountType,
        payload.upiId,
        payload.qrCodeUrl,
        payload.qrCodeUrl,
        payload.minDeposit,
        payload.maxDeposit,
        payload.isActive ? 1 : 0,
      ]
    );

    const [rows] = await pool.execute('SELECT * FROM company_banks WHERE id = ? LIMIT 1', [
      result.insertId,
    ]);
    return res.status(201).json({
      status: 'OK',
      bank: formatCompanyBank(rows[0]),
    });
  } catch (err) {
    console.error('Admin create company bank error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.put('/admin/banks/:id', verifyToken, requireAdmin, requireModulePermission('wallet'), async (req, res) => {
  const bankId = Number(req.params.id);
  if (!Number.isInteger(bankId) || bankId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid bank ID is required' });
  }

  try {
    const [existingRows] = await pool.execute('SELECT * FROM company_banks WHERE id = ? LIMIT 1', [
      bankId,
    ]);
    if (existingRows.length === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Bank account not found' });
    }

    let payload;
    try {
      payload = parseBankPayload(req.body, existingRows[0]);
    } catch (err) {
      return res.status(400).json({ status: 'ERROR', message: err.message });
    }

    if (
      !payload.bankName ||
      !payload.accountHolderName ||
      !payload.accountNumber ||
      !payload.ifscCode
    ) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'bank_name, account_holder_name, account_number, and ifsc_code cannot be empty',
      });
    }
    if (!VALID_ACCOUNT_TYPES.has(payload.accountType)) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'account_type must be CURRENT or SAVINGS',
      });
    }

    await pool.execute(
      `UPDATE company_banks
       SET bank_name = ?,
           account_holder_name = ?,
           account_number = ?,
           ifsc_code = ?,
           branch_name = ?,
           account_type = ?,
           upi_id = ?,
           qr_code_url = ?,
           qr_image_url = ?,
           min_deposit = ?,
           max_deposit = ?,
           is_active = ?
       WHERE id = ?`,
      [
        payload.bankName,
        payload.accountHolderName,
        payload.accountNumber,
        payload.ifscCode,
        payload.branchName,
        payload.accountType,
        payload.upiId,
        payload.qrCodeUrl,
        payload.qrCodeUrl,
        payload.minDeposit,
        payload.maxDeposit,
        payload.isActive ? 1 : 0,
        bankId,
      ]
    );

    const [rows] = await pool.execute('SELECT * FROM company_banks WHERE id = ? LIMIT 1', [
      bankId,
    ]);
    return res.status(200).json({
      status: 'OK',
      bank: formatCompanyBank(rows[0]),
    });
  } catch (err) {
    console.error('Admin update company bank error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.delete('/admin/banks/:id', verifyToken, requireAdmin, requireModulePermission('wallet'), async (req, res) => {
  const bankId = Number(req.params.id);
  if (!Number.isInteger(bankId) || bankId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid bank ID is required' });
  }

  try {
    const [result] = await pool.execute('DELETE FROM company_banks WHERE id = ?', [bankId]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Bank account not found' });
    }
    return res.status(200).json({
      status: 'OK',
      deleted_id: bankId,
    });
  } catch (err) {
    console.error('Admin delete company bank error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/admin/bank-ledger', verifyToken, requireAdmin, requireModulePermission('wallet'), async (req, res) => {
  const sourceFilter =
    typeof req.query.source === 'string' && req.query.source.trim() !== ''
      ? req.query.source.trim().toUpperCase()
      : 'ALL';
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  const fromDate = typeof req.query.from === 'string' ? req.query.from.trim() : '';
  const toDate = typeof req.query.to === 'string' ? req.query.to.trim() : '';
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  if ((fromDate && !DATE_RE.test(fromDate)) || (toDate && !DATE_RE.test(toDate))) {
    return res.status(400).json({ status: 'ERROR', message: 'from and to must be YYYY-MM-DD' });
  }

  try {
    const [fundRows, vanRows, vendorRows] = await Promise.all([
      pool
        .execute(
          `SELECT fr.id, fr.amount, fr.payment_mode, fr.utr_number, fr.admin_remark, fr.approved_by,
                  COALESCE(fr.approved_at, fr.created_at) AS entry_time,
                  u.name AS user_name, cb.bank_name, cb.account_number
           FROM fund_requests fr
           LEFT JOIN users u ON u.id = fr.user_id
           LEFT JOIN company_banks cb ON cb.id = fr.bank_id
           WHERE fr.status = 'APPROVED'
             ${fromDate ? 'AND COALESCE(fr.approved_at, fr.created_at) >= ?' : ''}
             ${toDate ? 'AND COALESCE(fr.approved_at, fr.created_at) < DATE_ADD(?, INTERVAL 1 DAY)' : ''}
           ORDER BY entry_time DESC LIMIT 200`,
          [...(fromDate ? [`${fromDate} 00:00:00`] : []), ...(toDate ? [`${toDate} 00:00:00`] : [])]
        )
        .then(([r]) => r)
        .catch(() => []),
      pool
        .execute(
          `SELECT vt.id, vt.van_number, vt.utr, vt.mode, vt.amount, vt.sender_name, vt.created_at AS entry_time,
                  u.name AS user_name
           FROM van_transactions vt
           LEFT JOIN users u ON u.id = vt.user_id
           WHERE vt.status = 'CREDITED'
             ${fromDate ? 'AND vt.created_at >= ?' : ''}
             ${toDate ? 'AND vt.created_at < DATE_ADD(?, INTERVAL 1 DAY)' : ''}
           ORDER BY vt.created_at DESC LIMIT 200`,
          [...(fromDate ? [`${fromDate} 00:00:00`] : []), ...(toDate ? [`${toDate} 00:00:00`] : [])]
        )
        .then(([r]) => r)
        .catch(() => []),
      pool
        .execute(
          `SELECT vtx.id, vtx.txn_type, vtx.amount, vtx.opening_bal, vtx.closing_bal, vtx.utr_ref, vtx.remark,
                  vtx.created_at AS entry_time, v.name AS vendor_name
           FROM vendor_transactions vtx
           LEFT JOIN vendors v ON v.id = vtx.vendor_id
           WHERE vtx.txn_type IN ('ADD_PAYMENT', 'PULL_PAYMENT', 'ADD_CREDIT', 'SETTLE_CREDIT')
             ${fromDate ? 'AND vtx.created_at >= ?' : ''}
             ${toDate ? 'AND vtx.created_at < DATE_ADD(?, INTERVAL 1 DAY)' : ''}
           ORDER BY vtx.created_at DESC LIMIT 200`,
          [...(fromDate ? [`${fromDate} 00:00:00`] : []), ...(toDate ? [`${toDate} 00:00:00`] : [])]
        )
        .then(([r]) => r)
        .catch(() => []),
    ]);

    const combined = [
      ...fundRows.map((r) => ({
        uid: `FR-${r.id}`,
        source: 'FUND_REQUEST',
        txn_type: r.payment_mode || 'BANK_TRANSFER',
        direction: 'INFLOW',
        party: r.user_name || 'Retailer',
        bank_or_account: r.bank_name
          ? `${r.bank_name}${r.account_number ? ` (${String(r.account_number).slice(-4)})` : ''}`
          : 'Company Bank',
        utr_ref: r.utr_number || '-',
        amount: Number(r.amount || 0),
        remark: r.admin_remark || (r.approved_by ? `Approved by ${r.approved_by}` : 'Manual Fund Request'),
        entry_time: r.entry_time,
      })),
      ...vanRows.map((r) => ({
        uid: `VAN-${r.id}`,
        source: 'VAN_CREDIT',
        txn_type: r.mode || 'IMPS',
        direction: 'INFLOW',
        party: r.user_name || r.sender_name || 'Retailer',
        bank_or_account: `VAN ${r.van_number}`,
        utr_ref: r.utr || '-',
        amount: Number(r.amount || 0),
        remark: r.sender_name ? `Auto-Load from ${r.sender_name}` : 'VAN Auto-Load',
        entry_time: r.entry_time,
      })),
      ...vendorRows.map((r) => ({
        uid: `VTX-${r.id}`,
        source: 'VENDOR_SETTLEMENT',
        txn_type: r.txn_type,
        direction: r.txn_type === 'PULL_PAYMENT' ? 'INFLOW' : 'OUTFLOW',
        party: r.vendor_name || 'Vendor',
        bank_or_account: r.vendor_name || 'Vendor Ledger',
        utr_ref: r.utr_ref || '-',
        amount: Number(r.amount || 0),
        remark: r.remark || r.txn_type,
        entry_time: r.entry_time,
      })),
    ];

    const filtered = combined
      .filter((item) => sourceFilter === 'ALL' || item.source === sourceFilter)
      .filter((item) => {
        if (!search) return true;
        return (
          String(item.party || '').toLowerCase().includes(search) ||
          String(item.bank_or_account || '').toLowerCase().includes(search) ||
          String(item.utr_ref || '').toLowerCase().includes(search) ||
          String(item.remark || '').toLowerCase().includes(search)
        );
      })
      .sort((a, b) => new Date(b.entry_time).getTime() - new Date(a.entry_time).getTime());

    const round2 = (v) => Math.round(Number(v || 0) * 100) / 100;
    return res.status(200).json({
      status: 'OK',
      summary: {
        totalFundApproved: round2(fundRows.reduce((s, r) => s + Number(r.amount || 0), 0)),
        totalVanCredited: round2(vanRows.reduce((s, r) => s + Number(r.amount || 0), 0)),
        totalVendorSettlements: round2(
          vendorRows
            .filter((r) => r.txn_type === 'ADD_PAYMENT' || r.txn_type === 'SETTLE_CREDIT')
            .reduce((s, r) => s + Number(r.amount || 0), 0)
        ),
        entryCount: filtered.length,
      },
      entries: filtered.slice(0, 300),
    });
  } catch (err) {
    console.error('Admin bank ledger error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/retailer/banks', verifyToken, requireKycApproved, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT * FROM company_banks WHERE is_active = 1 ORDER BY id ASC`
    );
    return res.status(200).json({
      status: 'OK',
      banks: rows.map(formatCompanyBank),
    });
  } catch (err) {
    console.error('Retailer list company banks error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

module.exports = router;
