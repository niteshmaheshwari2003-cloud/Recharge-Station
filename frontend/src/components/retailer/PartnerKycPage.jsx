import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import client from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import AppFooter from '../AppFooter';
import { formatDateTime } from '../../utils/formatDateTime';
import { getApiErrorMessage } from '../../utils/formatters';

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.pdf'];

const DOC_LABELS = {
  aadhaar_front: 'Aadhaar Front',
  aadhaar_back: 'Aadhaar Back',
  pan_card: 'PAN Card',
  gst_certificate: 'GST Certificate',
  cancelled_cheque: 'Cancelled Cheque / Shop Proof',
};

function isAllowedFile(file) {
  if (!file) return { ok: true };
  const name = String(file.name || '').toLowerCase();
  const hasExt = ALLOWED_EXTENSIONS.some((ext) => name.endsWith(ext));
  if (!hasExt) {
    return { ok: false, message: `${file.name}: Only JPG, PNG, and PDF files are allowed.` };
  }
  if (file.size > MAX_FILE_BYTES) {
    return { ok: false, message: `${file.name}: File must be 5 MB or smaller.` };
  }
  return { ok: true };
}

export default function PartnerKycPage() {
  const { user, logout, refreshUser } = useAuth();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [banner, setBanner] = useState({ type: '', text: '' });

  const [kycStatus, setKycStatus] = useState(
    String(user?.kyc_status || 'PENDING').toLowerCase()
  );
  const [rejectionReason, setRejectionReason] = useState(user?.kyc_rejection_reason || '');
  const [kycRecord, setKycRecord] = useState(null);

  const [businessName, setBusinessName] = useState(user?.company_name || user?.name || '');
  const [entityType, setEntityType] = useState('Proprietorship');
  const [aadhaarNumber, setAadhaarNumber] = useState('');
  const [panNumber, setPanNumber] = useState('');
  const [gstNumber, setGstNumber] = useState('');

  const [files, setFiles] = useState({
    aadhaar_front: null,
    aadhaar_back: null,
    pan_card: null,
    gst_certificate: null,
    cancelled_cheque: null,
  });

  const [previewDoc, setPreviewDoc] = useState(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const fetchKycStatus = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const [{ data }, updatedUser] = await Promise.all([
          client.get('/kyc/status'),
          refreshUser(),
        ]);

        const nextStatus = String(
          data?.kyc_status || updatedUser?.kyc_status || 'PENDING'
        ).toLowerCase();
        setKycStatus(nextStatus);
        setRejectionReason(data?.kyc_rejection_reason || data?.kyc?.rejection_reason || '');
        setKycRecord(data?.kyc || null);

        if (data?.kyc) {
          setBusinessName((prev) => data.kyc.business_name || prev);
          setEntityType(data.kyc.entity_type || 'Proprietorship');
          setAadhaarNumber(data.kyc.aadhaar_number || '');
          setPanNumber(data.kyc.pan_number || '');
          setGstNumber(data.kyc.gst_number || '');
        }

        if (nextStatus === 'approved') {
          navigate('/user', { replace: true });
        }
      } catch (err) {
        setBanner({ type: 'error', text: getApiErrorMessage(err, 'Failed to load KYC status') });
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [navigate, refreshUser]
  );

  useEffect(() => {
    fetchKycStatus(false);
  }, [fetchKycStatus]);

  useEffect(() => {
    return () => {
      if (previewDoc?.objectUrl) {
        URL.revokeObjectURL(previewDoc.objectUrl);
      }
    };
  }, [previewDoc]);

  function handleFileChange(field, fileList) {
    const selected = fileList?.[0] || null;
    if (!selected) {
      setFiles((prev) => ({ ...prev, [field]: null }));
      return;
    }
    const validation = isAllowedFile(selected);
    if (!validation.ok) {
      setBanner({ type: 'error', text: validation.message });
      return;
    }
    setBanner({ type: '', text: '' });
    setFiles((prev) => ({ ...prev, [field]: selected }));
  }

  async function handleOpenDocument(docField) {
    if (!kycRecord?.user_id) return;
    setLoadingPreview(true);
    try {
      const response = await client.get(`/kyc/documents/${kycRecord.user_id}/${docField}`, {
        responseType: 'blob',
      });
      if (previewDoc?.objectUrl) {
        URL.revokeObjectURL(previewDoc.objectUrl);
      }
      const mimeType = response.headers['content-type'] || response.data?.type || 'application/octet-stream';
      const objectUrl = URL.createObjectURL(response.data);
      setPreviewDoc({
        label: DOC_LABELS[docField] || docField,
        objectUrl,
        mimeType,
      });
    } catch (err) {
      setBanner({ type: 'error', text: getApiErrorMessage(err, 'Failed to load KYC document') });
    } finally {
      setLoadingPreview(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setBanner({ type: '', text: '' });

    const cleanBusiness = businessName.trim();
    const cleanAadhaar = aadhaarNumber.replace(/[\s-]/g, '').trim();
    const cleanPan = panNumber.trim().toUpperCase();
    const cleanGst = gstNumber.trim().toUpperCase();

    if (!cleanBusiness) {
      setBanner({ type: 'error', text: 'Business / Company Name is required.' });
      return;
    }
    if (!/^\d{12}$/.test(cleanAadhaar)) {
      setBanner({ type: 'error', text: 'Please enter a valid 12-digit Aadhaar Number.' });
      return;
    }
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(cleanPan)) {
      setBanner({
        type: 'error',
        text: 'Please enter a valid 10-character PAN Number (e.g. ABCDE1234F).',
      });
      return;
    }
    if ((entityType === 'Partnership' || entityType === 'Pvt Ltd') && !cleanGst) {
      setBanner({
        type: 'error',
        text: `GST Number is required for ${entityType} entities.`,
      });
      return;
    }

    const hasAadhaarFront = Boolean(files.aadhaar_front || kycRecord?.documents?.aadhaar_front);
    const hasAadhaarBack = Boolean(files.aadhaar_back || kycRecord?.documents?.aadhaar_back);
    const hasPanCard = Boolean(files.pan_card || kycRecord?.documents?.pan_card);

    if (!hasAadhaarFront || !hasAadhaarBack) {
      setBanner({
        type: 'error',
        text: 'Please upload both Aadhaar Front and Aadhaar Back documents.',
      });
      return;
    }
    if (!hasPanCard) {
      setBanner({ type: 'error', text: 'Please upload your PAN Card document.' });
      return;
    }

    const formData = new FormData();
    formData.append('business_name', cleanBusiness);
    formData.append('entity_type', entityType);
    formData.append('aadhaar_number', cleanAadhaar);
    formData.append('pan_number', cleanPan);
    if (cleanGst) formData.append('gst_number', cleanGst);

    for (const field of Object.keys(files)) {
      if (files[field]) {
        formData.append(field, files[field]);
      }
    }

    setSubmitting(true);
    try {
      const { data } = await client.post('/kyc/submit', formData);
      setKycStatus(String(data.kyc_status || 'SUBMITTED').toLowerCase());
      setRejectionReason('');
      setKycRecord(data.kyc || null);
      setFiles({
        aadhaar_front: null,
        aadhaar_back: null,
        pan_card: null,
        gst_certificate: null,
        cancelled_cheque: null,
      });
      setBanner({
        type: 'success',
        text: data.message || 'KYC submitted successfully and is currently under review.',
      });
      await refreshUser();
    } catch (err) {
      setBanner({ type: 'error', text: getApiErrorMessage(err, 'Failed to submit KYC') });
    } finally {
      setSubmitting(false);
    }
  }

  const gstRequired = entityType === 'Partnership' || entityType === 'Pvt Ltd';

  return (
    <div className="min-h-screen flex flex-col bg-slate-100">
      <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-700 text-white font-bold text-sm shadow-sm">
            RS
          </div>
          <div>
            <p className="text-base font-bold text-slate-900 leading-tight">Recharge Station</p>
            <p className="text-[11px] text-slate-500">Partner KYC Verification</p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="hidden sm:block text-right">
            <p className="text-xs font-semibold text-slate-800">{user?.name || 'Partner'}</p>
            <p className="text-[11px] text-slate-500">{user?.email || ''}</p>
          </div>
          <span
            className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${
              kycStatus === 'submitted'
                ? 'bg-amber-100 text-amber-800'
                : kycStatus === 'rejected'
                  ? 'bg-rose-100 text-rose-800'
                  : 'bg-slate-200 text-slate-700'
            }`}
          >
            KYC: {kycStatus}
          </span>
          <button
            type="button"
            onClick={() => logout()}
            className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
          >
            Logout
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 py-8">
        {banner.text && (
          <div
            className={`mb-5 rounded-xl border px-4 py-3 text-sm font-medium ${
              banner.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-800'
            }`}
          >
            {banner.text}
          </div>
        )}

        {loading ? (
          <div className="rounded-2xl bg-white border border-slate-200 p-8 text-center text-sm text-slate-500 shadow-sm">
            Checking your Partner KYC verification status...
          </div>
        ) : kycStatus === 'submitted' ? (
          <div className="rounded-2xl bg-white border border-slate-200 p-6 sm:p-8 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
              <div>
                <span className="inline-flex items-center rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">
                  KYC Under Review
                </span>
                <h1 className="mt-3 text-xl font-bold text-slate-900">
                  Your Partner KYC is Pending Admin Approval
                </h1>
                <p className="mt-1 text-sm text-slate-600">
                  Our compliance team is reviewing your documents. Once approved, your Partner
                  Dashboard and financial tools will unlock automatically.
                </p>
              </div>
              <button
                type="button"
                onClick={() => fetchKycStatus(true)}
                disabled={refreshing}
                className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
              >
                {refreshing ? 'Checking...' : 'Refresh Status'}
              </button>
            </div>

            {kycRecord && (
              <div className="mt-6 space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
                    <p className="text-xs font-semibold uppercase text-slate-400">
                      Business / Company
                    </p>
                    <p className="mt-1 font-semibold text-slate-900">{kycRecord.business_name}</p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Entity: {kycRecord.entity_type}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
                    <p className="text-xs font-semibold uppercase text-slate-400">Submitted On</p>
                    <p className="mt-1 font-semibold text-slate-900">
                      {formatDateTime(kycRecord.submitted_at)}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">Status: Under Review</p>
                  </div>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
                    <p className="text-xs font-semibold uppercase text-slate-400">Aadhaar & PAN</p>
                    <p className="mt-1 text-slate-800">
                      Aadhaar: <span className="font-mono font-semibold">{kycRecord.aadhaar_number}</span>
                    </p>
                    <p className="mt-0.5 text-slate-800">
                      PAN: <span className="font-mono font-semibold">{kycRecord.pan_number}</span>
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
                    <p className="text-xs font-semibold uppercase text-slate-400">GST Number</p>
                    <p className="mt-1 font-mono font-semibold text-slate-800">
                      {kycRecord.gst_number || 'Not Provided'}
                    </p>
                  </div>
                </div>

                <div>
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-3">
                    Uploaded Documents
                  </h2>
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(kycRecord.documents || {})
                      .filter(([, url]) => Boolean(url))
                      .map(([field]) => (
                        <button
                          key={field}
                          type="button"
                          onClick={() => handleOpenDocument(field)}
                          disabled={loadingPreview}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          View {DOC_LABELS[field] || field}
                        </button>
                      ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-2xl bg-white border border-slate-200 p-6 sm:p-8 shadow-sm">
            <div className="border-b border-slate-200 pb-5">
              <h1 className="text-xl font-bold text-slate-900">
                Complete Your Partner KYC Verification
              </h1>
              <p className="mt-1 text-sm text-slate-600">
                Submit your business and identity documents to activate your Recharge Station
                Partner account. Accepted files: JPG, PNG, PDF (max 5 MB each).
              </p>
            </div>

            {kycStatus === 'rejected' && (
              <div className="mt-5 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900">
                <p className="font-bold">Previous KYC Submission Rejected</p>
                <p className="mt-1">
                  Reason: {rejectionReason || 'Please review your details and re-submit valid documents.'}
                </p>
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-6 space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Business / Company Name <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={businessName}
                    onChange={(e) => setBusinessName(e.target.value)}
                    placeholder="Acme Telecom Enterprises"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Entity Type <span className="text-rose-600">*</span>
                  </label>
                  <select
                    value={entityType}
                    onChange={(e) => setEntityType(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
                  >
                    <option value="Proprietorship">Proprietorship</option>
                    <option value="Partnership">Partnership</option>
                    <option value="Pvt Ltd">Pvt Ltd</option>
                    <option value="Individual">Individual</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Authorized Person Aadhaar Number <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={14}
                    value={aadhaarNumber}
                    onChange={(e) => setAadhaarNumber(e.target.value)}
                    placeholder="12-digit Aadhaar number"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Personal / Company PAN Number <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={10}
                    value={panNumber}
                    onChange={(e) => setPanNumber(e.target.value.toUpperCase())}
                    placeholder="ABCDE1234F"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono uppercase focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    GST Number{' '}
                    {gstRequired ? (
                      <span className="text-rose-600">* (Required for {entityType})</span>
                    ) : (
                      <span className="text-slate-400">(Optional)</span>
                    )}
                  </label>
                  <input
                    type="text"
                    required={gstRequired}
                    maxLength={15}
                    value={gstNumber}
                    onChange={(e) => setGstNumber(e.target.value.toUpperCase())}
                    placeholder="22ABCDE1234F1Z5"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono uppercase focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
                  />
                </div>
              </div>

              <div className="border-t border-slate-200 pt-5">
                <h2 className="text-sm font-bold text-slate-800 mb-3">Document Uploads</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {[
                    { key: 'aadhaar_front', label: 'Aadhaar Front', required: true },
                    { key: 'aadhaar_back', label: 'Aadhaar Back', required: true },
                    { key: 'pan_card', label: 'PAN Card', required: true },
                    { key: 'gst_certificate', label: 'GST Certificate (Optional)', required: false },
                    {
                      key: 'cancelled_cheque',
                      label: 'Cancelled Cheque / Shop Proof (Optional)',
                      required: false,
                    },
                  ].map((item) => {
                    const existingUrl = kycRecord?.documents?.[item.key];
                    const selectedFile = files[item.key];
                    return (
                      <div
                        key={item.key}
                        className="rounded-xl border border-slate-200 bg-slate-50 p-3.5"
                      >
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <label className="text-xs font-semibold text-slate-700">
                            {item.label}{' '}
                            {item.required && <span className="text-rose-600">*</span>}
                          </label>
                          {existingUrl && !selectedFile && (
                            <button
                              type="button"
                              onClick={() => handleOpenDocument(item.key)}
                              className="text-[11px] font-semibold text-blue-700 hover:underline"
                            >
                              View Existing
                            </button>
                          )}
                        </div>
                        <input
                          type="file"
                          accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
                          onChange={(e) => handleFileChange(item.key, e.target.files)}
                          className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-blue-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-blue-700 hover:file:bg-blue-100"
                        />
                        {selectedFile && (
                          <p className="mt-1.5 text-[11px] text-emerald-700 font-medium truncate">
                            Selected: {selectedFile.name}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-5">
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-xl bg-blue-700 px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 disabled:opacity-60"
                >
                  {submitting
                    ? 'Uploading Documents...'
                    : kycStatus === 'rejected'
                      ? 'Re-submit KYC Documents'
                      : 'Submit KYC for Verification'}
                </button>
              </div>
            </form>
          </div>
        )}
      </main>

      {previewDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 px-4">
          <div className="w-full max-w-3xl rounded-2xl bg-white p-5 shadow-xl border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 mb-4">
              <h3 className="text-sm font-bold text-slate-900">{previewDoc.label}</h3>
              <div className="flex items-center gap-2">
                <a
                  href={previewDoc.objectUrl}
                  download={`${previewDoc.label.replace(/\s+/g, '_')}`}
                  className="rounded-lg border border-slate-300 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Download
                </a>
                <button
                  type="button"
                  onClick={() => {
                    URL.revokeObjectURL(previewDoc.objectUrl);
                    setPreviewDoc(null);
                  }}
                  className="rounded-lg bg-slate-800 px-3 py-1 text-xs font-semibold text-white hover:bg-slate-900"
                >
                  Close
                </button>
              </div>
            </div>
            <div className="max-h-[75vh] overflow-auto flex items-center justify-center bg-slate-100 rounded-xl p-3">
              {previewDoc.mimeType.includes('pdf') ? (
                <iframe
                  title={previewDoc.label}
                  src={previewDoc.objectUrl}
                  className="w-full h-[65vh] rounded-lg border-0"
                />
              ) : (
                <img
                  src={previewDoc.objectUrl}
                  alt={previewDoc.label}
                  className="max-h-[65vh] w-auto rounded-lg object-contain"
                />
              )}
            </div>
          </div>
        </div>
      )}

      <AppFooter />
    </div>
  );
}
