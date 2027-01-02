import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { getSocket } from '../../socket';
import { getApiErrorMessage } from '../../utils/formatters';

const OPERATOR_LABELS = {
  JIO: 'Jio',
  AIRTEL: 'Airtel',
  VI: 'Vi',
  BSNL: 'BSNL',
  BSNL_SPECIAL: 'BSNL Special',
  TATASKY: 'Tata Play',
  DISHTV: 'DishTV',
  D2H: 'Videocon d2h',
  AIRTEL_DTH: 'Airtel Digital TV',
  SUN_DIRECT: 'Sun Direct',
};

export default function MarginSettingsSection({ onBanner }) {
  const [globalRequiredMargin, setGlobalRequiredMargin] = useState('0');
  const [operators, setOperators] = useState([]);
  const [loading, setLoading] = useState(true);
  const [savingGlobal, setSavingGlobal] = useState(false);
  const [savingOp, setSavingOp] = useState('');
  const [savingAll, setSavingAll] = useState(false);

  const loadSettings = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setLoading(true);
      try {
        const { data } = await client.get('/user/margin-settings');
        const globalVal = data.global_required_margin ?? data.default_required_margin ?? 0;
        setGlobalRequiredMargin(String(globalVal));
        setOperators(
          (data.operators || []).map((item) => ({
            ...item,
            draft:
              item.required_margin !== null && item.required_margin !== undefined
                ? String(item.required_margin)
                : '',
          }))
        );
      } catch (err) {
        if (!silent) {
          onBanner?.({
            type: 'error',
            text: getApiErrorMessage(err, 'Failed to load margin settings'),
          });
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [onBanner]
  );

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    const sock = getSocket();
    if (!sock) return undefined;
    const onLiveMarginChange = () => loadSettings({ silent: true });
    sock.on('margin:updated', onLiveMarginChange);
    sock.on('stock:updated', onLiveMarginChange);
    return () => {
      sock.off('margin:updated', onLiveMarginChange);
      sock.off('stock:updated', onLiveMarginChange);
    };
  }, [loadSettings]);

  function applyProfileResponse(data) {
    const globalVal = data.global_required_margin ?? data.default_required_margin ?? 0;
    setGlobalRequiredMargin(String(globalVal));
    setOperators(
      (data.operators || []).map((item) => ({
        ...item,
        draft:
          item.required_margin !== null && item.required_margin !== undefined
            ? String(item.required_margin)
            : '',
      }))
    );
  }

  async function handleSaveGlobal(e) {
    e.preventDefault();
    setSavingGlobal(true);
    onBanner?.({ type: '', text: '' });
    try {
      const parsedVal =
        globalRequiredMargin.trim() === '' ? 0 : Number.parseFloat(globalRequiredMargin);
      const { data } = await client.put('/user/margin-settings', {
        global_required_margin: parsedVal,
      });
      applyProfileResponse(data);
      onBanner?.({
        type: 'success',
        text: `Global Required Margin saved (${Number(parsedVal || 0).toFixed(2)}%).`,
      });
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, 'Failed to save Global Required Margin'),
      });
    } finally {
      setSavingGlobal(false);
    }
  }

  async function handleSaveSingleOperator(row) {
    setSavingOp(row.operator_code);
    onBanner?.({ type: '', text: '' });
    try {
      const parsedOpVal = row.draft.trim() === '' ? null : Number.parseFloat(row.draft);
      const { data } = await client.put('/user/margin-settings', {
        operators: [
          {
            operator_code: row.operator_code,
            required_margin: parsedOpVal,
          },
        ],
      });
      applyProfileResponse(data);
      onBanner?.({
        type: 'success',
        text:
          parsedOpVal === null
            ? `${row.operator_code} override cleared (using Global ${Number(
                globalRequiredMargin || 0
              ).toFixed(2)}%).`
            : `Saved ${row.operator_code} Required Margin: ${Number(parsedOpVal).toFixed(2)}%.`,
      });
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, `Failed to save ${row.operator_code} required margin`),
      });
    } finally {
      setSavingOp('');
    }
  }

  async function handleSaveAll(e) {
    e.preventDefault();
    setSavingAll(true);
    onBanner?.({ type: '', text: '' });
    try {
      const parsedGlobal =
        globalRequiredMargin.trim() === '' ? 0 : Number.parseFloat(globalRequiredMargin);
      const { data } = await client.put('/user/margin-settings', {
        global_required_margin: parsedGlobal,
        operators: operators.map((o) => ({
          operator_code: o.operator_code,
          required_margin: o.draft.trim() === '' ? null : Number.parseFloat(o.draft),
        })),
      });
      applyProfileResponse(data);
      onBanner?.({
        type: 'success',
        text: 'All Global and Per-Operator Required Margin settings saved.',
      });
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, 'Failed to save margin settings'),
      });
    } finally {
      setSavingAll(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-bold text-slate-900">Margin Settings (Required Margin)</h1>
          <p className="mt-1 text-xs font-medium text-indigo-900">
            If available margin drops below your required margin, the recharge will fail
            automatically without debiting your wallet.
          </p>
        </div>
        <button
          type="button"
          onClick={() => loadSettings()}
          className="rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
        >
          ↻ Refresh Live Margins
        </button>
      </div>

      {/* Global Required Margin Card */}
      <form
        onSubmit={handleSaveGlobal}
        className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm flex flex-wrap items-end justify-between gap-4"
      >
        <div>
          <label className="block text-sm font-bold text-slate-900">
            Global Required Margin (%)
          </label>
          <p className="text-xs text-slate-500 mt-0.5">
            Default minimum margin applied across all operators unless an operator override is set
            below.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <div className="relative">
            <input
              type="number"
              min="0"
              max="100"
              step="0.01"
              value={globalRequiredMargin}
              onChange={(e) => setGlobalRequiredMargin(e.target.value)}
              placeholder="0.00"
              className="w-32 rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-indigo-500 focus:outline-none"
            />
            <span className="pointer-events-none absolute right-3 top-2 text-xs font-semibold text-slate-400">
              %
            </span>
          </div>
          <button
            type="submit"
            disabled={savingGlobal || loading}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {savingGlobal ? 'Saving...' : 'Save'}
          </button>
        </div>
      </form>

      {/* Per-Operator Required Margin Table */}
      <form
        onSubmit={handleSaveAll}
        className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Per-Operator Required Margin</h2>
            <p className="text-xs text-slate-500">
              Compare your live Available Margin with your Required Margin (%) threshold per
              operator. Leave blank to inherit the Global setting.
            </p>
          </div>
          <button
            type="submit"
            disabled={savingAll || loading}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {savingAll ? 'Saving All...' : 'Save All'}
          </button>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">
            Loading operator margin settings...
          </div>
        ) : operators.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">No active operators found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Operator</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">
                    Available Margin
                  </th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">
                    Required Margin (%)
                  </th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Status</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {operators.map((row) => {
                  const globalNum = Number.parseFloat(globalRequiredMargin || 0) || 0;
                  const effectiveReq =
                    row.draft.trim() !== '' ? Number.parseFloat(row.draft) || 0 : globalNum;
                  const available = Number.parseFloat(row.live_user_margin || 0);
                  const willPass = available >= effectiveReq;
                  const opLabel = OPERATOR_LABELS[row.operator_code] || row.operator_code;

                  return (
                    <tr key={row.operator_code} className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900">{opLabel}</div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {row.operator_code}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-indigo-700">
                        {available.toFixed(2)}%
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="0.01"
                            value={row.draft}
                            placeholder={`Global (${globalNum.toFixed(2)}%)`}
                            onChange={(e) =>
                              setOperators((prev) =>
                                prev.map((item) =>
                                  item.operator_code === row.operator_code
                                    ? { ...item, draft: e.target.value }
                                    : item
                                )
                              )
                            }
                            className="w-40 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono focus:border-indigo-500 focus:outline-none"
                          />
                          <span className="text-xs text-slate-500">%</span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {willPass ? (
                          <span className="inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                            Allowed ({available.toFixed(2)}% ≥ {effectiveReq.toFixed(2)}%)
                          </span>
                        ) : (
                          <span className="inline-flex rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-rose-700">
                            Will Reject ({available.toFixed(2)}% &lt; {effectiveReq.toFixed(2)}%)
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          disabled={savingOp === row.operator_code || savingAll}
                          onClick={() => handleSaveSingleOperator(row)}
                          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                        >
                          {savingOp === row.operator_code ? 'Saving...' : 'Save'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </form>
    </div>
  );
}
