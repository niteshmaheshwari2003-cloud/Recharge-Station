import { useCallback, useEffect, useState } from 'react';
import client from '../api/client';
import StatusBadge from './StatusBadge';
import { getApiErrorMessage } from '../utils/formatters';

export default function AdminRequiredMarginSection({ onBanner }) {
  const [minSpreadRule, setMinSpreadRule] = useState('0.50');
  const [vendorMargins, setVendorMargins] = useState([]);
  const [retailerMargins, setRetailerMargins] = useState({});
  const [draftMargins, setDraftMargins] = useState({});
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [vmRes, rmRes] = await Promise.all([
        client.get('/admin/vendor-margins'),
        client.get('/margins'),
      ]);
      const vmList = vmRes.data.vendor_margins || [];
      setVendorMargins(vmList);

      const drafts = {};
      for (const row of vmList) {
        const key = row.id ? String(row.id) : `${row.vendor_id}-${row.operator_code}`;
        drafts[key] = String(row.vendor_margin_percent ?? 0);
      }
      setDraftMargins(drafts);

      const rmMap = {};
      for (const m of rmRes.data.margins || []) {
        rmMap[m.operator_code] = Number(m.commission_percent || 0);
      }
      setRetailerMargins(rmMap);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load margin rules') });
    } finally {
      setLoading(false);
    }
  }, [onBanner]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleSaveVendorMargin(row) {
    const key = row.id ? String(row.id) : `${row.vendor_id}-${row.operator_code}`;
    setSavingKey(key);
    onBanner?.({ type: '', text: '' });
    try {
      await client.put('/admin/vendor-margins', {
        rule_id: row.id || undefined,
        vendor_id: row.vendor_id,
        operator_code: row.operator_code,
        vendor_margin_percent: Number(draftMargins[key] || 0),
        is_enabled: row.is_enabled,
      });
      onBanner?.({
        type: 'success',
        text: `Updated ${row.vendor_name} (${row.operator_code}) margin to ${draftMargins[key]}%.`,
      });
      await loadData();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to update vendor margin') });
    } finally {
      setSavingKey('');
    }
  }

  const thresholdNum = Number(minSpreadRule || 0);

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Required Margin Rule (Spread Guard)</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Verify that each Vendor&apos;s upstream margin exceeds the Partner commission slab by at
            least your minimum required profit margin.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label className="text-xs font-semibold text-slate-600">Min Required Spread (%):</label>
          <input
            type="number"
            step="0.05"
            min="0"
            value={minSpreadRule}
            onChange={(e) => setMinSpreadRule(e.target.value)}
            className="w-24 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-mono focus:border-indigo-500 focus:outline-none"
          />
        </div>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h3 className="text-sm font-bold text-slate-900">
            Vendor vs Partner Margin Rules Matrix
          </h3>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading margin rules...</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Vendor</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Operator</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">
                    Vendor Margin (%)
                  </th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">
                    Partner Comm (%)
                  </th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">
                    Net Spread (%)
                  </th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Rule Status</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {vendorMargins.map((row) => {
                  const key = row.id ? String(row.id) : `${row.vendor_id}-${row.operator_code}`;
                  const vPct = Number(draftMargins[key] ?? row.vendor_margin_percent ?? 0);
                  const rPct = Number(retailerMargins[row.operator_code] || 0);
                  const spread = Math.round((vPct - rPct) * 100) / 100;
                  const meetsRule = spread >= thresholdNum;

                  return (
                    <tr key={key} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        {row.vendor_name}
                        {row.circle_id && (
                          <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                            {row.circle_id}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-bold text-slate-700">{row.operator_code}</td>
                      <td className="px-4 py-3">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          max="100"
                          value={draftMargins[key] ?? ''}
                          onChange={(e) =>
                            setDraftMargins((prev) => ({ ...prev, [key]: e.target.value }))
                          }
                          className="w-24 rounded-lg border border-slate-300 px-2.5 py-1 text-sm font-mono focus:border-indigo-500 focus:outline-none"
                        />
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-amber-700">
                        {rPct.toFixed(2)}%
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-mono font-bold ${
                          meetsRule ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {spread.toFixed(2)}%
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={meetsRule ? 'READY' : 'FAILED'} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          disabled={savingKey === key}
                          onClick={() => handleSaveVendorMargin(row)}
                          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                        >
                          {savingKey === key ? 'Saving...' : 'Save Rule'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
