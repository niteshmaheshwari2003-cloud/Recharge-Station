import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { OPERATORS } from '../../utils/constants';
import { getApiErrorMessage } from '../../utils/formatters';

const BLOCK_TYPES = ['USER', 'OPERATOR', 'AMOUNT', 'CALLBACK'];
const ACTIONS = ['BLOCK', 'FORCE_CALLBACK', 'ROUTE_TO_BACKUP'];

export default function AdminSwitchBlocksSection({ users = [], vendors = [], onBanner }) {
  const [blocks, setBlocks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    block_type: 'USER',
    user_id: '',
    operator: '',
    min_amount: '',
    max_amount: '',
    vendor_id: '',
    action: 'BLOCK',
    remark: '',
  });

  const loadBlocks = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await client.get('/admin/switches/blocks');
      setBlocks(data.blocks || []);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load route blocks') });
    } finally {
      setLoading(false);
    }
  }, [onBanner]);

  useEffect(() => {
    loadBlocks();
  }, [loadBlocks]);

  async function handleCreate(e) {
    e.preventDefault();
    setSaving(true);
    onBanner?.({ type: '', text: '' });
    try {
      await client.post('/admin/switches/blocks', {
        block_type: form.block_type,
        user_id: form.user_id ? Number(form.user_id) : null,
        operator: form.operator || null,
        min_amount: form.min_amount !== '' ? Number(form.min_amount) : null,
        max_amount: form.max_amount !== '' ? Number(form.max_amount) : null,
        vendor_id: form.vendor_id ? Number(form.vendor_id) : null,
        action: form.action,
        remark: form.remark.trim() || null,
        is_active: true,
      });
      onBanner?.({ type: 'success', text: 'Added route block / callback rule.' });
      setForm((f) => ({ ...f, min_amount: '', max_amount: '', remark: '' }));
      await loadBlocks();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to add block rule') });
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(rule) {
    try {
      await client.put(`/admin/switches/blocks/${rule.id}`, {
        is_active: !rule.is_active,
      });
      await loadBlocks();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to update rule') });
    }
  }

  async function handleDelete(rule) {
    if (!window.confirm(`Delete block rule #${rule.id}?`)) return;
    try {
      await client.delete(`/admin/switches/blocks/${rule.id}`);
      await loadBlocks();
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to delete rule') });
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-white p-6 border border-slate-200 shadow-sm">
        <h2 className="text-sm font-bold text-slate-900">Block / Callback Route Rules</h2>
        <p className="text-xs text-slate-500 mt-0.5 mb-4">
          Block specific vendors for a user, operator, or amount range, route directly to backup,
          or hold matching requests in PENDING callback state.
        </p>

        <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Block Type</label>
            <select
              value={form.block_type}
              onChange={(e) => setForm((f) => ({ ...f, block_type: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {BLOCK_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          {form.block_type === 'USER' && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Retailer</label>
              <select
                required
                value={form.user_id}
                onChange={(e) => setForm((f) => ({ ...f, user_id: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="">Select User</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    #{u.id} - {u.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Operator {form.block_type === 'OPERATOR' ? '*' : '(Optional)'}
            </label>
            <select
              required={form.block_type === 'OPERATOR'}
              value={form.operator}
              onChange={(e) => setForm((f) => ({ ...f, operator: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="">Any Operator</option>
              {OPERATORS.map((op) => (
                <option key={op} value={op}>
                  {op}
                </option>
              ))}
            </select>
          </div>

          {form.block_type === 'AMOUNT' && (
            <>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Min Amount (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.min_amount}
                  onChange={(e) => setForm((f) => ({ ...f, min_amount: e.target.value }))}
                  placeholder="0"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Max Amount (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.max_amount}
                  onChange={(e) => setForm((f) => ({ ...f, max_amount: e.target.value }))}
                  placeholder="1000"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Target Vendor
            </label>
            <select
              value={form.vendor_id}
              onChange={(e) => setForm((f) => ({ ...f, vendor_id: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="">All Vendors</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  #{v.id} - {v.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Action</label>
            <select
              value={form.action}
              onChange={(e) => setForm((f) => ({ ...f, action: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {ACTIONS.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Remark</label>
            <input
              type="text"
              value={form.remark}
              onChange={(e) => setForm((f) => ({ ...f, remark: e.target.value }))}
              placeholder="Reason..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <button
              type="submit"
              disabled={saving}
              className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {saving ? 'Adding...' : '+ Add Rule'}
            </button>
          </div>
        </form>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading block rules...</div>
        ) : blocks.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">No block rules configured.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Type</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Match Scope</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Vendor</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Action</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Status</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Remark</th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-600">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {blocks.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-bold text-xs text-indigo-700">{b.block_type}</td>
                    <td className="px-4 py-3 text-xs text-slate-700">
                      {b.user_id ? `User: ${b.user_name || `#${b.user_id}`} ` : ''}
                      {b.operator ? `Op: ${b.operator} ` : ''}
                      {b.min_amount !== null || b.max_amount !== null
                        ? `Amt: ₹${b.min_amount ?? 0} - ₹${b.max_amount ?? '∞'}`
                        : !b.user_id && !b.operator
                        ? 'Global'
                        : ''}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">
                      {b.vendor_id ? `#${b.vendor_id} ${b.vendor_name || ''}` : 'All Vendors'}
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-800">
                        {b.action}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleActive(b)}
                        className={`rounded-full px-2.5 py-0.5 text-xs font-bold border ${
                          b.is_active
                            ? 'border-emerald-300 bg-emerald-100 text-emerald-800'
                            : 'border-slate-300 bg-slate-100 text-slate-600'
                        }`}
                      >
                        {b.is_active ? 'ACTIVE' : 'PAUSED'}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">{b.remark || '-'}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleDelete(b)}
                        className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
