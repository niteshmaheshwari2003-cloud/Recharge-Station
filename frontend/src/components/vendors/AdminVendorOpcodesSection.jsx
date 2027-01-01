import { useCallback, useEffect, useState } from 'react';
import client from '../../api/client';
import { getApiErrorMessage } from '../../utils/formatters';

export default function AdminVendorOpcodesSection({
  vendors = [],
  initialVendorId = null,
  onBanner,
}) {
  const [selectedVendorId, setSelectedVendorId] = useState(() => {
    if (initialVendorId) return String(initialVendorId);
    return vendors[0]?.id ? String(vendors[0].id) : '';
  });
  const [mappings, setMappings] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [newOp, setNewOp] = useState({ operator_code: '', vendor_opcode: '' });

  useEffect(() => {
    if (initialVendorId) {
      setSelectedVendorId(String(initialVendorId));
    } else if (!selectedVendorId && vendors[0]?.id) {
      setSelectedVendorId(String(vendors[0].id));
    }
  }, [initialVendorId, vendors, selectedVendorId]);

  const loadOpcodes = useCallback(
    async (vendorId) => {
      if (!vendorId) {
        setMappings([]);
        return;
      }
      setLoading(true);
      try {
        const { data } = await client.get(`/admin/vendors/${vendorId}/opcodes`);
        setMappings(data.opcodes || []);
      } catch (err) {
        onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to load vendor opcodes') });
      } finally {
        setLoading(false);
      }
    },
    [onBanner]
  );

  useEffect(() => {
    if (selectedVendorId) {
      loadOpcodes(selectedVendorId);
    }
  }, [selectedVendorId, loadOpcodes]);

  function handleRowChange(idx, field, val) {
    setMappings((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [field]: val } : row))
    );
  }

  function handleAddRow(e) {
    e.preventDefault();
    const opCode = newOp.operator_code.trim().toUpperCase();
    const vCode = newOp.vendor_opcode.trim();
    if (!opCode || !vCode) return;
    if (mappings.some((m) => String(m.operator_code).toUpperCase() === opCode)) {
      setMappings((prev) =>
        prev.map((m) =>
          String(m.operator_code).toUpperCase() === opCode
            ? { ...m, vendor_opcode: vCode, is_active: true }
            : m
        )
      );
    } else {
      setMappings((prev) => [...prev, { operator_code: opCode, vendor_opcode: vCode, is_active: true }]);
    }
    setNewOp({ operator_code: '', vendor_opcode: '' });
  }

  async function handleSaveAll() {
    if (!selectedVendorId || mappings.length === 0) return;
    setSaving(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.put(`/admin/vendors/${selectedVendorId}/opcodes`, {
        mappings: mappings.map((m) => ({
          operator_code: m.operator_code,
          vendor_opcode: m.vendor_opcode,
          is_active: Boolean(m.is_active),
        })),
      });
      setMappings(data.opcodes || mappings);
      onBanner?.({
        type: 'success',
        text: data.message || 'Vendor opcode mappings saved.',
      });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to save vendor opcodes') });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-white p-5 border border-slate-200 shadow-sm flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">Vendor Opcode Mapping ([OOO])</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Map Recharge Station operator codes to each third-party vendor&apos;s specific API opcodes (used to replace{' '}
            <code className="font-mono font-bold text-indigo-700">[OOO]</code> at runtime).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Select Vendor
            </label>
            <select
              value={selectedVendorId}
              onChange={(e) => setSelectedVendorId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold min-w-[220px]"
            >
              <option value="">-- Choose Vendor --</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  #{v.id} - {v.name} ({v.vendor_type || 'WebApi'})
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            disabled={saving || !selectedVendorId || mappings.length === 0}
            onClick={handleSaveAll}
            className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-bold text-white hover:bg-blue-800 disabled:opacity-50 mt-4"
          >
            {saving ? 'Saving...' : 'Save Opcode Mappings'}
          </button>
        </div>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">
            Loading vendor opcode mappings...
          </div>
        ) : !selectedVendorId ? (
          <div className="py-10 text-center text-sm text-slate-500">
            Select a vendor above to configure operator codes.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs sm:text-sm">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">
                      Platform Operator
                    </th>
                    <th className="px-4 py-3 text-left font-semibold text-slate-600">
                      Vendor API Opcode ([OOO])
                    </th>
                    <th className="px-4 py-3 text-center font-semibold text-slate-600">Active?</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {mappings.map((row, idx) => (
                    <tr key={row.operator_code} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono font-bold text-slate-800">
                        {row.operator_code}
                      </td>
                      <td className="px-4 py-2.5">
                        <input
                          type="text"
                          value={row.vendor_opcode}
                          onChange={(e) => handleRowChange(idx, 'vendor_opcode', e.target.value)}
                          placeholder="e.g., RJIO or AT or 12"
                          className="w-full max-w-xs rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
                        />
                      </td>
                      <td className="px-4 py-2.5 text-center">
                        <input
                          type="checkbox"
                          checked={Boolean(row.is_active)}
                          onChange={(e) => handleRowChange(idx, 'is_active', e.target.checked)}
                          className="rounded border-slate-300 text-emerald-600"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <form
              onSubmit={handleAddRow}
              className="border-t border-slate-200 bg-slate-50 px-4 py-3 flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                value={newOp.operator_code}
                onChange={(e) =>
                  setNewOp((p) => ({ ...p, operator_code: e.target.value.toUpperCase() }))
                }
                placeholder="Platform Code (e.g. JIO)"
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono"
              />
              <input
                type="text"
                value={newOp.vendor_opcode}
                onChange={(e) => setNewOp((p) => ({ ...p, vendor_opcode: e.target.value }))}
                placeholder="Vendor Opcode (e.g. 11)"
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono"
              />
              <button
                type="submit"
                className="rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100"
              >
                + Add / Update Row
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
