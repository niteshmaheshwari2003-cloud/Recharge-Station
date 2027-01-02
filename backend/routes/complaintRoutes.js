const express = require('express');
const pool = require('../config/db');
const { verifyToken, requireAdmin, requirePermission, requireKycApproved } = require('../middleware/auth');
const { checkVendorTransactionStatus } = require('../services/statusCheckService');
const { autoResolvePendingComplaints } = require('../services/settlement');
const { scheduleVendorComplaintForward } = require('../services/vendorComplaintService');
const { emitAdminNavCounts } = require('../services/socketService');

const router = express.Router();

const VALID_COMPLAINT_STATUSES = new Set(['PENDING', 'OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED', 'REJECTED']);
const ACTIVE_COMPLAINT_STATUSES = ['OPEN', 'PENDING', 'IN_PROGRESS'];
const VALID_RESOLVE_STATUSES = new Set(['RESOLVED', 'REJECTED']);
const VALID_SOURCES = new Set(['MANUAL', 'AUTO']);
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const ACTIVE_COMPLAINT_CONFLICT_MSG =
  'A complaint is already active/pending for this transaction. You can raise a new complaint only after the existing one is resolved.';

async function findTransactionByIdentifier(rawIdentifier) {
  const cleanId = String(rawIdentifier || '').trim();
  if (!cleanId) return null;
  const numericId = Number(cleanId);
  const isNumeric = Number.isInteger(numericId) && numericId > 0;

  const [rows] = await pool.execute(
    isNumeric
      ? `SELECT id, txn_id, user_id, vendor_id, mobile, status, amount, operator,
                our_txn_id, vendor_txn_id, op_ref_id, op_txn_id, created_at
         FROM transactions
         WHERE id = ? OR txn_id = ? OR our_txn_id = ?
         LIMIT 1`
      : `SELECT id, txn_id, user_id, vendor_id, mobile, status, amount, operator,
                our_txn_id, vendor_txn_id, op_ref_id, op_txn_id, created_at
         FROM transactions
         WHERE txn_id = ? OR our_txn_id = ?
         LIMIT 1`,
    isNumeric ? [numericId, cleanId, cleanId] : [cleanId, cleanId]
  );
  return rows[0] || null;
}

async function createGuardedComplaint(txn, { reason, raisedBy, source }) {
  if (String(txn.status || '').toUpperCase() !== 'SUCCESS') {
    return {
      ok: false,
      statusCode: 400,
      payload: {
        status: 'ERROR',
        message: 'Complaints can only be raised for SUCCESS transactions.',
      },
    };
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [lockedTxns] = await conn.execute(
      `SELECT id, txn_id, user_id, vendor_id, mobile, status, amount, operator,
              our_txn_id, vendor_txn_id, op_ref_id, op_txn_id
       FROM transactions
       WHERE id = ?
       LIMIT 1
       FOR UPDATE`,
      [txn.id]
    );
    const lockedTxn = lockedTxns[0];
    if (!lockedTxn || String(lockedTxn.status || '').toUpperCase() !== 'SUCCESS') {
      await conn.rollback();
      return {
        ok: false,
        statusCode: 400,
        payload: {
          status: 'ERROR',
          message: 'Complaints can only be raised for SUCCESS transactions.',
        },
      };
    }

    const [existingActive] = await conn.execute(
      `SELECT id, status
       FROM complaints
       WHERE transaction_id = ?
         AND status IN ('OPEN', 'PENDING', 'IN_PROGRESS')
       LIMIT 1
       FOR UPDATE`,
      [lockedTxn.id]
    );

    if (existingActive.length > 0) {
      await conn.rollback();
      return {
        ok: false,
        statusCode: 409,
        payload: {
          status: 'CONFLICT',
          message: ACTIVE_COMPLAINT_CONFLICT_MSG,
          active_complaint: {
            id: existingActive[0].id,
            status: existingActive[0].status,
          },
        },
      };
    }

    // Fallback check on txn_id in case legacy rows lacked transaction_id
    const [legacyActive] = await conn.execute(
      `SELECT id, status
       FROM complaints
       WHERE txn_id = ?
         AND status IN ('OPEN', 'PENDING', 'IN_PROGRESS')
       LIMIT 1
       FOR UPDATE`,
      [lockedTxn.txn_id]
    );

    if (legacyActive.length > 0) {
      await conn.rollback();
      return {
        ok: false,
        statusCode: 409,
        payload: {
          status: 'CONFLICT',
          message: ACTIVE_COMPLAINT_CONFLICT_MSG,
          active_complaint: {
            id: legacyActive[0].id,
            status: legacyActive[0].status,
          },
        },
      };
    }

    const [insertResult] = await conn.execute(
      `INSERT INTO complaints
         (transaction_id, txn_id, user_id, customer_no, reason, raised_by, source, vendor_id, vendor_complaint_status, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'MANUAL_PENDING', 'PENDING', NOW())`,
      [
        lockedTxn.id,
        lockedTxn.txn_id,
        lockedTxn.user_id,
        lockedTxn.mobile,
        reason,
        raisedBy,
        source,
        lockedTxn.vendor_id || null,
      ]
    );

    await conn.commit();
    scheduleVendorComplaintForward(insertResult.insertId, lockedTxn, reason);

    const createdRow = await fetchJoinedComplaintById(insertResult.insertId);
    return {
      ok: true,
      complaint: formatComplaint(createdRow),
    };
  } catch (err) {
    try {
      await conn.rollback();
    } catch (_) {
      // Ignore rollback errors
    }
    throw err;
  } finally {
    conn.release();
  }
}

