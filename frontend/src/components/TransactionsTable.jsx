import StatusBadge from './StatusBadge';
import { formatDateTime, formatINR } from '../utils/formatters';

export default function TransactionsTable({
  transactions,
  showUser = false,
  loading = false,
  renderAction = null,
}) {
  if (loading) {
    return <div className="py-10 text-center text-sm text-slate-500">Loading transactions...</div>;
  }

  if (!transactions || transactions.length === 0) {
    return <div className="py-10 text-center text-sm text-slate-500">No transactions found.</div>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-slate-200 text-sm">
        <thead className="bg-slate-50">
          <tr>
            <th className="px-4 py-3 text-left font-semibold text-slate-600">Txn ID</th>
            {showUser && (
              <th className="px-4 py-3 text-left font-semibold text-slate-600">Retailer</th>
            )}
            <th className="px-4 py-3 text-left font-semibold text-slate-600">Mobile</th>
            <th className="px-4 py-3 text-left font-semibold text-slate-600">Operator</th>
            <th className="px-4 py-3 text-right font-semibold text-slate-600">Amount</th>
            <th className="px-4 py-3 text-left font-semibold text-slate-600">Status</th>
            <th className="px-4 py-3 text-left font-semibold text-slate-600">Op Ref ID</th>
            <th className="px-4 py-3 text-left font-semibold text-slate-600">Created</th>
            {renderAction && (
              <th className="px-4 py-3 text-right font-semibold text-slate-600">Action</th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 bg-white">
          {transactions.map((txn) => (
            <tr key={txn.txn_id} className="hover:bg-slate-50">
              <td className="px-4 py-3 font-mono text-xs text-slate-800">{txn.txn_id}</td>
              {showUser && (
                <td className="px-4 py-3 text-slate-700">
                  <div className="font-medium">{txn.user_name || `User #${txn.user_id}`}</div>
                  {txn.user_email && (
                    <div className="text-xs text-slate-400">{txn.user_email}</div>
                  )}
                </td>
              )}
              <td className="px-4 py-3 font-medium text-slate-800">{txn.mobile}</td>
              <td className="px-4 py-3 text-slate-700">{txn.operator}</td>
              <td className="px-4 py-3 text-right font-semibold text-slate-900">
                {formatINR(txn.amount)}
              </td>
              <td className="px-4 py-3">
                <StatusBadge status={txn.status} />
              </td>
              <td className="px-4 py-3 font-mono text-xs text-slate-500">
                {txn.op_ref_id || '-'}
              </td>
              <td className="px-4 py-3 text-xs text-slate-500">
                {formatDateTime(txn.created_at)}
              </td>
              {renderAction && (
                <td className="px-4 py-3 text-right whitespace-nowrap">{renderAction(txn)}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
