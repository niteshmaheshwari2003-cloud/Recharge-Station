import { useCallback, useEffect, useState } from 'react';
import client, { API_BASE_URL } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { formatDateTime, getApiErrorMessage } from '../utils/formatters';

export default function RetailerApiDocsSection({ apiKey: legacyApiKey, onBanner }) {
  const { user } = useAuth();
  const userGstMode = String(user?.gst_mode || 'P2P').toUpperCase();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [copiedId, setCopiedId] = useState('');
  const [newIpInput, setNewIpInput] = useState('');
  const [settings, setSettings] = useState({
    api_key: legacyApiKey || '',
    whitelisted_ips: '',
    callback_url: '',
    is_api_enabled: false,
    required_margin: 0,
    last_used_at: null,
  });
  const [reqMarginsLoading, setReqMarginsLoading] = useState(true);
  const [reqMarginsSaving, setReqMarginsSaving] = useState(false);
  const [defaultRequiredMargin, setDefaultRequiredMargin] = useState('0');
  const [operatorReqRows, setOperatorReqRows] = useState([]);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setReqMarginsLoading(true);
    try {
      const [apiRes, rmRes] = await Promise.all([
        client.get('/retailer/api-settings'),
        client.get('/user/margin-settings').catch(() => ({ data: {} })),
      ]);
      if (apiRes.data?.settings) {
        setSettings(apiRes.data.settings);
      }
      if (rmRes.data) {
        setDefaultRequiredMargin(String(rmRes.data.default_required_margin ?? 0));
        setOperatorReqRows(
          (rmRes.data.operators || []).map((o) => ({
            ...o,
            draft: o.required_margin !== null && o.required_margin !== undefined ? String(o.required_margin) : '',
          }))
        );
      }
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load API settings') });
    } finally {
      setLoading(false);
      setReqMarginsLoading(false);
    }
  }, [onBanner]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.put('/retailer/api-settings', {
        whitelisted_ips: settings.whitelisted_ips,
        callback_url: settings.callback_url,
        required_margin: Number.parseFloat(defaultRequiredMargin || 0) || 0,
      });
      setSettings(data.settings);
      onBanner?.({ type: 'success', text: data.message || 'Developer API settings saved.' });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to save API settings') });
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveRequiredMargins(e) {
    e.preventDefault();
    setReqMarginsSaving(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.put('/user/margin-settings', {
        default_required_margin:
          defaultRequiredMargin.trim() === '' ? 0 : Number.parseFloat(defaultRequiredMargin),
        operators: operatorReqRows.map((o) => ({
          operator_code: o.operator_code,
          required_margin: o.draft.trim() === '' ? null : Number.parseFloat(o.draft),
        })),
      });
      setDefaultRequiredMargin(String(data.default_required_margin ?? 0));
      setOperatorReqRows(
        (data.operators || []).map((o) => ({
          ...o,
          draft:
            o.required_margin !== null && o.required_margin !== undefined
              ? String(o.required_margin)
              : '',
        }))
      );
      onBanner?.({ type: 'success', text: data.message || 'Required margin rules saved.' });
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, 'Failed to save required margin rules'),
      });
    } finally {
      setReqMarginsSaving(false);
    }
  }

  async function handleRegenerate() {
    if (
      !window.confirm(
        'Regenerate your Developer API key? Any existing external systems using the old key will stop working immediately.'
      )
    ) {
      return;
    }
    setRegenerating(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.post('/retailer/api-settings/regenerate');
      setSettings(data.settings);
      setShowKey(true);
      onBanner?.({ type: 'success', text: data.message || 'API key regenerated.' });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to regenerate API key') });
    } finally {
      setRegenerating(false);
    }
  }

  async function copyText(id, value) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId(''), 2000);
    } catch {
      onBanner?.({ type: 'error', text: 'Clipboard copy not permitted by browser.' });
    }
  }

  const parsedIps = String(settings.whitelisted_ips || '')
    .split(',')
    .map((ip) => ip.trim())
    .filter(Boolean);

  function handleAddIpToList() {
    const candidate = newIpInput.trim();
    if (!candidate) return;
    if (!parsedIps.includes(candidate)) {
      const next = [...parsedIps, candidate].join(', ');
      setSettings((s) => ({ ...s, whitelisted_ips: next }));
    }
    setNewIpInput('');
  }

  function handleRemoveIpFromList(ipToRemove) {
    const next = parsedIps.filter((ip) => ip !== ipToRemove).join(', ');
    setSettings((s) => ({ ...s, whitelisted_ips: next }));
  }

  const liveKey = settings.api_key || 'YOUR_API_KEY';
  const maskedKey = liveKey.length > 12 ? `${liveKey.slice(0, 10)}${'•'.repeat(18)}${liveKey.slice(-4)}` : '••••••••••••';

  const balanceCurl = `curl -X GET "${API_BASE_URL}/ext/balance" \\
  -H "x-api-key: ${liveKey}"`;

  const balanceResp = `{
  "status": "SUCCESS",
  "wallet_balance": 1250.5,
  "currency": "INR"
}`;

  const rechargeCurl = `curl -X POST "${API_BASE_URL}/ext/recharge" \\
  -H "Content-Type: application/json" \\
  -H "x-api-key: ${liveKey}" \\
  -d '{
    "mobile": "9876543210",
    "operator": "JIO",
    "circle": "MP & CG",
    "amount": 199,
    "min_margin": 1.0,
    "client_req_id": "ORD-2026-0001"
  }'`;

  const rechargeResp = `{
  "status": "PENDING",
  "our_txn_id": "RS202612230001",
  "client_req_id": "ORD-2026-0001",
  "mobile": "9876543210",
  "operator": "JIO",
  "circle": "MP & CG",
  "amount": 199,
  "closing_balance": 1051.5,
  "message": "Recharge accepted and queued for processing"
}`;

  const statusCurl = `curl -X GET "${API_BASE_URL}/ext/status?client_req_id=ORD-2026-0001" \\
  -H "x-api-key: ${liveKey}"`;

  const statusResp = `{
  "status": "SUCCESS",
  "our_txn_id": "RS202612230001",
  "client_req_id": "ORD-2026-0001",
  "mobile": "9876543210",
  "operator": "JIO",
  "amount": 199,
  "op_txn_id": "OP1797950015XYZ",
  "status_msg": "|mode=AUTO|p1-v1-status=SUCCESS"
}`;

  const callbackPayload = `{
  "our_txn_id": "RS202612230001",
  "client_req_id": "ORD-2026-0001",
  "mobile": "9876543210",
  "operator": "JIO",
  "circle": "MP & CG",
  "amount": 199,
  "status": "SUCCESS",
  "op_txn_id": "OP1797950015XYZ",
  "status_msg": "|mode=AUTO|p1-v1-status=SUCCESS"
}`;

  const standardErrorSample = `{
  "status": "FAILED",
  "error_code": "INSUFFICIENT_BALANCE",
  "message": "Your wallet balance is insufficient for this recharge.",
  "txn_id": "RS202612230001"
}`;

  const errorCodes = [
    {
      code: 'INSUFFICIENT_BALANCE',
      http: '402',
      status: 'FAILED',
      desc: 'Partner wallet balance is insufficient for the requested recharge amount.',
      action: 'Top up wallet via VAN (IMPS/NEFT/RTGS) or submit a Fund Request.',
    },
    {
      code: 'DUPLICATE_REQUEST',
      http: '409',
      status: 'FAILED',
      desc: 'Same mobile, operator, and amount submitted within 60 seconds, or duplicate client_req_id.',
      action: 'Use unique client_req_id per attempt or wait 60s (auto-released on genuine failure).',
    },
    {
      code: 'INVALID_PARAMETERS',
      http: '400',
      status: 'FAILED',
      desc: 'Missing or invalid mobile number, operator code, or non-positive amount.',
      action: 'Validate request JSON body fields before sending.',
    },
    {
      code: 'API_KEY_MISSING',
      http: '401',
      status: 'FAILED',
      desc: 'No API key supplied in x-api-key header or api_key parameter.',
      action: 'Pass your Developer API Key in the x-api-key request header.',
    },
    {
      code: 'INVALID_API_KEY',
      http: '401',
      status: 'FAILED',
      desc: 'The supplied API key does not match any active credential.',
      action: 'Copy the active API Key from Developer API Settings.',
    },
    {
      code: 'ACCOUNT_PAUSED',
      http: '403',
      status: 'FAILED',
      desc: 'Partner account or recharge access is temporarily paused by Admin.',
      action: 'Contact Recharge Station Admin / Support.',
    },
    {
      code: 'API_DISABLED',
      http: '403',
      status: 'FAILED',
      desc: 'Developer API access is disabled for your account.',
      action: 'Ask Admin to enable Developer API access under API Users & Keys.',
    },
    {
      code: 'IP_NOT_WHITELISTED',
      http: '403',
      status: 'FAILED',
      desc: 'Request server IP does not match your configured Whitelisted IPs.',
      action: 'Add your outbound server IPv4/IPv6 address above and save.',
    },
    {
      code: 'SERVICE_PAUSED',
      http: '503',
      status: 'FAILED',
      desc: 'Global recharge processing is temporarily paused by Admin.',
      action: 'Retry once platform maintenance completes.',
    },
    {
      code: 'OPERATOR_STOPPED',
      http: '503',
      status: 'FAILED',
      desc: 'The requested telecom/DTH operator route is currently stopped.',
      action: 'Check operator availability or retry once route is re-enabled.',
    },
    {
      code: 'MISSING_TXN_IDENTIFIER',
      http: '400',
      status: 'FAILED',
      desc: 'Neither client_req_id nor our_txn_id provided on GET /ext/status.',
      action: 'Pass client_req_id or our_txn_id as a query parameter.',
    },
    {
      code: 'TRANSACTION_NOT_FOUND',
      http: '404',
      status: 'FAILED',
      desc: 'No matching transaction found for this account and reference ID.',
      action: 'Verify client_req_id / our_txn_id spelling and retry.',
    },
    {
      code: 'VENDOR_FAILURE',
      http: '200 / Webhook',
      status: 'FAILED',
      desc: 'Upstream vendor/operator rejected the recharge; amount is atomically refunded.',
      action: 'Check status_msg, verify number/operator, and retry if needed.',
    },
    {
      code: 'INTERNAL_ERROR',
      http: '500',
      status: 'FAILED',
      desc: 'Unexpected server error while handling the request.',
      action: 'Query GET /ext/status with client_req_id before retrying.',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-white p-6 border border-slate-200 shadow-sm space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Developer API Settings</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Manage your B2B API Key, IP Whitelist, and Callback Webhook URL for automated
              integrations.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-800">
              <span>GST Mode: {userGstMode}</span>
              <span className="font-normal text-indigo-600">— Managed by Admin</span>
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold border ${
                settings.is_api_enabled
                  ? 'border-emerald-300 bg-emerald-100 text-emerald-800'
                  : 'border-rose-300 bg-rose-100 text-rose-800'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  settings.is_api_enabled ? 'bg-emerald-500' : 'bg-rose-500'
                }`}
              />
              {settings.is_api_enabled ? 'Active' : 'Disabled by Admin'}
            </span>
          </div>
        </div>

        {loading ? (
          <div className="py-8 text-center text-sm text-slate-500">Loading API credentials...</div>
        ) : (
          <>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold uppercase text-slate-600">
                  Developer API Key
                </div>
                {settings.last_used_at && (
                  <div className="text-[11px] text-slate-500">
                    Last Used: {formatDateTime(settings.last_used_at)}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <code className="flex-1 min-w-[200px] truncate rounded-lg bg-white border border-slate-200 px-3 py-2 text-xs font-mono text-slate-900">
                  {showKey ? liveKey : maskedKey}
                </code>
                <button
                  type="button"
                  onClick={() => setShowKey((s) => !s)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  {showKey ? 'Hide' : 'Show'}
                </button>
                <button
                  type="button"
                  onClick={() => copyText('api-key', liveKey)}
                  className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  {copiedId === 'api-key' ? 'Copied!' : 'Copy'}
                </button>
                <button
                  type="button"
                  disabled={regenerating}
                  onClick={handleRegenerate}
                  className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                >
                  {regenerating ? 'Regenerating...' : 'Regenerate Key'}
                </button>
              </div>
            </div>

            <form onSubmit={handleSave} className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Allowed IP Whitelist (Comma-separated IPv4 / IPv6)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={settings.whitelisted_ips}
                    onChange={(e) =>
                      setSettings((s) => ({ ...s, whitelisted_ips: e.target.value }))
                    }
                    placeholder="103.21.124.5, 192.168.1.1"
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div className="mt-2 flex gap-2">
                  <input
                    type="text"
                    value={newIpInput}
                    onChange={(e) => setNewIpInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddIpToList();
                      }
                    }}
                    placeholder="Add single IP (e.g. 103.21.124.5)"
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono focus:border-indigo-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleAddIpToList}
                    className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    + Add IP
                  </button>
                </div>
                {parsedIps.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {parsedIps.map((ip) => (
                      <span
                        key={ip}
                        className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-mono font-semibold text-indigo-800"
                      >
                        {ip}
                        <button
                          type="button"
                          onClick={() => handleRemoveIpFromList(ip)}
                          className="ml-0.5 text-indigo-500 hover:text-rose-600 font-bold"
                          title={`Remove ${ip}`}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <p className="mt-1 text-[11px] text-slate-500">
                  Leave empty to allow requests from any IP (localhost is always permitted in local
                  dev). Click Save Settings after modifying IPs.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Callback / Webhook URL
                </label>
                <input
                  type="url"
                  value={settings.callback_url}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, callback_url: e.target.value }))
                  }
                  placeholder="https://yourdomain.com/api/recharge-callback"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-indigo-500 focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Receives automatic HTTP POST JSON updates when transactions settle to SUCCESS or
                  FAILED.
                </p>
              </div>

              <div className="md:col-span-2 flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save Settings'}
                </button>
              </div>
            </form>
          </>
        )}
      </div>

      {/* Required Margin Settings (Per-Operator & Default Guard) */}
      <div className="rounded-xl bg-white p-6 border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Required Margin Guard (Per-Operator &amp; API Override)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Set the minimum margin (%) you require. If available live margin is below your
              required margin, the recharge is rejected without deducting your wallet. You can also
              pass <code className="font-mono">min_margin</code> or{' '}
              <code className="font-mono">req_margin</code> per API request to override.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-xs font-semibold text-slate-600">Default Required (%):</label>
            <input
              type="number"
              min="0"
              max="100"
              step="0.01"
              value={defaultRequiredMargin}
              onChange={(e) => setDefaultRequiredMargin(e.target.value)}
              className="w-24 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-mono focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>

        {reqMarginsLoading ? (
          <div className="py-6 text-center text-xs text-slate-500">Loading margin preferences...</div>
        ) : (
          <form onSubmit={handleSaveRequiredMargins} className="space-y-3">
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-3 py-2.5 text-left font-semibold text-slate-600">Operator</th>
                    <th className="px-3 py-2.5 text-right font-semibold text-slate-600">
                      Current Your Margin (%)
                    </th>
                    <th className="px-3 py-2.5 text-left font-semibold text-slate-600">
                      Required Margin Override (%)
                    </th>
                    <th className="px-3 py-2.5 text-left font-semibold text-slate-600">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {operatorReqRows.map((row) => {
                    const effectiveReq =
                      row.draft.trim() !== ''
                        ? Number.parseFloat(row.draft) || 0
                        : Number.parseFloat(defaultRequiredMargin || 0) || 0;
                    const liveMargin = Number.parseFloat(row.live_user_margin || 0);
                    const passes = liveMargin >= effectiveReq;
                    return (
                      <tr key={row.operator_code} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-bold text-slate-900">{row.operator_code}</td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-indigo-700">
                          {liveMargin.toFixed(2)}%
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="0.01"
                            placeholder={`Default (${Number.parseFloat(defaultRequiredMargin || 0).toFixed(2)}%)`}
                            value={row.draft}
                            onChange={(e) =>
                              setOperatorReqRows((prev) =>
                                prev.map((item) =>
                                  item.operator_code === row.operator_code
                                    ? { ...item, draft: e.target.value }
                                    : item
                                )
                              )
                            }
                            className="w-40 rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-mono focus:border-indigo-500 focus:outline-none"
                          />
                        </td>
                        <td className="px-3 py-2">
                          {passes ? (
                            <span className="inline-flex rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                              Allowed ({liveMargin.toFixed(2)}% ≥ {effectiveReq.toFixed(2)}%)
                            </span>
                          ) : (
                            <span className="inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                              Blocked Below Req ({liveMargin.toFixed(2)}% &lt; {effectiveReq.toFixed(2)}%)
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={reqMarginsSaving}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {reqMarginsSaving ? 'Saving Required Margins...' : 'Save Required Margins'}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Built-in API Documentation */}
      <div className="rounded-xl bg-white p-6 border border-slate-200 shadow-sm space-y-6">
        <div>
          <h3 className="text-base font-bold text-slate-900">Built-in B2B API Documentation</h3>
          <p className="mt-1 text-xs text-slate-500">
            Pass your API key via the <code className="font-mono">x-api-key</code> header (or{' '}
            <code className="font-mono">api_key</code> query/body parameter). Base URL:{' '}
            <code className="font-mono font-semibold text-indigo-700">{API_BASE_URL}</code>
          </p>
        </div>

        {/* 1. Check Balance */}
        <div className="space-y-2 border-t border-slate-100 pt-4">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-bold text-slate-900">
              1. Check Balance — <code className="font-mono text-indigo-700">GET /ext/balance</code>
            </h4>
            <button
              type="button"
              onClick={() => copyText('bal-curl', balanceCurl)}
              className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {copiedId === 'bal-curl' ? 'Copied!' : 'Copy cURL'}
            </button>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <pre className="overflow-x-auto rounded-xl bg-slate-900 p-3.5 text-xs text-slate-100 font-mono">
              {balanceCurl}
            </pre>
            <pre className="overflow-x-auto rounded-xl bg-slate-900 p-3.5 text-xs text-emerald-300 font-mono">
              {balanceResp}
            </pre>
          </div>
        </div>

        {/* 2. Do Recharge */}
        <div className="space-y-2 border-t border-slate-100 pt-4">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-bold text-slate-900">
              2. Do Recharge — <code className="font-mono text-indigo-700">POST /ext/recharge</code>
            </h4>
            <button
              type="button"
              onClick={() => copyText('rec-curl', rechargeCurl)}
              className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {copiedId === 'rec-curl' ? 'Copied!' : 'Copy cURL'}
            </button>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <pre className="overflow-x-auto rounded-xl bg-slate-900 p-3.5 text-xs text-slate-100 font-mono">
              {rechargeCurl}
            </pre>
            <pre className="overflow-x-auto rounded-xl bg-slate-900 p-3.5 text-xs text-emerald-300 font-mono">
              {rechargeResp}
            </pre>
          </div>
        </div>

        {/* 3. Check Status */}
        <div className="space-y-2 border-t border-slate-100 pt-4">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-bold text-slate-900">
              3. Check Status — <code className="font-mono text-indigo-700">GET /ext/status</code>
            </h4>
            <button
              type="button"
              onClick={() => copyText('stat-curl', statusCurl)}
              className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {copiedId === 'stat-curl' ? 'Copied!' : 'Copy cURL'}
            </button>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <pre className="overflow-x-auto rounded-xl bg-slate-900 p-3.5 text-xs text-slate-100 font-mono">
              {statusCurl}
            </pre>
            <pre className="overflow-x-auto rounded-xl bg-slate-900 p-3.5 text-xs text-emerald-300 font-mono">
              {statusResp}
            </pre>
          </div>
        </div>

        {/* 4. Callback Webhook Payload */}
        <div className="space-y-2 border-t border-slate-100 pt-4">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-bold text-slate-900">
              4. Outbound Callback Webhook Payload (POST JSON to your Callback URL)
            </h4>
            <button
              type="button"
              onClick={() => copyText('cb-json', callbackPayload)}
              className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {copiedId === 'cb-json' ? 'Copied!' : 'Copy JSON'}
            </button>
          </div>
          <pre className="overflow-x-auto rounded-xl bg-slate-900 p-3.5 text-xs text-emerald-300 font-mono">
            {callbackPayload}
          </pre>
        </div>

        {/* 5. Error Codes Reference */}
        <div className="space-y-4 border-t border-slate-100 pt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-slate-900">5. Error Codes Reference</h4>
              <p className="text-xs text-slate-500 mt-0.5">
                Standard JSON error envelope returned across all Recharge Station B2B API endpoints.
              </p>
            </div>
            <button
              type="button"
              onClick={() => copyText('err-json', standardErrorSample)}
              className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {copiedId === 'err-json' ? 'Copied!' : 'Copy Error JSON'}
            </button>
          </div>

          <div>
            <div className="text-xs font-semibold text-slate-700 mb-1.5">
              Standard Error Response Format
            </div>
            <pre className="overflow-x-auto rounded-xl bg-slate-900 p-3.5 text-xs text-rose-300 font-mono">
              {standardErrorSample}
            </pre>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3.5 py-2.5 text-left font-semibold text-slate-600">
                    Error Code
                  </th>
                  <th className="px-3.5 py-2.5 text-left font-semibold text-slate-600">
                    HTTP Status
                  </th>
                  <th className="px-3.5 py-2.5 text-left font-semibold text-slate-600">Status</th>
                  <th className="px-3.5 py-2.5 text-left font-semibold text-slate-600">
                    Description
                  </th>
                  <th className="px-3.5 py-2.5 text-left font-semibold text-slate-600">
                    Resolution
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {errorCodes.map((err) => (
                  <tr key={err.code} className="hover:bg-slate-50">
                    <td className="px-3.5 py-2.5 font-mono font-bold text-rose-700 whitespace-nowrap">
                      {err.code}
                    </td>
                    <td className="px-3.5 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                      {err.http}
                    </td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      <span className="inline-flex rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                        {err.status}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 text-slate-700">{err.desc}</td>
                    <td className="px-3.5 py-2.5 text-slate-600">{err.action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
