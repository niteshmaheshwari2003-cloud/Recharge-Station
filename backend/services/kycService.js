const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const pool = require('../config/db');

const KYC_UPLOAD_DIR = path.resolve(__dirname, '../uploads/kyc');
const MAX_KYC_FILE_BYTES = 5 * 1024 * 1024; // 5MB
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'application/pdf',
]);
const ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.pdf']);
const VALID_ENTITY_TYPES = new Set([
  'Proprietorship',
  'Partnership',
  'Pvt Ltd',
  'Individual',
]);
const VALID_KYC_STATUSES = new Set(['PENDING', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED']);

function normalizeKycStatusUpper(value, fallback = 'PENDING') {
  const s = String(value || fallback).trim().toUpperCase();
  return VALID_KYC_STATUSES.has(s) ? s : fallback;
}

const KYC_DOCUMENT_FIELDS = {
  aadhaar_front: 'aadhaar_front_path',
  aadhaar_back: 'aadhaar_back_path',
  pan_card: 'pan_card_path',
  gst_certificate: 'gst_certificate_path',
  cancelled_cheque: 'cancelled_cheque_path',
};

let kycSchemaPromise = null;

function ensureKycUploadDir() {
  if (!fs.existsSync(KYC_UPLOAD_DIR)) {
    fs.mkdirSync(KYC_UPLOAD_DIR, { recursive: true });
  }
}

async function ensureKycSchema() {
  if (kycSchemaPromise) {
    return kycSchemaPromise;
  }

  kycSchemaPromise = (async () => {
    try {
      ensureKycUploadDir();
      const [statusCol] = await pool.query("SHOW COLUMNS FROM users LIKE 'kyc_status'");
      if (statusCol.length === 0) {
        await pool.query(
          "ALTER TABLE users ADD COLUMN kyc_status VARCHAR(20) NOT NULL DEFAULT 'PENDING' AFTER is_active"
        );
      } else if (!String(statusCol[0].Type || '').toLowerCase().includes('varchar') || String(statusCol[0].Default || '') !== 'PENDING') {
        await pool.query(
          "ALTER TABLE users MODIFY COLUMN kyc_status VARCHAR(20) NOT NULL DEFAULT 'PENDING'"
        );
      }

      const [acctStatusCol] = await pool.query("SHOW COLUMNS FROM users LIKE 'status'");
      if (acctStatusCol.length === 0) {
        await pool.query(
          "ALTER TABLE users ADD COLUMN status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE' AFTER is_active"
        );
      }

      const [apiKeyCol] = await pool.query("SHOW COLUMNS FROM users LIKE 'api_key'");
      if (apiKeyCol.length > 0 && String(apiKeyCol[0].Null || '').toUpperCase() === 'NO') {
        await pool.query(
          'ALTER TABLE users MODIFY COLUMN api_key VARCHAR(128) NULL DEFAULT NULL'
        );
      }

      const [reasonCol] = await pool.query("SHOW COLUMNS FROM users LIKE 'kyc_rejection_reason'");
      if (reasonCol.length === 0) {
        await pool.query(
          'ALTER TABLE users ADD COLUMN kyc_rejection_reason VARCHAR(500) NULL AFTER kyc_status'
        );
      }

      await pool.query(
        "UPDATE users SET kyc_status = UPPER(TRIM(kyc_status)) WHERE kyc_status IS NOT NULL AND kyc_status <> UPPER(TRIM(kyc_status))"
      );

      await pool.query(`
        CREATE TABLE IF NOT EXISTS partner_kyc (
          id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
          user_id BIGINT UNSIGNED NOT NULL UNIQUE,
          business_name VARCHAR(200) NOT NULL,
          entity_type ENUM('Proprietorship', 'Partnership', 'Pvt Ltd', 'Individual') NOT NULL DEFAULT 'Proprietorship',
          aadhaar_number VARCHAR(20) NOT NULL,
          aadhaar_front_path VARCHAR(255) NOT NULL,
          aadhaar_back_path VARCHAR(255) NOT NULL,
          pan_number VARCHAR(20) NOT NULL,
          pan_card_path VARCHAR(255) NOT NULL,
          gst_number VARCHAR(30) NULL,
          gst_certificate_path VARCHAR(255) NULL,
          cancelled_cheque_path VARCHAR(255) NULL,
          status VARCHAR(20) NOT NULL DEFAULT 'SUBMITTED',
          rejection_reason VARCHAR(500) NULL,
          reviewed_by BIGINT UNSIGNED NULL,
          reviewed_at DATETIME NULL,
          submitted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_partner_kyc_status (status),
          CONSTRAINT fk_partner_kyc_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
          CONSTRAINT fk_partner_kyc_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      const [pkStatusCol] = await pool.query("SHOW COLUMNS FROM partner_kyc LIKE 'status'");
      if (pkStatusCol.length > 0 && !String(pkStatusCol[0].Type || '').toLowerCase().includes('varchar')) {
        await pool.query(
          "ALTER TABLE partner_kyc MODIFY COLUMN status VARCHAR(20) NOT NULL DEFAULT 'SUBMITTED'"
        );
      }
      await pool.query(
        "UPDATE partner_kyc SET status = UPPER(TRIM(status)) WHERE status IS NOT NULL AND status <> UPPER(TRIM(status))"
      );
    } catch (err) {
      kycSchemaPromise = null;
      throw err;
    }
  })();

  return kycSchemaPromise;
}

const kycStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    try {
      ensureKycUploadDir();
      cb(null, KYC_UPLOAD_DIR);
    } catch (err) {
      cb(err);
    }
  },
  filename: (req, file, cb) => {
    const ext = path.extname(String(file.originalname || '')).toLowerCase();
    const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '.bin';
    const userId = Number(req.user?.id) || 0;
    const field = String(file.fieldname || 'doc').replace(/[^a-z0-9_]/gi, '');
    const rand = crypto.randomBytes(6).toString('hex');
    cb(null, `kyc_${userId}_${field}_${Date.now()}_${rand}${safeExt}`);
  },
});

const kycUploadMiddleware = multer({
  storage: kycStorage,
  limits: {
    fileSize: MAX_KYC_FILE_BYTES,
    files: 5,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(String(file.originalname || '')).toLowerCase();
    const mime = String(file.mimetype || '').toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext) || !ALLOWED_MIME_TYPES.has(mime)) {
      const err = new Error('Only JPG, PNG, and PDF files are allowed');
      err.code = 'INVALID_FILE_TYPE';
      return cb(err);
    }
    return cb(null, true);
  },
}).fields([
  { name: 'aadhaar_front', maxCount: 1 },
  { name: 'aadhaar_back', maxCount: 1 },
  { name: 'pan_card', maxCount: 1 },
  { name: 'gst_certificate', maxCount: 1 },
  { name: 'cancelled_cheque', maxCount: 1 },
]);

function removeUploadedFiles(filesByField) {
  if (!filesByField || typeof filesByField !== 'object') return;
  for (const fileList of Object.values(filesByField)) {
    if (!Array.isArray(fileList)) continue;
    for (const file of fileList) {
      if (file?.path && fs.existsSync(file.path)) {
        try {
          fs.unlinkSync(file.path);
        } catch (_) {
          // Ignore cleanup errors
        }
      }
    }
  }
}

function resolveStoredDocAbsolutePath(storedFileName) {
  if (!storedFileName || typeof storedFileName !== 'string') return null;
  const safeBaseName = path.basename(storedFileName.trim());
  if (!safeBaseName || safeBaseName === '.' || safeBaseName === '..') return null;
  const resolved = path.resolve(KYC_UPLOAD_DIR, safeBaseName);
  if (!resolved.startsWith(KYC_UPLOAD_DIR + path.sep) && resolved !== KYC_UPLOAD_DIR) {
    return null;
  }
  return resolved;
}

function buildDocumentEndpoints(row) {
  if (!row || !row.user_id) return {};
  const userId = row.user_id;
  return {
    aadhaar_front: row.aadhaar_front_path ? `/api/kyc/documents/${userId}/aadhaar_front` : null,
    aadhaar_back: row.aadhaar_back_path ? `/api/kyc/documents/${userId}/aadhaar_back` : null,
    pan_card: row.pan_card_path ? `/api/kyc/documents/${userId}/pan_card` : null,
    gst_certificate: row.gst_certificate_path ? `/api/kyc/documents/${userId}/gst_certificate` : null,
    cancelled_cheque: row.cancelled_cheque_path ? `/api/kyc/documents/${userId}/cancelled_cheque` : null,
  };
}

function formatKycRecord(row) {
  if (!row) return null;
  return {
    id: row.id,
    user_id: row.user_id,
    user_name: row.user_name || undefined,
    user_email: row.user_email || undefined,
    user_phone: row.user_phone || undefined,
    company_name: row.user_company_name || row.business_name || undefined,
    business_name: row.business_name,
    entity_type: row.entity_type,
    aadhaar_number: row.aadhaar_number,
    pan_number: row.pan_number,
    gst_number: row.gst_number || null,
    status: normalizeKycStatusUpper(row.status, 'SUBMITTED'),
    rejection_reason: row.rejection_reason || null,
    reviewed_by: row.reviewed_by || null,
    reviewed_by_name: row.reviewed_by_name || null,
    reviewed_at: row.reviewed_at || null,
    submitted_at: row.submitted_at || null,
    created_at: row.created_at || null,
    updated_at: row.updated_at || null,
    documents: buildDocumentEndpoints(row),
  };
}

async function getKycStatusForUser(userId) {
  await ensureKycSchema();
  const [userRows] = await pool.execute(
    'SELECT id, name, email, role, status, is_active, kyc_status, kyc_rejection_reason, api_key FROM users WHERE id = ? LIMIT 1',
    [userId]
  );
  if (userRows.length === 0) return null;

  const [kycRows] = await pool.execute(
    `SELECT pk.*, r.name AS reviewed_by_name
     FROM partner_kyc pk
     LEFT JOIN users r ON r.id = pk.reviewed_by
     WHERE pk.user_id = ?
     LIMIT 1`,
    [userId]
  );

  const user = userRows[0];
  return {
    kyc_status: normalizeKycStatusUpper(user.kyc_status, 'PENDING'),
    account_status: user.status || (user.is_active ? 'ACTIVE' : 'PAUSED'),
    is_active: Boolean(user.is_active),
    api_key: user.api_key || null,
    kyc_rejection_reason: user.kyc_rejection_reason || null,
    kyc: kycRows.length > 0 ? formatKycRecord(kycRows[0]) : null,
  };
}

async function submitPartnerKyc(userId, payload, filesByField) {
  await ensureKycSchema();

  const businessName = String(payload.business_name || '').trim();
  const entityType = String(payload.entity_type || '').trim();
  const rawAadhaar = String(payload.aadhaar_number || '').replace(/[\s-]/g, '').trim();
  const panNumber = String(payload.pan_number || '').trim().toUpperCase();
  const gstNumber = String(payload.gst_number || '').trim().toUpperCase();

  if (!businessName) {
    return { ok: false, statusCode: 400, message: 'Business / Company Name is required' };
  }
  if (!VALID_ENTITY_TYPES.has(entityType)) {
    return {
      ok: false,
      statusCode: 400,
      message: 'Entity Type must be Proprietorship, Partnership, Pvt Ltd, or Individual',
    };
  }
  if (!/^\d{12}$/.test(rawAadhaar)) {
    return {
      ok: false,
      statusCode: 400,
      message: 'Valid 12-digit Aadhaar Number is required',
    };
  }
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(panNumber)) {
    return {
      ok: false,
      statusCode: 400,
      message: 'Valid 10-character PAN Number (e.g. ABCDE1234F) is required',
    };
  }
  if ((entityType === 'Partnership' || entityType === 'Pvt Ltd') && !gstNumber) {
    return {
      ok: false,
      statusCode: 400,
      message: `GST Number is required for ${entityType} entities`,
    };
  }
  if (gstNumber && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(gstNumber)) {
    return {
      ok: false,
      statusCode: 400,
      message: 'GST Number must be a valid 15-character GSTIN (e.g. 22ABCDE1234F1Z5)',
    };
  }

  const [existingRows] = await pool.execute(
    'SELECT * FROM partner_kyc WHERE user_id = ? LIMIT 1',
    [userId]
  );
  const existing = existingRows[0] || null;

  const aadhaarFrontPath =
    filesByField?.aadhaar_front?.[0]?.filename || existing?.aadhaar_front_path || null;
  const aadhaarBackPath =
    filesByField?.aadhaar_back?.[0]?.filename || existing?.aadhaar_back_path || null;
  const panCardPath =
    filesByField?.pan_card?.[0]?.filename || existing?.pan_card_path || null;
  const gstCertificatePath =
    filesByField?.gst_certificate?.[0]?.filename || existing?.gst_certificate_path || null;
  const cancelledChequePath =
    filesByField?.cancelled_cheque?.[0]?.filename || existing?.cancelled_cheque_path || null;

  if (!aadhaarFrontPath || !aadhaarBackPath) {
    return {
      ok: false,
      statusCode: 400,
      message: 'Both Aadhaar Front and Aadhaar Back documents are required',
    };
  }
  if (!panCardPath) {
    return {
      ok: false,
      statusCode: 400,
      message: 'PAN Card document is required',
    };
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    if (existing) {
      await conn.execute(
        `UPDATE partner_kyc
         SET business_name = ?,
             entity_type = ?,
             aadhaar_number = ?,
             aadhaar_front_path = ?,
             aadhaar_back_path = ?,
             pan_number = ?,
             pan_card_path = ?,
             gst_number = ?,
             gst_certificate_path = ?,
             cancelled_cheque_path = ?,
             status = 'SUBMITTED',
             rejection_reason = NULL,
             reviewed_by = NULL,
             reviewed_at = NULL,
             submitted_at = NOW()
         WHERE user_id = ?`,
        [
          businessName,
          entityType,
          rawAadhaar,
          aadhaarFrontPath,
          aadhaarBackPath,
          panNumber,
          panCardPath,
          gstNumber || null,
          gstCertificatePath,
          cancelledChequePath,
          userId,
        ]
      );
    } else {
      await conn.execute(
        `INSERT INTO partner_kyc
         (user_id, business_name, entity_type, aadhaar_number, aadhaar_front_path, aadhaar_back_path,
          pan_number, pan_card_path, gst_number, gst_certificate_path, cancelled_cheque_path,
          status, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SUBMITTED', NOW())`,
        [
          userId,
          businessName,
          entityType,
          rawAadhaar,
          aadhaarFrontPath,
          aadhaarBackPath,
          panNumber,
          panCardPath,
          gstNumber || null,
          gstCertificatePath,
          cancelledChequePath,
        ]
      );
    }

    await conn.execute(
      `UPDATE users
       SET kyc_status = 'SUBMITTED',
           kyc_rejection_reason = NULL,
           company_name = COALESCE(NULLIF(company_name, ''), ?)
       WHERE id = ?`,
      [businessName, userId]
    );

    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  const updated = await getKycStatusForUser(userId);
  return { ok: true, data: updated };
}

async function getPendingKycCount() {
  await ensureKycSchema();
  const [rows] = await pool.query(
    `SELECT COUNT(*) AS cnt
     FROM users u
     LEFT JOIN partner_kyc pk ON pk.user_id = u.id
     WHERE (u.role <> 'ADMIN' OR pk.id IS NOT NULL)
       AND (
         UPPER(COALESCE(NULLIF(TRIM(pk.status), ''), NULLIF(TRIM(u.kyc_status), ''), 'pending')) IN ('SUBMITTED', 'UNDER_REVIEW')
         OR (
           UPPER(COALESCE(NULLIF(TRIM(pk.status), ''), NULLIF(TRIM(u.kyc_status), ''), 'pending')) = 'PENDING'
           AND pk.id IS NOT NULL
           AND (
             NULLIF(TRIM(COALESCE(pk.aadhaar_front_path, '')), '') IS NOT NULL
             OR NULLIF(TRIM(COALESCE(pk.aadhaar_back_path, '')), '') IS NOT NULL
             OR NULLIF(TRIM(COALESCE(pk.pan_card_path, '')), '') IS NOT NULL
           )
         )
       )`
  );
  return Number(rows[0]?.cnt || 0);
}

async function listAdminKycRequests(statusFilter) {
  await ensureKycSchema();
  const normalizedStatus =
    typeof statusFilter === 'string' && statusFilter.trim() !== ''
      ? statusFilter.trim().toUpperCase()
      : null;

  const effectiveStatusExpr =
    "UPPER(COALESCE(NULLIF(TRIM(pk.status), ''), NULLIF(TRIM(u.kyc_status), ''), 'PENDING'))";
  const hasUploadedDocsExpr = `(
    pk.id IS NOT NULL AND (
      NULLIF(TRIM(COALESCE(pk.aadhaar_front_path, '')), '') IS NOT NULL
      OR NULLIF(TRIM(COALESCE(pk.aadhaar_back_path, '')), '') IS NOT NULL
      OR NULLIF(TRIM(COALESCE(pk.pan_card_path, '')), '') IS NOT NULL
    )
  )`;
  const isReviewPendingExpr = `(
    ${effectiveStatusExpr} IN ('SUBMITTED', 'UNDER_REVIEW')
    OR (${effectiveStatusExpr} = 'PENDING' AND ${hasUploadedDocsExpr})
  )`;

  let whereSql = `WHERE (u.role <> 'ADMIN' OR pk.id IS NOT NULL) AND COALESCE(u.is_deleted, 0) = 0`;
  const params = [];

  if (normalizedStatus === 'SUBMITTED' || normalizedStatus === 'UNDER_REVIEW') {
    whereSql += ` AND ${isReviewPendingExpr}`;
  } else if (normalizedStatus === 'PENDING') {
    whereSql += ` AND ${effectiveStatusExpr} = 'PENDING' AND NOT ${hasUploadedDocsExpr}`;
  } else if (normalizedStatus && normalizedStatus !== 'ALL' && VALID_KYC_STATUSES.has(normalizedStatus)) {
    whereSql += ` AND ${effectiveStatusExpr} = ?`;
    params.push(normalizedStatus);
  } else {
    whereSql += ` AND (${isReviewPendingExpr} OR ${effectiveStatusExpr} IN ('APPROVED', 'REJECTED'))`;
  }

  const [rows] = await pool.query(
    `SELECT pk.*,
            COALESCE(pk.user_id, u.id) AS user_id,
            u.id AS u_id,
            COALESCE(u.name, pk.business_name) AS user_name,
            u.email AS user_email,
            u.phone AS user_phone,
            u.company_name AS user_company_name,
            u.kyc_status AS user_kyc_status,
            u.kyc_rejection_reason AS user_rejection_reason,
            ${effectiveStatusExpr} AS effective_status,
            r.name AS reviewed_by_name
     FROM users u
     LEFT JOIN partner_kyc pk ON pk.user_id = u.id
     LEFT JOIN users r ON r.id = pk.reviewed_by
     ${whereSql}
     ORDER BY
       CASE
         WHEN ${isReviewPendingExpr} THEN 1
         WHEN ${effectiveStatusExpr} = 'REJECTED' THEN 2
         WHEN ${effectiveStatusExpr} = 'APPROVED' THEN 3
         ELSE 4
       END,
       COALESCE(pk.submitted_at, pk.updated_at, pk.created_at, u.updated_at, u.created_at) DESC,
       COALESCE(pk.id, u.id) DESC`,
    params
  );

  const requests = rows.map((row) => {
    if (row.id) {
      const formatted = formatKycRecord(row);
      return {
        ...formatted,
        status: normalizeKycStatusUpper(row.effective_status || formatted.status, 'SUBMITTED'),
      };
    }
    return {
      id: null,
      user_id: row.u_id,
      user_name: row.user_name,
      user_email: row.user_email,
      user_phone: row.user_phone,
      company_name: row.user_company_name || null,
      business_name: row.user_company_name || row.user_name,
      entity_type: null,
      aadhaar_number: null,
      pan_number: null,
      gst_number: null,
      status: normalizeKycStatusUpper(row.effective_status || row.user_kyc_status, 'PENDING'),
      rejection_reason: row.user_rejection_reason || null,
      reviewed_by: null,
      reviewed_by_name: null,
      reviewed_at: null,
      submitted_at: null,
      documents: {},
    };
  });

  const [countRows] = await pool.query(
    `SELECT
       SUM(CASE WHEN ${isReviewPendingExpr} THEN 1 ELSE 0 END) AS submitted_count,
       SUM(CASE WHEN ${effectiveStatusExpr} = 'APPROVED' THEN 1 ELSE 0 END) AS approved_count,
       SUM(CASE WHEN ${effectiveStatusExpr} = 'REJECTED' THEN 1 ELSE 0 END) AS rejected_count,
       SUM(CASE WHEN ${effectiveStatusExpr} = 'PENDING' AND NOT ${hasUploadedDocsExpr} THEN 1 ELSE 0 END) AS pending_count
     FROM users u
     LEFT JOIN partner_kyc pk ON pk.user_id = u.id
     WHERE (u.role <> 'ADMIN' OR pk.id IS NOT NULL) AND COALESCE(u.is_deleted, 0) = 0`
  );

  return {
    requests,
    counts: {
      submitted: Number(countRows[0]?.submitted_count || 0),
      approved: Number(countRows[0]?.approved_count || 0),
      rejected: Number(countRows[0]?.rejected_count || 0),
      pending: Number(countRows[0]?.pending_count || 0),
    },
  };
}

async function reviewKycRequest({ targetId, adminUserId, status, rejectionReason }) {
  await ensureKycSchema();
  const normalizedStatus = String(status || '').trim().toUpperCase();
  if (normalizedStatus !== 'APPROVED' && normalizedStatus !== 'REJECTED') {
    return {
      ok: false,
      statusCode: 400,
      message: 'Review status must be either APPROVED or REJECTED',
    };
  }

  const trimmedReason = String(rejectionReason || '').trim();
  if (normalizedStatus === 'REJECTED' && !trimmedReason) {
    return {
      ok: false,
      statusCode: 400,
      message: 'Rejection reason is required when rejecting a KYC request',
    };
  }

  const conn = await pool.getConnection();
  let partnerUserId = null;
  try {
    await conn.beginTransaction();

    const [kycRows] = await conn.execute(
      'SELECT * FROM partner_kyc WHERE id = ? OR user_id = ? LIMIT 1 FOR UPDATE',
      [targetId, targetId]
    );

    let kycRow = kycRows[0] || null;
    if (kycRow) {
      partnerUserId = Number(kycRow.user_id);
    } else {
      partnerUserId = Number(targetId);
    }

    const [userRows] = await conn.execute(
      'SELECT id, role, api_key, status, is_active FROM users WHERE id = ? AND COALESCE(is_deleted, 0) = 0 LIMIT 1 FOR UPDATE',
      [partnerUserId]
    );
    if (userRows.length === 0) {
      await conn.rollback();
      return {
        ok: false,
        statusCode: 404,
        message: 'Partner account or KYC submission not found',
      };
    }

    const userRow = userRows[0];
    const savedReason = normalizedStatus === 'REJECTED' ? trimmedReason : null;

    if (kycRow) {
      await conn.execute(
        `UPDATE partner_kyc
         SET status = ?,
             rejection_reason = ?,
             reviewed_by = ?,
             reviewed_at = NOW()
         WHERE id = ?`,
        [normalizedStatus, savedReason, adminUserId, kycRow.id]
      );
    }

    if (normalizedStatus === 'APPROVED') {
      const existingApiKey =
        typeof userRow.api_key === 'string' && userRow.api_key.trim() !== ''
          ? userRow.api_key.trim()
          : null;
      const generatedApiKey = existingApiKey || `rk_${crypto.randomBytes(24).toString('hex')}`;

      await conn.execute(
        `UPDATE users
         SET kyc_status = 'APPROVED',
             kyc_rejection_reason = NULL,
             status = 'ACTIVE',
             is_active = 1,
             api_key = ?
         WHERE id = ?`,
        [generatedApiKey, partnerUserId]
      );

      // Keep api_credentials key aligned if row already exists (without force-enabling unless Admin chooses)
      await conn
        .execute(
          `UPDATE api_credentials
           SET api_key = COALESCE(NULLIF(TRIM(api_key), ''), ?)
           WHERE user_id = ?`,
          [generatedApiKey, partnerUserId]
        )
        .catch(() => {});
    } else {
      await conn.execute(
        `UPDATE users
         SET kyc_status = 'REJECTED',
             kyc_rejection_reason = ?,
             status = 'PENDING_KYC',
             is_active = 0
         WHERE id = ?`,
        [savedReason, partnerUserId]
      );
    }

    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  const updated = await getKycStatusForUser(partnerUserId);
  return { ok: true, data: updated };
}

async function getKycDocumentForDownload(userId, docField) {
  await ensureKycSchema();
  const column = KYC_DOCUMENT_FIELDS[docField];
  if (!column) return null;

  const [rows] = await pool.execute(
    `SELECT ${column} AS file_name FROM partner_kyc WHERE user_id = ? LIMIT 1`,
    [userId]
  );
  if (rows.length === 0 || !rows[0].file_name) return null;

  const filePath = resolveStoredDocAbsolutePath(rows[0].file_name);
  if (!filePath || !fs.existsSync(filePath)) return null;

  return {
    filePath,
    fileName: path.basename(filePath),
  };
}

module.exports = {
  KYC_UPLOAD_DIR,
  MAX_KYC_FILE_BYTES,
  KYC_DOCUMENT_FIELDS,
  ensureKycSchema,
  kycUploadMiddleware,
  removeUploadedFiles,
  getKycStatusForUser,
  submitPartnerKyc,
  getPendingKycCount,
  listAdminKycRequests,
  reviewKycRequest,
  getKycDocumentForDownload,
};
