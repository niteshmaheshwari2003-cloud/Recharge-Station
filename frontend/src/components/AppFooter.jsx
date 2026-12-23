import { useState } from 'react';

const POLICY_DETAILS = {
  privacy: {
    title: 'Privacy Policy — Recharge Station',
    body: 'Recharge Station collects only essential account, KYC, wallet ledger, and transaction routing records required to process B2B telecom and DTH recharges, comply with GST invoicing, and protect accounts with 2FA and IP access logs. Account data is never sold to third parties.',
  },
  terms: {
    title: 'Terms & Conditions — Recharge Station',
    body: 'All wallet loads, virtual account (IMPS/NEFT/RTGS) transfers, commissions, and recharge API transactions are governed by Recharge Station settlement rules. Pending transactions are reconciled via automated vendor status checks, and confirmed failures are refunded atomically to the retailer wallet.',
  },
  support: {
    title: 'Support — Recharge Station',
    body: 'Need assistance with a pending recharge, dispute, fund request, or API setup? Raise a dispute directly from your transaction console or contact our B2B NOC desk during operational hours (08:00 AM – 10:00 PM IST, Monday–Sunday).',
  },
};

export default function AppFooter() {
  const [activeDoc, setActiveDoc] = useState(null);
  const modalContent = activeDoc ? POLICY_DETAILS[activeDoc] : null;

  return (
    <>
      <footer className="w-full border-t border-slate-200 bg-white text-xs text-slate-500">
        <div className="w-full px-4 sm:px-6 py-3 flex flex-col sm:flex-row items-center justify-between gap-2">
          <div>Copyright &copy; 2026 Recharge Station. All rights reserved.</div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setActiveDoc('privacy')}
              className="hover:text-slate-800 hover:underline transition-colors"
            >
              Privacy Policy
            </button>
            <span className="text-slate-300">|</span>
            <button
              type="button"
              onClick={() => setActiveDoc('terms')}
              className="hover:text-slate-800 hover:underline transition-colors"
            >
              Terms &amp; Conditions
            </button>
            <span className="text-slate-300">|</span>
            <button
              type="button"
              onClick={() => setActiveDoc('support')}
              className="hover:text-slate-800 hover:underline transition-colors"
            >
              Support
            </button>
          </div>
        </div>
      </footer>

      {modalContent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-slate-200 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-base font-bold text-slate-900">{modalContent.title}</h3>
              <button
                type="button"
                onClick={() => setActiveDoc(null)}
                className="rounded-lg px-2 py-1 text-xs font-bold text-slate-500 hover:bg-slate-100"
              >
                &times;
              </button>
            </div>
            <p className="text-xs leading-relaxed text-slate-600">{modalContent.body}</p>
            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setActiveDoc(null)}
                className="rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
