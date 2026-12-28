const express = require('express');
const { verifyToken, requireKycApproved } = require('../middleware/auth');
const { fetchBrowsePlans, fetchRofferPlans } = require('../services/planService');

const router = express.Router();

router.get('/plans/browse', verifyToken, requireKycApproved, async (req, res) => {
  const operator = typeof req.query.operator === 'string' ? req.query.operator.trim() : '';
  const circle = typeof req.query.circle === 'string' ? req.query.circle.trim() : 'ALL';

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

router.get('/plans/roffer', verifyToken, requireKycApproved, async (req, res) => {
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

module.exports = router;
