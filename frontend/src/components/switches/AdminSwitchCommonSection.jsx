import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { OPERATORS } from '../../utils/constants';
import { getApiErrorMessage } from '../../utils/formatters';

export default function AdminSwitchCommonSection({ vendors = [], onDataUpdated, onBanner }) {
  const [operator, setOperator] = useState('JIO');
  const [primaryVendorId, setPrimaryVendorId] = useState('');
  const [backupVendorId, setBackupVendorId] = useState('');
  const [routingMode, setRoutingMode] = useState('AUTO');
  const [applying, setApplying] = useState(false);
  const [switches, setSwitches] = useState([]);

  const loadSwitches = useCallback(async () => {
    try {
      const { data } = await client.get('/admin/switches/operator-circle');
      setSwitches(data.switches || []);
    } catch {
      // Ignore silent load errors
    }
  }, []);

  useEffect(() => {
    loadSwitches();
  }, [loadSwitches]);

  useEffect(() => {
    if (!primaryVendorId && vendors.length > 0) {
      setPrimaryVendorId(String(vendors[0].id));
    }
  }, [vendors, primaryVendorId]);

  async function handleApply(e) {
    e.preventDefault();
    setApplying(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.post('/admin/switches/common', {
        operator,
        primary_vendor_id: Number(primaryVendorId),
        backup_vendor_id: backupVendorId ? Number(backupVendorId) : null,
        routing_mode: routingMode,
      });
      onBanner?.({ type: 'success', text: data.message });
      await loadSwitches();
      onDataUpdated?.();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Common switch failed') });
    } finally {
      setApplying(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-white p-6 border border-slate-200 shadow-sm">
        <h2 className="text-sm font-bold text-slate-900">Common Switch (Bulk Circle Override)</h2>
        <p className="text-xs text-slate-500 mt-0.5 mb-4">
          Quickly point every circle of a selected Operator to a target Primary Vendor and set
          AUTO or MANUAL mode.
        </p>

        <form onSubmit={handleApply} className="grid grid-cols-1 sm:grid-cols-5 gap-4 items-end">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Operator</label>
            <select
              value={operator}
              onChange={(e) => setOperator(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {OPERATORS.map((op) => (
                <option key={op} value={op}>
                  {op}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Target Primary Vendor
            </label>
            <select
              required
              value={primaryVendorId}
              onChange={(e) => setPrimaryVendorId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="">Select Vendor</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  #{v.id} - {v.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Backup Vendor (Optional)
            </label>
            <select
              value={backupVendorId}
              onChange={(e) => setBackupVendorId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="">Keep Existing</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  #{v.id} - {v.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Mode</label>
            <select
              value={routingMode}
              onChange={(e) => setRoutingMode(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="AUTO">AUTO (Failover)</option>
              <option value="MANUAL">MANUAL (Strict)</option>
            </select>
          </div>

          <div>
            <button
              type="submit"
              disabled={applying || !primaryVendorId}
              className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {applying ? 'Applying...' : 'Apply to All Circles'}
            </button>
          </div>
        </form>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 text-xs font-bold uppercase text-slate-600">
          Current Circle Rules for {operator}
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-4 py-2.5 text-left font-semibold text-slate-600">Circle</th>
                <th className="px-4 py-2.5 text-left font-semibold text-slate-600">
                  Primary Vendor
                </th>
                <th className="px-4 py-2.5 text-left font-semibold text-slate-600">
                  Backup Vendor
                </th>
                <th className="px-4 py-2.5 text-left font-semibold text-slate-600">Mode</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {switches
                .filter((s) => s.operator === operator)
                .map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-2.5 font-semibold text-slate-800">{s.circle}</td>
                    <td className="px-4 py-2.5 text-slate-700">
                      {s.primary_vendor_name ? `#${s.primary_vendor_id} ${s.primary_vendor_name}` : '-'}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">
                      {s.backup_vendor_name ? `#${s.backup_vendor_id} ${s.backup_vendor_name}` : '-'}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                          s.routing_mode === 'MANUAL'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {s.routing_mode}
                      </span>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