async function fetchJoinedComplaintById(complaintId) {
  const [rows] = await pool.execute(
    `SELECT c.*, u.name AS user_name, u.email AS user_email,
            v.name AS vendor_name,
            t.id AS rec_id, t.created_at AS rc_date, t.status AS rc_status,
            t.amount, t.operator, t.op_ref_id, t.op_txn_id
     FROM complaints c
     LEFT JOIN users u ON u.id = c.user_id
     LEFT JOIN transactions t ON (t.id = c.transaction_id OR t.txn_id = c.txn_id)
     LEFT JOIN vendors v ON v.id = COALESCE(c.vendor_id, t.vendor_id)
     WHERE c.id = ?
     LIMIT 1`,
    [complaintId]
  );
  return rows[0] || null;
}

function formatComplaint(row) {
  const derivedSource =
    row.source && String(row.source).trim() !== ''
      ? String(row.source).trim().toUpperCase()
      : row.raised_by === 'ADMIN'
      ? 'MANUAL'
      : 'AUTO';

  return {
    id: row.id,
    transaction_id: row.transaction_id ?? row.rec_id ?? null,
    rec_id: row.rec_id !== undefined ? row.rec_id : row.transaction_id ?? undefined,
    txn_id: row.txn_id,
    user_id: row.user_id,
    user_name: row.user_name || undefined,
    user_email: row.user_email !== undefined ? row.user_email : undefined,
    customer_no: row.customer_no,
    reason: row.reason,
    raised_by: row.raised_by || 'RETAILER',
    source: derivedSource,
    vendor_id: row.vendor_id || null,
    vendor_name: row.vendor_name || undefined,
    vendor_complaint_status: row.vendor_complaint_status || 'MANUAL_PENDING',
    vendor_complaint_ref: row.vendor_complaint_ref || null,
    vendor_complaint_response: row.vendor_complaint_response || null,
    status: row.status,
    admin_remark: row.admin_remark,
    rc_date: row.rc_date,
    rc_status: row.rc_status,
    amount: row.amount !== undefined && row.amount !== null ? Number(row.amount) : undefined,
    operator: row.operator,
    op_ref_id: row.op_ref_id,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

router.post('/complaints', verifyToken, requireKycApproved, async (req, res) => {
  const rawInput =
    req.body?.txn_id ?? req.body?.our_txn_id ?? req.body?.recharge_id ?? '';
  const rawIdentifier =
    typeof rawInput === 'string' || typeof rawInput === 'number'
      ? String(rawInput).trim()
      : '';
  const reason =
    typeof req.body?.reason === 'string' && req.body.reason.trim() !== ''
      ? req.body.reason.trim().slice(0, 500)
      : null;

  if (!rawIdentifier) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'txn_id is required',
    });
  }

  try {
    const txn = await findTransactionByIdentifier(rawIdentifier);
    if (!txn) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: `Transaction ${rawIdentifier} not found`,
      });
    }

    if (req.user.role !== 'ADMIN' && txn.user_id !== req.user.id) {
      return res.status(403).json({
        status: 'FORBIDDEN',
        message: 'You can only raise complaints for your own transactions',
      });
    }

    const raisedBy = req.user.role === 'ADMIN' ? 'ADMIN' : 'RETAILER';
    const complaintSource = req.user.role === 'ADMIN' ? 'MANUAL' : 'AUTO';
    const result = await createGuardedComplaint(txn, {
      reason,
      raisedBy,
      source: complaintSource,
    });

    if (!result.ok) {
      return res.status(result.statusCode).json(result.payload);
    }

    emitAdminNavCounts();

    return res.status(201).json({
      status: 'OK',
      complaint: result.complaint,
    });
  } catch (err) {
    console.error('Create complaint error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.get('/complaints/status-by-txn/:txnId', verifyToken, requireKycApproved, async (req, res) => {
  const rawIdentifier = String(req.params.txnId || '').trim();
  if (!rawIdentifier) {
    return res.status(400).json({ status: 'ERROR', message: 'Transaction identifier is required' });
  }

  try {
    const txn = await findTransactionByIdentifier(rawIdentifier);
    if (!txn) {
      return res.status(404).json({ status: 'NOT_FOUND', message: 'Transaction not found' });
    }
    if (req.user.role !== 'ADMIN' && txn.user_id !== req.user.id) {
      return res.status(403).json({ status: 'FORBIDDEN', message: 'Forbidden' });
    }

    const [[activeRows], [latestRows]] = await Promise.all([
      pool.execute(
        `SELECT id, status, source, raised_by, reason, created_at
         FROM complaints
         WHERE (transaction_id = ? OR txn_id = ?)
           AND status IN ('OPEN', 'PENDING', 'IN_PROGRESS')
         ORDER BY id DESC
         LIMIT 1`,
        [txn.id, txn.txn_id]
      ),
      pool.execute(
        `SELECT id, status, source, raised_by, reason, admin_remark, created_at, updated_at
         FROM complaints
         WHERE (transaction_id = ? OR txn_id = ?)
         ORDER BY id DESC
         LIMIT 1`,
        [txn.id, txn.txn_id]
      ),
    ]);

    return res.status(200).json({
      status: 'OK',
      transaction_id: txn.id,
      txn_id: txn.txn_id,
      active_complaint: activeRows[0] || null,
      latest_complaint: latestRows[0] || null,
    });
  } catch (err) {
    console.error('Complaint status-by-txn error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/complaints', verifyToken, requireKycApproved, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT c.*, t.id AS rec_id, t.created_at AS rc_date, t.status AS rc_status, t.amount, t.operator, t.op_ref_id
       FROM complaints c
       LEFT JOIN transactions t ON (t.id = c.transaction_id OR t.txn_id = c.txn_id)
       WHERE c.user_id = ?
       ORDER BY c.created_at DESC, c.id DESC`,
      [req.user.id]
    );

    return res.status(200).json({
      status: 'OK',
      complaints: rows.map(formatComplaint),
    });
  } catch (err) {
    console.error('List user complaints error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.get('/admin/complaints/pending-count', verifyToken, requireAdmin, requirePermission('complaints', 'view'), async (req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT COUNT(*) AS pending_count FROM complaints WHERE status IN ('PENDING', 'OPEN', 'IN_PROGRESS')"
    );
    return res.status(200).json({
      status: 'OK',
      pending_count: Number(rows[0]?.pending_count || 0),
    });
  } catch (err) {
    console.error('Pending complaints count error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.get('/admin/complaints', verifyToken, requireAdmin, requirePermission('complaints', 'view'), async (req, res) => {
  const statusFilter =
    typeof req.query.status === 'string' && req.query.status.trim() !== ''
      ? req.query.status.trim().toUpperCase()
      : null;

  if (statusFilter && statusFilter !== 'ALL' && !VALID_COMPLAINT_STATUSES.has(statusFilter)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Invalid complaint status filter',
    });
  }

  const sourceFilter =
    typeof req.query.source === 'string' && req.query.source.trim() !== ''
      ? req.query.source.trim().toUpperCase()
      : null;

  if (sourceFilter && sourceFilter !== 'ALL' && !VALID_SOURCES.has(sourceFilter)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Invalid complaint source filter',
    });
  }

  const txnId = typeof req.query.txn_id === 'string' ? req.query.txn_id.trim() : '';
  const customerNo =
    typeof req.query.customer_no === 'string' ? req.query.customer_no.trim() : '';
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const rawFrom = req.query.date_from ?? req.query.from ?? '';
  const rawTo = req.query.date_to ?? req.query.to ?? '';
  const dateFrom = typeof rawFrom === 'string' ? rawFrom.trim() : '';
  const dateTo = typeof rawTo === 'string' ? rawTo.trim() : '';

  if ((dateFrom && !DATE_PATTERN.test(dateFrom)) || (dateTo && !DATE_PATTERN.test(dateTo))) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'date_from and date_to must use YYYY-MM-DD format',
    });
  }

  const conditions = [];
  const params = [];

  if (statusFilter && statusFilter !== 'ALL') {
    if (statusFilter === 'OPEN') {
      conditions.push("c.status IN ('PENDING', 'OPEN', 'IN_PROGRESS')");
    } else {
      conditions.push('c.status = ?');
      params.push(statusFilter);
    }
  }
  if (sourceFilter && sourceFilter !== 'ALL') {
    if (sourceFilter === 'MANUAL') {
      conditions.push("(UPPER(COALESCE(c.source, '')) = 'MANUAL' OR UPPER(COALESCE(c.raised_by, '')) = 'ADMIN')");
    } else {
      conditions.push("(UPPER(COALESCE(c.source, 'AUTO')) = 'AUTO' AND UPPER(COALESCE(c.raised_by, 'RETAILER')) <> 'ADMIN')");
    }
  }
  if (txnId) {
    conditions.push('c.txn_id LIKE ?');
    params.push(`%${txnId}%`);
  }
  if (customerNo) {
    conditions.push('c.customer_no LIKE ?');
    params.push(`%${customerNo}%`);
  }
  if (search) {
    conditions.push("(c.txn_id LIKE ? OR c.customer_no LIKE ? OR COALESCE(u.name, '') LIKE ? OR COALESCE(c.reason, '') LIKE ?)");
    params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
  }
  if (dateFrom) {
    conditions.push('c.created_at >= ?');
    params.push(`${dateFrom} 00:00:00`);
  }
  if (dateTo) {
    conditions.push('c.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(`${dateTo} 00:00:00`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  try {
    const [rows] = await pool.execute(
      `SELECT c.*, u.name AS user_name, u.email AS user_email,
              v.name AS vendor_name,
              t.id AS rec_id, t.created_at AS rc_date, t.status AS rc_status,
              t.amount, t.operator, t.op_ref_id, t.op_txn_id
       FROM complaints c
       LEFT JOIN users u ON u.id = c.user_id
       LEFT JOIN transactions t ON (t.id = c.transaction_id OR t.txn_id = c.txn_id)
       LEFT JOIN vendors v ON v.id = COALESCE(c.vendor_id, t.vendor_id)
       ${whereClause}
       ORDER BY c.created_at DESC, c.id DESC
       LIMIT 200`,
      params
    );

    return res.status(200).json({
      status: 'OK',
      complaints: rows.map(formatComplaint),
    });
  } catch (err) {
    console.error('Admin list complaints error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.post('/admin/complaints', verifyToken, requireAdmin, requirePermission('complaints', 'add'), async (req, res) => {
  const rawIdentifier =
    typeof req.body?.txn_id === 'string' || typeof req.body?.txn_id === 'number'
      ? String(req.body.txn_id).trim()
      : '';
  const reason =
    typeof req.body?.reason === 'string' && req.body.reason.trim() !== ''
      ? req.body.reason.trim().slice(0, 500)
      : null;

  if (!rawIdentifier) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'txn_id (or RecId / OurTxnId) is required',
    });
  }

  try {
    const txn = await findTransactionByIdentifier(rawIdentifier);
    if (!txn) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: `Transaction "${rawIdentifier}" not found`,
      });
    }

    const result = await createGuardedComplaint(txn, {
      reason,
      raisedBy: 'ADMIN',
      source: 'MANUAL',
    });

    if (!result.ok) {
      return res.status(result.statusCode).json(result.payload);
    }

    emitAdminNavCounts();

    return res.status(201).json({
      status: 'OK',
      complaint: result.complaint,
      auto_check: null,
    });
  } catch (err) {
    console.error('Admin manual complaint create error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.put('/admin/complaints/:id', verifyToken, requireAdmin, requirePermission('complaints', 'edit'), async (req, res) => {
  const complaintId = Number(req.params.id);
  const nextStatus =
    typeof req.body?.status === 'string' ? req.body.status.trim().toUpperCase() : '';
  const adminRemark =
    typeof req.body?.admin_remark === 'string' && req.body.admin_remark.trim() !== ''
      ? req.body.admin_remark.trim().slice(0, 500)
      : null;

  if (!Number.isInteger(complaintId) || complaintId <= 0 || !VALID_RESOLVE_STATUSES.has(nextStatus)) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid complaint ID and status (RESOLVED or REJECTED) are required',
    });
  }

  try {
    const [result] = await pool.execute(
      `UPDATE complaints
       SET status = ?, admin_remark = ?
       WHERE id = ?`,
      [nextStatus, adminRemark, complaintId]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Complaint not found',
      });
    }

    const updatedRow = await fetchJoinedComplaintById(complaintId);

    emitAdminNavCounts();

    return res.status(200).json({
      status: 'OK',
      complaint: formatComplaint(updatedRow),
    });
  } catch (err) {
    console.error('Update complaint error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.post('/admin/complaints/:id/auto-check', verifyToken, requireAdmin, requirePermission('complaints', 'edit'), async (req, res) => {
  const complaintId = Number(req.params.id);
  if (!Number.isInteger(complaintId) || complaintId <= 0) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid complaint ID is required',
    });
  }

  try {
    const [rows] = await pool.execute(
      `SELECT c.id AS complaint_id, c.status AS complaint_status, c.txn_id,
              t.id, t.vendor_id, t.status AS txn_status, t.our_txn_id, t.vendor_txn_id,
              t.op_ref_id, t.op_txn_id
       FROM complaints c
       JOIN transactions t ON t.txn_id = c.txn_id
       WHERE c.id = ?
       LIMIT 1`,
      [complaintId]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Complaint not found',
      });
    }

    const row = rows[0];
    if (row.complaint_status !== 'PENDING') {
      return res.status(400).json({
        status: 'ERROR',
        message: `Complaint is already ${row.complaint_status}`,
      });
    }

    let outcome;
    if (row.txn_status === 'SUCCESS' || row.txn_status === 'FAILED') {
      const resolved = await autoResolvePendingComplaints(
        row.txn_id,
        row.txn_status,
        row.op_txn_id || row.op_ref_id,
        'auto'
      );
      outcome = {
        status: row.txn_status,
        op_txn_id: row.op_txn_id || row.op_ref_id || null,
        settled: false,
        resolved_complaints: resolved,
      };
    } else {
      try {
        outcome = await checkVendorTransactionStatus(row, { source: 'auto' });
      } catch (err) {
        outcome = {
          status: 'PENDING',
          raw_message: err.message,
          settled: false,
          resolved_complaints: 0,
        };
      }
    }

    const updatedRow = await fetchJoinedComplaintById(complaintId);
    emitAdminNavCounts();
    return res.status(200).json({
      status: 'OK',
      outcome,
      complaint: formatComplaint(updatedRow),
    });
  } catch (err) {
    console.error('Complaint auto-check error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

router.put('/admin/complaints/:id/reject', verifyToken, requireAdmin, requirePermission('complaints', 'edit'), async (req, res) => {
  const complaintId = Number(req.params.id);
  const adminRemark =
    typeof req.body?.admin_remark === 'string' ? req.body.admin_remark.trim().slice(0, 500) : '';

  if (!Number.isInteger(complaintId) || complaintId <= 0 || !adminRemark) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Valid complaint ID and mandatory admin_remark are required',
    });
  }

  try {
    const [result] = await pool.execute(
      `UPDATE complaints
       SET status = 'REJECTED', admin_remark = ?
       WHERE id = ?`,
      [adminRemark, complaintId]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Complaint not found',
      });
    }

    const updatedRow = await fetchJoinedComplaintById(complaintId);
    emitAdminNavCounts();
    return res.status(200).json({
      status: 'OK',
      complaint: formatComplaint(updatedRow),
    });
  } catch (err) {
    console.error('Reject complaint error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Internal server error',
    });
  }
});

module.exports = router;
