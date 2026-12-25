import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import { formatDateTime, formatINR, getApiErrorMessage } from '../utils/formatters';

const RANGE_OPTIONS = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: 'Last 7 Days' },
  { id: '30d', label: 'Last 30 Days' },
];

const SEVERITY_BADGES = {
  HIGH: 'bg-rose-100 text-rose-800 border-rose-300',
  MEDIUM: 'bg-amber-100 text-amber-800 border-amber-300',
  LOW: 'bg-sky-100 text-sky-800 border-sky-300',
};

const QUICK_QUESTIONS = [
  'What needs immediate attention today?',
  'Which vendor has the highest failure rate?',
  'List any wallet ledger mismatches or missing refunds',
  'Are there any stuck pending transactions or duplicate UTRs?',
];

export default function AdminAiAuditSection({
  onInspectTxn,
  onHighRiskCountChange,
  onDataUpdated,
  onBanner,
}) {
  const [range, setRange] = useState('today');
  const [showReviewed, setShowReviewed] = useState(false);
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [auditData, setAuditData] = useState({
    briefing: '',
    ai_mode: 'rule_engine',
    stats: {
      total_alerts: 0,
      open_alerts: 0,
      reviewed_alerts: 0,
      high_risk_open: 0,
      medium_risk_open: 0,
      low_risk_open: 0,
    },
    platformMetrics: {
      total_txns: 0,
      success_volume: 0,
      failure_rate_percent: 0,
    },
    alerts: [],
  });
  const [reviewingKey, setReviewingKey] = useState('');

  // Q&A Chat state
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [chatHistory, setChatHistory] = useState([]);

  const fetchAudit = useCallback(
    async (targetRange = range, silent = false) => {
      if (!silent) setLoading(true);
      try {
        const { data } = await client.get('/admin/ai-audit/alerts', {
          params: { range: targetRange },
        });
        setAuditData(data);
        onHighRiskCountChange?.(Number(data.stats?.high_risk_open || 0));
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load AI Audit') });
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [range, onHighRiskCountChange, onBanner]
  );

  useEffect(() => {
    fetchAudit(range, false);
  }, [range, fetchAudit]);

  async function handleToggleReview(alert) {
    setReviewingKey(alert.alert_key);
    onBanner?.({ type: '', text: '' });
    try {
      if (alert.reviewed) {
        await client.delete(`/admin/ai-audit/alerts/${encodeURIComponent(alert.alert_key)}/review`);
        onBanner?.({ type: 'success', text: `Re-opened alert ${alert.reference_id}.` });
      } else {
        await client.post(`/admin/ai-audit/alerts/${encodeURIComponent(alert.alert_key)}/review`, {
          alert_type: alert.alert_type,
          severity: alert.severity,
          note: 'Marked reviewed from AI Audit Console',
        });
        onBanner?.({ type: 'success', text: `Marked alert ${alert.reference_id} as Reviewed.` });
      }
      await fetchAudit(range, true);
      onDataUpdated?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to update alert status') });
    } finally {
      setReviewingKey('');
    }
  }

  async function handleAsk(customPrompt = null) {
    const qText = (customPrompt !== null ? customPrompt : question).trim();
    if (!qText) return;
    if (customPrompt === null) setQuestion('');
    setAsking(true);

    const userMsg = { id: `u-${Date.now()}`, role: 'user', text: qText };
    setChatHistory((prev) => [...prev, userMsg]);

    try {
      const { data } = await client.post('/admin/ai-audit/ask', {
        question: qText,
        range,
      });
      setChatHistory((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: data.answer,
          mode: data.ai_mode,
        },
      ]);
    } catch (err) {
      setChatHistory((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: getApiErrorMessage(err, 'Failed to query AI Audit assistant.'),
          isError: true,
        },
      ]);
    } finally {
      setAsking(false);
    }
  }

  const filteredAlerts = (auditData.alerts || []).filter((a) => {
    if (!showReviewed && a.reviewed) return false;
    if (severityFilter !== 'ALL' && a.severity !== severityFilter) return false;
    return true;
  });

  const stats = auditData.stats || {};

  return (
    <div className="space-y-5">
      {/* Top Briefing Card */}
      <div className="rounded-xl bg-white border border-slate-200 shadow-sm p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-slate-900">
                Today&apos;s AI Audit &amp; Risk Briefing
              </h2>
              <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[10px] font-bold uppercase text-indigo-700">
                Read-Only ·{' '}
                {auditData.ai_mode === 'gemini'
                  ? 'Gemini AI'
                  : auditData.ai_mode === 'openai'
                  ? 'OpenAI'
                  : 'SQL Rule Engine'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Deterministic SQL anomaly checks across recharges, UTR loads, refunds, ledger math,
              and operator margins. Never auto-modifies balances or refunds.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-slate-100 p-1 border border-slate-200">
              {RANGE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRange(opt.id)}
                  className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                    range === opt.id
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => fetchAudit(range, false)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Re-Scan Now
            </button>
          </div>
        </div>

        <div
          className={`rounded-xl border p-4 text-sm leading-relaxed ${
            Number(stats.high_risk_open || 0) > 0
              ? 'border-rose-200 bg-rose-50/70 text-rose-950'
              : Number(stats.open_alerts || 0) > 0
              ? 'border-amber-200 bg-amber-50/70 text-amber-950'
              : 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
          }`}
        >
          {loading ? 'Scanning live database transactions & ledgers...' : auditData.briefing}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5">
            <div className="text-[11px] font-bold uppercase text-rose-700">Open HIGH-Risk</div>
            <div className="mt-0.5 text-xl font-bold text-rose-900">
              {stats.high_risk_open || 0}
            </div>
          </div>
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5">
            <div className="text-[11px] font-bold uppercase text-amber-700">Open MEDIUM-Risk</div>
            <div className="mt-0.5 text-xl font-bold text-amber-900">
              {stats.medium_risk_open || 0}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
            <div className="text-[11px] font-bold uppercase text-slate-600">Reviewed Alerts</div>
            <div className="mt-0.5 text-xl font-bold text-slate-800">
              {stats.reviewed_alerts || 0}
            </div>
          </div>
          <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2.5">
            <div className="text-[11px] font-bold uppercase text-indigo-700">
              Scanned Volume ({range})
            </div>
            <div className="mt-0.5 text-xl font-bold text-indigo-900">
              {formatINR(auditData.platformMetrics?.success_volume || 0)}
            </div>
          </div>
        </div>
      </div>

      {/* Main Grid: Flagged Alerts Table + Ask AI Assistant */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 items-start">
        <div className="xl:col-span-2 rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900">Flagged Anomaly Alerts</h3>
              <span className="text-xs text-slate-500">{filteredAlerts.length} shown</span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={severityFilter}
                onChange={(e) => setSeverityFilter(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700"
              >
                <option value="ALL">All Severities</option>
                <option value="HIGH">HIGH Only</option>
                <option value="MEDIUM">MEDIUM Only</option>
                <option value="LOW">LOW Only</option>
              </select>
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showReviewed}
                  onChange={(e) => setShowReviewed(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300"
                />
                <span>Show Reviewed</span>
              </label>
            </div>
          </div>

          {loading ? (
            <div className="py-10 text-center text-sm text-slate-500">Scanning anomalies...</div>
          ) : filteredAlerts.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              No unreviewed anomalies detected for this range.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-3 py-3 text-left font-semibold text-slate-600">Severity</th>
                    <th className="px-3 py-3 text-left font-semibold text-slate-600">Alert Type</th>
                    <th className="px-3 py-3 text-left font-semibold text-slate-600">Retailer</th>
                    <th className="px-3 py-3 text-left font-semibold text-slate-600">Txn / UTR ID</th>
                    <th className="px-3 py-3 text-right font-semibold text-slate-600">Amount (₹)</th>
                    <th className="px-3 py-3 text-left font-semibold text-slate-600">Reason</th>
                    <th className="px-3 py-3 text-right font-semibold text-slate-600">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {filteredAlerts.map((alert) => (
                    <tr
                      key={alert.alert_key}
                      className={alert.reviewed ? 'opacity-60 bg-slate-50' : 'hover:bg-slate-50'}
                    >
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${
                            SEVERITY_BADGES[alert.severity] || SEVERITY_BADGES.MEDIUM
                          }`}
                        >
                          {alert.severity}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-semibold text-slate-800 whitespace-nowrap">
                        {alert.alert_type}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                        {alert.retailer_name || '-'}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-800 whitespace-nowrap">
                        <div>{alert.reference_id || '-'}</div>
                        <div className="text-[10px] text-slate-400">
                          {formatDateTime(alert.created_at)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-bold text-slate-900 whitespace-nowrap">
                        {formatINR(alert.amount)}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 max-w-xs">{alert.reason}</td>
                      <td className="px-3 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                        {alert.txn_id && (
                          <button
                            type="button"
                            onClick={() => onInspectTxn?.(alert.txn_id)}
                            className="rounded border border-indigo-300 bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100"
                          >
                            Inspect Txn
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={reviewingKey === alert.alert_key}
                          onClick={() => handleToggleReview(alert)}
                          className={`rounded px-2 py-1 text-[11px] font-semibold disabled:opacity-50 ${
                            alert.reviewed
                              ? 'border border-slate-300 bg-white text-slate-600 hover:bg-slate-100'
                              : 'bg-emerald-600 text-white hover:bg-emerald-700'
                          }`}
                        >
                          {reviewingKey === alert.alert_key
                            ? '...'
                            : alert.reviewed
                            ? 'Reopen'
                            : 'Mark Reviewed'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Ask AI Assistant Box */}
        <div className="rounded-xl bg-white border border-slate-200 shadow-sm flex flex-col h-full">
          <div className="px-4 py-3.5 border-b border-slate-200">
            <h3 className="text-sm font-bold text-slate-900">Ask AI Audit Assistant</h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Read-only queries grounded strictly in SQL audit data.
            </p>
          </div>

          <div className="p-4 flex flex-wrap gap-1.5 border-b border-slate-100 bg-slate-50/70">
            {QUICK_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={asking}
                onClick={() => handleAsk(q)}
                className="rounded-full border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-indigo-300 hover:text-indigo-700 text-left disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </div>

          <div className="p-4 flex-1 min-h-[240px] max-h-[420px] overflow-y-auto space-y-3 text-xs">
            {chatHistory.length === 0 ? (
              <div className="text-slate-400 text-center py-8">
                Ask about duplicate recharges, stuck pending orders, vendor failure rates, or
                wallet ledger mismatches.
              </div>
            ) : (
              chatHistory.map((msg) => (
                <div
                  key={msg.id}
                  className={`rounded-xl px-3.5 py-2.5 whitespace-pre-line ${
                    msg.role === 'user'
                      ? 'bg-indigo-600 text-white ml-6'
                      : msg.isError
                      ? 'bg-rose-50 border border-rose-200 text-rose-800 mr-4'
                      : 'bg-slate-100 text-slate-800 mr-4'
                  }`}
                >
                  {msg.text}
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleAsk();
            }}
            className="p-3 border-t border-slate-200 flex gap-2"
          >
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask about alerts, vendors, or ledger..."
              className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={asking || !question.trim()}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {asking ? '...' : 'Ask'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
