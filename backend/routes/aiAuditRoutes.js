const express = require('express');
const pool = require('../config/db');
const { verifyToken, requireAdmin, requirePermission } = require('../middleware/auth');
const {
  runSqlAuditChecks,
  generateAuditBriefing,
  answerAuditQuestion,
} = require('../services/aiAuditService');

const router = express.Router();
router.use(verifyToken, requireAdmin, requirePermission('reports', 'view'));

router.get('/alerts', async (req, res) => {
  const range = String(req.query.range || 'today').trim().toLowerCase();
  try {
    const snapshot = await runSqlAuditChecks(range);
    const { text: briefing, ai_mode } = await generateAuditBriefing(snapshot);

    return res.status(200).json({
      status: 'OK',
      read_only: true,
      range: snapshot.range,
      stats: snapshot.stats,
      platformMetrics: snapshot.platformMetrics,
      briefing,
      ai_mode,
      alerts: snapshot.alerts,
    });
  } catch (err) {
    console.error('AI Audit alerts error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/alerts/:alertKey/review', async (req, res) => {
  const alertKey = decodeURIComponent(String(req.params.alertKey || '')).trim().slice(0, 160);
  const alertType = String(req.body?.alert_type || 'GENERAL').trim().slice(0, 64);
  const rawSeverity = String(req.body?.severity || 'MEDIUM').trim().toUpperCase();
  const severity = ['HIGH', 'MEDIUM', 'LOW'].includes(rawSeverity) ? rawSeverity : 'MEDIUM';
  const note =
    typeof req.body?.note === 'string' && req.body.note.trim() !== ''
      ? req.body.note.trim().slice(0, 255)
      : 'Reviewed by Admin';

  if (!alertKey) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid alertKey is required' });
  }

  try {
    await pool.execute(
      `INSERT INTO ai_audit_reviews (alert_key, alert_type, severity, reviewed_by, reviewed_note, reviewed_at)
       VALUES (?, ?, ?, ?, ?, NOW())
       ON DUPLICATE KEY UPDATE
         reviewed_by = VALUES(reviewed_by),
         reviewed_note = VALUES(reviewed_note),
         reviewed_at = NOW()`,
      [alertKey, alertType, severity, req.user.id, note]
    );

    return res.status(200).json({
      status: 'OK',
      alert_key: alertKey,
      reviewed: true,
      reviewed_note: note,
    });
  } catch (err) {
    console.error('Mark alert reviewed error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.delete('/alerts/:alertKey/review', async (req, res) => {
  const alertKey = decodeURIComponent(String(req.params.alertKey || '')).trim().slice(0, 160);
  if (!alertKey) {
    return res.status(400).json({ status: 'ERROR', message: 'Valid alertKey is required' });
  }

  try {
    await pool.execute('DELETE FROM ai_audit_reviews WHERE alert_key = ?', [alertKey]);
    return res.status(200).json({
      status: 'OK',
      alert_key: alertKey,
      reviewed: false,
    });
  } catch (err) {
    console.error('Unmark alert review error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

router.post('/ask', async (req, res) => {
  const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
  const range = String(req.body?.range || 'today').trim().toLowerCase();

  if (!question) {
    return res.status(400).json({
      status: 'ERROR',
      message: 'Please enter a question for the AI Audit Assistant.',
    });
  }

  try {
    const snapshot = await runSqlAuditChecks(range);
    const { answer, ai_mode } = await answerAuditQuestion(question, snapshot);

    return res.status(200).json({
      status: 'OK',
      read_only: true,
      range: snapshot.range,
      question,
      answer,
      ai_mode,
      stats: snapshot.stats,
    });
  } catch (err) {
    console.error('AI Audit ask error:', err);
    return res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  }
});

module.exports = router;
