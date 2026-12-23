import { useEffect, useState } from 'react';
import client from '../../api/client';
import { getApiErrorMessage } from '../../utils/formatters';

export default function AdminSwitchReplaceSection({ vendors = [], onDataUpdated, onBanner }) {
  const [fromVendorId, setFromVendorId] = useState('');
  const [toVendorId, setToVendorId] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [lastResult, setLastResult] = useState(null);

  useEffect(() => {
    if (!fromVendorId && vendors.length > 0) {
      setFromVendorId(String(vendors[0].id));
    }
    if (!toVendorId && vendors.length > 1) {
      setToVendorId(String(vendors[1].id));
    }
  }, [vendors, fromVendorId, toVendorId]);

  const fromVendor = vendors.find((v) => String(v.id) === String(fromVendorId));
  const toVendor = vendors.find((v) => String(v.id) === String(toVendorId));

  async function executeReplace() {
    setReplacing(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.post('/admin/switches/replace', {
        from_vendor_id: Number(fromVendorId),
        to_vendor_id: Number(toVendorId),
      });
      setLastResult(data);
      setConfirmOpen(false);
      onBanner?.({ type: 'success', text: data.message });
      onDataUpdated?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Replace switch failed') });
    } finally {
      setReplacing(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-white p-6 border border-slate-200 shadow-sm space-y-4">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Replace Switch (Global Vendor Swap)</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            One-click emergency replacement: swaps all Operator/Circle primary &amp; backup routes
            and BackUp Route entries from one vendor to another.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">From Vendor</label>
            <select
              value={fromVendorId}
              onChange={(e) => setFromVendorId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="">Select Source Vendor</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  #{v.id} - {v.name} {!v.is_active ? '(Inactive)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">To Vendor</label>
            <select
              value={toVendorId}
              onChange={(e) => setToVendorId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="">Select Target Vendor</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  #{v.id} - {v.name} {!v.is_active ? '(Inactive)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <button
              type="button"
              disabled={!fromVendorId || !toVendorId || fromVendorId === toVendorId}
              onClick={() => setConfirmOpen(true)}
              className="w-full rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              Replace Everywhere
            </button>
          </div>
        </div>

        {fromVendorId && toVendorId && fromVendorId === toVendorId && (
          <div className="text-xs text-rose-600 font-medium">
            Source and Target vendors must be different.
          </div>
        )}

        {lastResult && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 text-xs text-emerald-900 space-y-1">
            <div className="font-bold">{lastResult.message}</div>
            <div>
              Operator/Circle Switches Updated: <strong>{lastResult.updated_operator_circle}</strong>{' '}
              · BackUp Routes Updated: <strong>{lastResult.updated_backup_routes}</strong> · Legacy
              Operator Switches Updated: <strong>{lastResult.updated_operator_switches}</strong>
            </div>
          </div>
        )}
      </div>

      {confirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-slate-200 space-y-4">
            <h3 className="text-lg font-bold text-slate-900">Confirm Vendor Replacement</h3>
            <p className="text-sm text-slate-600">
              Replace all routes currently pointing to{' '}
              <strong>
                #{fromVendorId} {fromVendor?.name || ''}
              </strong>{' '}
              with{' '}
              <strong>
                #{toVendorId} {toVendor?.name || ''}
              </strong>{' '}
              across Operator/Circle Switches and BackUp Routes?
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={replacing}
                onClick={executeReplace}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {replacing ? 'Replacing...' : 'Confirm Replace Everywhere'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
