import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import client from '../api/client';
import { useAuth } from '../context/AuthContext';
import StatusBadge from './StatusBadge';
import { formatDateTime, getApiErrorMessage } from '../utils/formatters';

export default function TwoFactorSettingsSection({ onBanner }) {
  const { user, refreshUser, logoutAllDevices } = useAuth();
  const navigate = useNavigate();
  const [logoutAllBusy, setLogoutAllBusy] = useState(false);
  const isEnabled = Boolean(user?.two_factor_enabled);
  const emailOtpEnabled = Boolean(user?.email_otp_enabled);

  const [setupData, setSetupData] = useState(null);
  const [verifyOtp, setVerifyOtp] = useState('');
  const [disableOtp, setDisableOtp] = useState('');
  const [backupCodes, setBackupCodes] = useState([]);
  const [copiedKey, setCopiedKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [emailBusy, setEmailBusy] = useState(false);

  const [newEmail, setNewEmail] = useState('');
  const [pendingUpdateEmail, setPendingUpdateEmail] = useState('');
  const [emailUpdateOtp, setEmailUpdateOtp] = useState('');
  const [emailUpdateBusy, setEmailUpdateBusy] = useState(false);
  const [securityLogs, setSecurityLogs] = useState([]);
  const [logsLoading, setLogsLoading] = useState(true);

  const loadSecurityLogs = useCallback(async () => {
    setLogsLoading(true);
    try {
      const { data } = await client.get('/auth/security-logs');
      setSecurityLogs(data.logs || []);
    } catch {
      // Ignore silent load error
    } finally {
      setLogsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSecurityLogs();
  }, [loadSecurityLogs]);

  async function copyText(key, text) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 2000);
    } catch {
      // Ignore clipboard failure
    }
  }

  async function handleStartSetup() {
    setBusy(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.post('/2fa/setup');
      setSetupData({
        qrCodeDataUrl: data.qrCodeDataUrl,
        manualEntryKey: data.manualEntryKey,
      });
      setVerifyOtp('');
      setBackupCodes([]);
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Failed to start 2FA setup') });
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyEnable(e) {
    e.preventDefault();
    setBusy(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.post('/2fa/verify-enable', { token: verifyOtp });
      setBackupCodes(data.backupCodes || []);
      setSetupData(null);
      setVerifyOtp('');
      await refreshUser();
      onBanner?.({
        type: 'success',
        text: 'Google Authenticator 2FA is now ENABLED. Save your backup recovery codes.',
      });
    } catch (err) {
      onBanner?.({ type: 'error', text: getApiErrorMessage(err, 'Invalid authenticator code') });
    } finally {
      setBusy(false);
    }
  }

  async function handleDisable(e) {
    e.preventDefault();
    setBusy(true);
    onBanner?.({ type: '', text: '' });
    try {
      await client.post('/2fa/disable', { token: disableOtp });
      setDisableOtp('');
      setBackupCodes([]);
      await refreshUser();
      onBanner?.({
        type: 'success',
        text: 'Two-factor authentication has been disabled.',
      });
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, 'Failed to disable 2FA'),
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleEmailOtp() {
    setEmailBusy(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.post('/2fa/email-otp/toggle', {
        enabled: !emailOtpEnabled,
      });
      await refreshUser();
      onBanner?.({
        type: 'success',
        text: data.email_otp_enabled
          ? 'Email OTP login protection is now ENABLED.'
          : 'Email OTP login protection has been DISABLED.',
      });
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, 'Failed to toggle Email OTP protection'),
      });
    } finally {
      setEmailBusy(false);
    }
  }

  async function handleSendEmailUpdateOtp(e) {
    e.preventDefault();
    const trimmed = newEmail.trim().toLowerCase();
    if (!trimmed) return;
    setEmailUpdateBusy(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.post('/2fa/email/send-update-otp', {
        new_email: trimmed,
      });
      setPendingUpdateEmail(trimmed);
      setEmailUpdateOtp('');
      onBanner?.({
        type: 'success',
        text: data.message || `Verification OTP sent to ${trimmed}.`,
      });
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, 'Failed to send verification OTP'),
      });
    } finally {
      setEmailUpdateBusy(false);
    }
  }

  async function handleVerifyEmailUpdate(e) {
    e.preventDefault();
    if (!pendingUpdateEmail) return;
    setEmailUpdateBusy(true);
    onBanner?.({ type: '', text: '' });
    try {
      const { data } = await client.post('/2fa/email/verify-update', {
        new_email: pendingUpdateEmail,
        otp: emailUpdateOtp.trim(),
      });
      await refreshUser();
      setNewEmail('');
      setPendingUpdateEmail('');
      setEmailUpdateOtp('');
      onBanner?.({
        type: 'success',
        text: data.message || 'Security email updated successfully.',
      });
    } catch (err) {
      onBanner?.({
        type: 'error',
        text: getApiErrorMessage(err, 'Invalid or expired verification OTP'),
      });
    } finally {
      setEmailUpdateBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-white p-6 border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="text-base font-bold text-slate-900">Security / OTP Email ID</h2>
              <StatusBadge status={user?.email ? 'REGISTERED' : 'NOT SET'} />
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Current Registered Email:{' '}
              <span className="font-semibold text-slate-800">
                {user?.email || 'No email address registered'}
              </span>
            </p>
          </div>
        </div>

        <form onSubmit={handleSendEmailUpdateOtp} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Add / Change Email
            </label>
            <input
              type="email"
              required
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="new-security-email@example.com"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={emailUpdateBusy}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {emailUpdateBusy && !pendingUpdateEmail ? 'Sending...' : 'Send OTP'}
          </button>
        </form>

        {pendingUpdateEmail && (
          <form
            onSubmit={handleVerifyEmailUpdate}
            className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 space-y-3"
          >
            <div className="text-xs text-indigo-900">
              Enter the 6-digit OTP sent to{' '}
              <span className="font-semibold">{pendingUpdateEmail}</span> to verify and save your
              new Security Email.
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={emailUpdateOtp}
                onChange={(e) => setEmailUpdateOtp(e.target.value)}
                placeholder="6-digit OTP"
                className="w-44 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono tracking-widest focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={emailUpdateBusy}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {emailUpdateBusy ? 'Verifying...' : 'Verify & Save Email'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingUpdateEmail('');
                  setEmailUpdateOtp('');
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>

      <div className="rounded-xl bg-white p-6 border border-slate-200 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="text-base font-bold text-slate-900">
                Google Authenticator (TOTP 2FA)
              </h2>
              <StatusBadge status={isEnabled ? 'ENABLED' : 'DISABLED'} />
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Protect your account sign-ins with a 6-digit verification code from Google Authenticator or any TOTP app.
            </p>
          </div>

          {!isEnabled && !setupData && (
            <button
              type="button"
              disabled={busy}
              onClick={handleStartSetup}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {busy ? 'Generating...' : 'Enable Google Authenticator'}
            </button>
          )}
        </div>

        {!isEnabled && setupData && (
          <div className="mt-6 border-t border-slate-200 pt-6 grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
            <div className="flex flex-col items-center rounded-xl border border-slate-200 bg-slate-50 p-5">
              <img
                src={setupData.qrCodeDataUrl}
                alt="Google Authenticator QR Code"
                className="h-48 w-48 rounded-lg bg-white p-2 border border-slate-200"
              />
              <div className="mt-4 w-full">
                <div className="text-xs font-semibold text-slate-600 mb-1">
                  Manual Entry Key
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 truncate rounded-lg bg-white border border-slate-200 px-3 py-1.5 font-mono text-xs text-slate-900">
                    {setupData.manualEntryKey}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyText('manual', setupData.manualEntryKey)}
                    className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    {copiedKey === 'manual' ? 'Copied!' : 'Copy'}
                  </button>
                </div>
              </div>
            </div>

            <form onSubmit={handleVerifyEnable} className="space-y-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Step 2: Verify Authenticator Code
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Scan the QR code in Google Authenticator and enter the 6-digit code shown to activate 2FA.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  6-Digit Code
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={verifyOtp}
                  onChange={(e) => setVerifyOtp(e.target.value)}
                  placeholder="123456"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tracking-widest focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {busy ? 'Verifying...' : 'Verify & Activate'}
                </button>
                <button
                  type="button"
                  onClick={() => setSetupData(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        )}

        {backupCodes.length > 0 && (
          <div className="mt-6 rounded-xl border border-amber-300 bg-amber-50 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-amber-950">
                  Backup Recovery Codes (One-Time Use)
                </h3>
                <p className="text-xs text-amber-800 mt-0.5">
                  Store these 6 recovery codes securely. Each code can be used once if you lose access to your authenticator app.
                </p>
              </div>
              <button
                type="button"
                onClick={() => copyText('backups', backupCodes.join('\n'))}
                className="rounded-lg bg-amber-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-950"
              >
                {copiedKey === 'backups' ? 'Copied All!' : 'Copy All Codes'}
              </button>
            </div>
            <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 gap-2">
              {backupCodes.map((code) => (
                <div
                  key={code}
                  className="rounded-lg bg-white border border-amber-200 px-3 py-2 text-center font-mono text-xs font-bold text-slate-900"
                >
                  {code}
                </div>
              ))}
            </div>
          </div>
        )}

        {isEnabled && (
          <form onSubmit={handleDisable} className="mt-6 border-t border-slate-200 pt-5 max-w-md space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Disable Two-Factor Authentication</h3>
            <p className="text-xs text-slate-500">
              Enter your current 6-digit authenticator code (or a backup recovery code) to turn off 2FA.
            </p>
            <div className="flex items-center gap-2">
              <input
                type="text"
                required
                value={disableOtp}
                onChange={(e) => setDisableOtp(e.target.value)}
                placeholder="6-digit code or XXXX-XXXX"
                className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:border-rose-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {busy ? 'Disabling...' : 'Disable 2FA'}
              </button>
            </div>
          </form>
        )}
      </div>

      <div className="rounded-xl bg-white p-6 border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-base font-bold text-slate-900">Email OTP Login Protection</h2>
            <StatusBadge status={emailOtpEnabled ? 'ENABLED' : 'DISABLED'} />
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Require a 6-digit one-time code sent to{' '}
            <span className="font-semibold text-slate-700">{user?.email || 'no email set'}</span>{' '}
            during login.
          </p>
        </div>

        <button
          type="button"
          disabled={emailBusy || !user?.email}
          onClick={handleToggleEmailOtp}
          className={`rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 ${
            emailOtpEnabled
              ? 'bg-rose-600 hover:bg-rose-700'
              : 'bg-indigo-600 hover:bg-indigo-700'
          }`}
        >
          {emailBusy
            ? 'Updating...'
            : emailOtpEnabled
            ? 'Disable Email OTP'
            : 'Enable Email OTP'}
        </button>
      </div>

      <div className="rounded-xl bg-white p-6 border border-rose-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">Session Security</h2>
          <p className="mt-1 text-xs text-slate-500">
            Immediately invalidate all active JWT login sessions across all browsers and devices.
          </p>
        </div>

        <button
          type="button"
          disabled={logoutAllBusy}
          onClick={async () => {
            if (!window.confirm('Sign out from all active browsers and devices immediately?')) {
              return;
            }
            setLogoutAllBusy(true);
            try {
              await logoutAllDevices();
              navigate('/login', { replace: true });
            } catch (err) {
              onBanner?.({
                type: 'error',
                text: getApiErrorMessage(err, 'Failed to invalidate all sessions'),
              });
              setLogoutAllBusy(false);
            }
          }}
          className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
        >
          {logoutAllBusy ? 'Signing Out All...' : 'Logout All Devices'}
        </button>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900">Recent Login & Security Locations</h2>
            <p className="text-xs text-slate-500">
              IP addresses, city/region lookups, and optional GPS coordinates recorded on sign-ins and password resets.
            </p>
          </div>
          <button
            type="button"
            onClick={loadSecurityLogs}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Refresh
          </button>
        </div>

        {logsLoading ? (
          <div className="py-8 text-center text-sm text-slate-500">Loading security logs...</div>
        ) : securityLogs.length === 0 ? (
          <div className="py-8 text-center text-sm text-slate-500">No login history recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 whitespace-nowrap">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Time</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Activity</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">IP Address</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Location</th>
                  <th className="px-4 py-3 text-left font-semibold text-slate-600">Coordinates</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {securityLogs.map((log) => {
                  const locText =
                    [log.city, log.region, log.country].filter(Boolean).join(', ') || '-';
                  const hasCoords = log.latitude !== null && log.longitude !== null;
                  return (
                    <tr key={log.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                        {formatDateTime(log.created_at)}
                      </td>
                      <td className="px-4 py-3 text-slate-800">{log.description}</td>
                      <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                        {log.ip_address || '-'}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="text-slate-700 mr-1.5">{locText}</span>
                        <span
                          className={`inline-flex rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                            log.location_source === 'GPS'
                              ? 'bg-emerald-100 text-emerald-800'
                              : log.location_source === 'IP'
                                ? 'bg-sky-100 text-sky-800'
                                : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {log.location_source}
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {hasCoords ? (
                          <a
                            href={`https://www.google.com/maps?q=${log.latitude},${log.longitude}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-mono font-semibold text-indigo-600 hover:underline"
                          >
                            {Number(log.latitude).toFixed(4)}, {Number(log.longitude).toFixed(4)} ↗
                          </a>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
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
