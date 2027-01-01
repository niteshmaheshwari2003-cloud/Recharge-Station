const express = require('express');
const multer = require('multer');
const { verifyToken, requireAdmin, requireKycApproved } = require('../middleware/auth');
const {
  getOperatorPlans,
  fetchBrowsePlans,
  fetchRofferPlans,
  listAdminPlans,
  createAdminPlan,
  updateAdminPlan,
  deleteAdminPlan,
  bulkUpsertPlansFromCsv,
} = require('../services/planService');

const router = express.Router();
const adminRouter = express.Router();

const csvUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

function parseQueryCircle(rawCircle) {
  if (typeof rawCircle !== 'string') return 'ALL';
  let cleaned = rawCircle.trim();
  if (!cleaned) return 'ALL';
  if (cleaned.includes('%')) {
    try {
      cleaned = decodeURIComponent(cleaned).trim();
    } catch {
      // Keep original decoded string from Express if already decoded with literal '%'
    }
  }
  return cleaned || 'ALL';
}

/**
 * Self-hosted Plans endpoint (mounted at /api/v1/plans and /api/plans):
 * GET /?operator=JIO&circle=MP+%26+CG
 * Serves from Redis cache and falls back to MySQL operator_plans.
 */
router.get('/', verifyToken, async (req, res) => {
  const operator = typeof req.query.operator === 'string' ? req.query.operator.trim() : 'ALL';
  const circle = parseQueryCircle(req.query.circle);

  try {
    const data = await getOperatorPlans({ operator, circle });
    return res.status(200).json({
      status: 'OK',
      ...data,
    });
  } catch (err) {
    console.error('Get plans error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Failed to load operator plans' });
  }
});

router.get('/browse', verifyToken, requireKycApproved, async (req, res) => {
  const operator = typeof req.query.operator === 'string' ? req.query.operator.trim() : '';
  const circle = parseQueryCircle(req.query.circle);

  if (!operator) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'operator query parameter is required',
    });
  }

  try {
    const data = await fetchBrowsePlans({ operator, circle });
    return res.status(200).json({
      status: 'OK',
      ...data,
    });
  } catch (err) {
    console.error('Browse plans error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.get('/roffer', verifyToken, requireKycApproved, async (req, res) => {
  const mobile = typeof req.query.mobile === 'string' ? req.query.mobile.trim() : '';
  const operator = typeof req.query.operator === 'string' ? req.query.operator.trim() : '';

  if (!mobile || !operator) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'mobile and operator query parameters are required for R-Offer',
    });
  }

  try {
    const data = await fetchRofferPlans({ mobile, operator });
    return res.status(200).json({
      status: 'OK',
      ...data,
    });
  } catch (err) {
    console.error('R-Offer plans error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

// =========================================================================
// ADMIN CRUD & BULK CSV PLAN MANAGEMENT (mounted at /api/v1/admin/plans)
// =========================================================================

adminRouter.get('/', verifyToken, requireAdmin, async (req, res) => {
  try {
    const plans = await listAdminPlans({
      operator: typeof req.query.operator === 'string' ? req.query.operator : '',
      circle: typeof req.query.circle === 'string' ? parseQueryCircle(req.query.circle) : '',
      category: typeof req.query.category === 'string' ? req.query.category : '',
      isActive: req.query.is_active,
      search: typeof req.query.search === 'string' ? req.query.search : '',
    });
    return res.status(200).json({
      status: 'OK',
      total: plans.length,
      plans,
    });
  } catch (err) {
    console.error('Admin list plans error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Failed to load plans' });
  }
});

adminRouter.post('/', verifyToken, requireAdmin, async (req, res) => {
  try {
    const plan = await createAdminPlan(req.body || {});
    return res.status(201).json({
      status: 'OK',
      message: 'Plan saved successfully',
      plan,
    });
  } catch (err) {
    console.error('Admin create plan error:', err);
    return res.status(400).json({ status: 'ERROR', message: err.message || 'Invalid plan data' });
  }
});

adminRouter.put('/:id', verifyToken, requireAdmin, async (req, res) => {
  const planId = Number(req.params.id);
  if (!Number.isInteger(planId) || planId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Invalid plan ID' });
  }

  try {
    const plan = await updateAdminPlan(planId, req.body || {});
    if (!plan) {
      return res.status(404).json({ status: 'ERROR', message: 'Plan not found' });
    }
    return res.status(200).json({
      status: 'OK',
      message: 'Plan updated successfully',
      plan,
    });
  } catch (err) {
    console.error('Admin update plan error:', err);
    return res.status(400).json({ status: 'ERROR', message: err.message || 'Failed to update plan' });
  }
});

adminRouter.delete('/:id', verifyToken, requireAdmin, async (req, res) => {
  const planId = Number(req.params.id);
  if (!Number.isInteger(planId) || planId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Invalid plan ID' });
  }

  try {
    const deleted = await deleteAdminPlan(planId);
    if (!deleted) {
      return res.status(404).json({ status: 'ERROR', message: 'Plan not found' });
    }
    return res.status(200).json({
      status: 'OK',
      message: 'Plan deleted successfully',
    });
  } catch (err) {
    console.error('Admin delete plan error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Failed to delete plan' });
  }
});

async function handleBulkCsvUpload(req, res) {
  try {
    let csvText = '';
    if (req.file && req.file.buffer) {
      csvText = req.file.buffer.toString('utf8');
    } else if (typeof req.body?.csv === 'string') {
      csvText = req.body.csv;
    } else if (typeof req.body === 'string') {
      csvText = req.body;
    }

    if (!csvText.trim()) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'Upload a CSV file (field: file) or provide { "csv": "..." } in request body.',
      });
    }

    const summary = await bulkUpsertPlansFromCsv(csvText);
    return res.status(200).json({
      status: 'OK',
      message: `Processed ${summary.processedCount} plan row(s).`,
      ...summary,
    });
  } catch (err) {
    console.error('Admin bulk CSV plans upload error:', err);
    return res.status(400).json({
      status: 'ERROR',
      message: err.message || 'Bulk CSV upload failed',
    });
  }
}

adminRouter.post(
  '/upload-csv',
  verifyToken,
  requireAdmin,
  csvUpload.single('file'),
  handleBulkCsvUpload
);

adminRouter.post(
  '/bulk-csv',
  verifyToken,
  requireAdmin,
  csvUpload.single('file'),
  handleBulkCsvUpload
);

router.adminRouter = adminRouter;

module.exports = router;
