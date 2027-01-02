const express = require('express');
const multer = require('multer');
const { verifyToken, requireAdmin, requirePermission } = require('../middleware/auth');
const { emitToRoom, emitAdminNavCounts } = require('../services/socketService');
const {
  kycUploadMiddleware,
  removeUploadedFiles,
  getKycStatusForUser,
  submitPartnerKyc,
  listAdminKycRequests,
  reviewKycRequest,
  getKycDocumentForDownload,
} = require('../services/kycService');

const router = express.Router();

function runKycUpload(req, res, next) {
  kycUploadMiddleware(req, res, (err) => {
    if (!err) return next();

    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({
          status: 'ERROR',
          message: 'Each KYC file must be 5 MB or smaller',
        });
      }
      return res.status(400).json({
        status: 'ERROR',
        message: err.message || 'Invalid file upload request',
      });
    }

    return res.status(400).json({
      status: 'ERROR',
      message: err.message || 'Only JPG, PNG, and PDF files are allowed',
    });
  });
}

// Partner: view own KYC status & latest submission details
router.get('/kyc/status', verifyToken, async (req, res) => {
  try {
    const result = await getKycStatusForUser(req.user.id);
    if (!result) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'User account not found',
      });
    }

    return res.status(200).json({
      status: 'OK',
      ...result,
    });
  } catch (err) {
    console.error('Get KYC status error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Failed to load KYC status',
    });
  }
});

// Partner: submit or re-submit KYC verification documents
router.post('/kyc/submit', verifyToken, runKycUpload, async (req, res) => {
  if (req.user.role === 'ADMIN') {
    removeUploadedFiles(req.files);
    return res.status(400).json({
      status: 'ERROR',
      message: 'Admin accounts do not require Partner KYC submission',
    });
  }

  try {
    const outcome = await submitPartnerKyc(req.user.id, req.body || {}, req.files || {});
    if (!outcome.ok) {
      removeUploadedFiles(req.files);
      return res.status(outcome.statusCode || 400).json({
        status: 'ERROR',
        message: outcome.message,
      });
    }

    emitToRoom('admin', 'kyc:updated', {
      user_id: req.user.id,
      kyc_status: outcome.data?.kyc_status || 'submitted',
    }).catch(() => {});
    emitAdminNavCounts().catch(() => {});

    return res.status(200).json({
      status: 'OK',
      message: 'KYC documents submitted successfully and are under review.',
      ...outcome.data,
    });
  } catch (err) {
    removeUploadedFiles(req.files);
    console.error('Submit KYC error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Failed to submit KYC documents',
    });
  }
});

// Partner (owner) or Admin: view/download a stored KYC document securely
router.get('/kyc/documents/:userId/:docField', verifyToken, async (req, res) => {
  const targetUserId = Number(req.params.userId);
  const docField = String(req.params.docField || '').trim();

  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Invalid user id',
    });
  }

  const isOwner = Number(req.user.id) === targetUserId;
  const isAdmin = req.user.role === 'ADMIN';
  if (!isOwner && !isAdmin) {
    return res.status(403).json({
      status: 'FORBIDDEN',
      message: 'Access denied to this KYC document',
    });
  }

  try {
    const doc = await getKycDocumentForDownload(targetUserId, docField);
    if (!doc) {
      return res.status(404).json({
        status: 'NOT_FOUND',
        message: 'KYC document not found',
      });
    }

    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    res.setHeader('Content-Disposition', `${disposition}; filename="${doc.fileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.sendFile(doc.filePath);
  } catch (err) {
    console.error('Serve KYC document error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Failed to load KYC document',
    });
  }
});

// Admin: list Partner KYC requests
router.get('/admin/kyc', verifyToken, requireAdmin, requirePermission('users', 'view'), async (req, res) => {
  try {
    const data = await listAdminKycRequests(req.query.status);
    return res.status(200).json({
      status: 'OK',
      ...data,
    });
  } catch (err) {
    console.error('Admin list KYC error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Failed to load KYC requests',
    });
  }
});

// Admin: approve or reject a Partner KYC submission
router.post('/admin/kyc/:id/review', verifyToken, requireAdmin, requirePermission('users', 'edit'), async (req, res) => {
  const targetId = Number(req.params.id);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Invalid KYC or user id',
    });
  }

  let requestedStatus = String(req.body?.status || '').trim().toUpperCase();
  if (!requestedStatus && req.body?.action) {
    const act = String(req.body.action).trim().toUpperCase();
    if (act === 'APPROVE') requestedStatus = 'APPROVED';
    if (act === 'REJECT') requestedStatus = 'REJECTED';
  }
  const rejectionReason =
    req.body?.rejection_reason ?? req.body?.reason ?? '';

  try {
    const outcome = await reviewKycRequest({
      targetId,
      adminUserId: req.user.id,
      status: requestedStatus,
      rejectionReason,
    });

    if (!outcome.ok) {
      return res.status(outcome.statusCode || 400).json({
        status: 'ERROR',
        message: outcome.message,
      });
    }

    const updatedUserId = outcome.data?.kyc?.user_id || targetId;
    emitToRoom('admin', 'kyc:updated', {
      user_id: updatedUserId,
      kyc_status: requestedStatus,
    }).catch(() => {});
    if (updatedUserId) {
      emitToRoom(`retailer:${updatedUserId}`, 'kyc:updated', {
        user_id: updatedUserId,
        kyc_status: requestedStatus,
      }).catch(() => {});
    }
    emitAdminNavCounts().catch(() => {});

    return res.status(200).json({
      status: 'OK',
      message:
        requestedStatus === 'APPROVED'
          ? 'Partner KYC approved successfully.'
          : 'Partner KYC rejected.',
      ...outcome.data,
    });
  } catch (err) {
    console.error('Admin review KYC error:', err);
    return res.status(500).json({
      status: 'ERROR',
      message: 'Failed to update KYC status',
    });
  }
});

module.exports = router;
