import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import client from '../api/client';
import { useAuth } from '../context/AuthContext';
import { getApiErrorMessage } from '../utils/formatters';
import { getOptionalGpsCoordinates } from '../utils/geolocation';
import AppFooter from '../components/AppFooter';

export default function LoginPage() {
  const { user, login, sendLoginEmailOtp, verifyTwoFactor } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [tempToken, setTempToken] = useState('');
  const [availableMethods, setAvailableMethods] = useState({ totp: false, emailOtp: false });
  const [activeMethod, setActiveMethod] = useState('totp');
  const [otp, setOtp] = useState('');
  const [sendingOtp, setSendingOtp] = useState(false);

  // Forgot / Reset Password flow
  const [forgotMode, setForgotMode] = useState(false);
  const [resetOtpSent, setResetOtpSent] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetOtp, setResetOtp] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');

  const [infoMsg, setInfoMsg] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (user) {
    return <Navigate to={user.role === 'ADMIN' ? '/admin' : '/user'} replace />;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    setSubmitting(true);
    try {
      const coords = await getOptionalGpsCoordinates(3000);
      const result = await login(email, password, coords);
      if (result.requires2FA) {
        const methods = result.methods || { totp: true, emailOtp: false };
        setTempToken(result.tempToken);
        setAvailableMethods(methods);
        setActiveMethod(methods.totp ? 'totp' : 'email');
        setOtp('');
      } else {
        navigate(
          result.user.role === 'ADMIN'
            ? '/admin'
            : String(result.user.kyc_status || '').toUpperCase() === 'APPROVED'
              ? '/user'
              : '/user/kyc',
          { replace: true }
        );
      }
    } catch (err) {
      setError(getApiErrorMessage(err, 'Invalid credentials'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSendEmailOtp() {
    setError('');
    setInfoMsg('');
    setSendingOtp(true);
    try {
      const res = await sendLoginEmailOtp(tempToken);
      setInfoMsg(res.message || 'OTP sent to your registered email.');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to send Email OTP'));
    } finally {
      setSendingOtp(false);
    }
  }

  async function handleVerify2FA(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const coords = await getOptionalGpsCoordinates(3000);
      const loggedInUser = await verifyTwoFactor(tempToken, otp, activeMethod, coords);
      navigate(
        loggedInUser.role === 'ADMIN'
          ? '/admin'
          : String(loggedInUser.kyc_status || '').toUpperCase() === 'APPROVED'
            ? '/user'
            : '/user/kyc',
        { replace: true }
      );
    } catch (err) {
      setError(getApiErrorMessage(err, 'Invalid verification code'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRequestResetOtp(e) {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    setSubmitting(true);
    try {
      const coords = await getOptionalGpsCoordinates(3000);
      const payload = { email: resetEmail.trim() };
      if (coords) {
        payload.latitude = coords.latitude;
        payload.longitude = coords.longitude;
      }
      const { data } = await client.post('/auth/forgot-password', payload);
      setResetOtpSent(true);
      setInfoMsg(data.message || 'Password reset OTP sent to your registered email.');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to send password reset OTP'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmResetPassword(e) {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    setSubmitting(true);
    try {
      const coords = await getOptionalGpsCoordinates(3000);
      const payload = {
        email: resetEmail.trim(),
        otp: resetOtp.trim(),
        new_password: resetNewPassword,
      };
      if (coords) {
        payload.latitude = coords.latitude;
        payload.longitude = coords.longitude;
      }
      const { data } = await client.post('/auth/reset-password', payload);
      setForgotMode(false);
      setResetOtpSent(false);
      setResetOtp('');
      setResetNewPassword('');
      setEmail(resetEmail.trim());
      setInfoMsg(data.message || 'Password reset successfully. Please sign in.');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to reset password'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-100">
      <div className="flex-1 flex items-center justify-center px-4 py-8">
        <div className="w-full max-w-md rounded-2xl bg-white p-8 shadow-lg border border-slate-200">
        <div className="mb-6">
          <span className="inline-block rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
            Recharge Station
          </span>
          <h1 className="mt-3 text-2xl font-bold text-slate-900">
            {forgotMode
              ? 'Reset Your Password'
              : tempToken
                ? 'Two-Factor Verification'
                : 'Sign in to your account'}
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {forgotMode
              ? 'Request a 6-digit OTP on your registered email to set a new password.'
              : tempToken
                ? 'Complete verification using an enabled 2FA method.'
                : 'Access your Admin control center or Partner portal.'}
          </p>
        </div>

        {error && (
          <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
            {error}
          </div>
        )}

        {infoMsg && (
          <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            {infoMsg}
          </div>
        )}

        {forgotMode ? (
          !resetOtpSent ? (
            <form onSubmit={handleRequestResetOtp} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Registered Email
                </label>
                <input
                  type="email"
                  required
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  placeholder="user@example.com"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {submitting ? 'Sending OTP...' : 'Send Reset OTP'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setForgotMode(false);
                  setError('');
                  setInfoMsg('');
                }}
                className="w-full rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Back to Login
              </button>
            </form>
          ) : (
            <form onSubmit={handleConfirmResetPassword} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  6-Digit Reset OTP
                </label>
                <input
                  type="text"
                  required
                  value={resetOtp}
                  onChange={(e) => setResetOtp(e.target.value)}
                  placeholder="123456"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tracking-wider focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  New Password (min 6 characters)
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={resetNewPassword}
                  onChange={(e) => setResetNewPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {submitting ? 'Updating Password...' : 'Reset Password'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setResetOtpSent(false);
                  setForgotMode(false);
                  setError('');
                  setInfoMsg('');
                }}
                className="w-full rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Back to Login
              </button>
            </form>
          )
        ) : !tempToken ? (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@example.com"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-sm font-medium text-slate-700">Password</label>
                <button
                  type="button"
                  onClick={() => {
                    setForgotMode(true);
                    setResetOtpSent(false);
                    setResetEmail(email);
                    setError('');
                    setInfoMsg('');
                  }}
                  className="text-xs font-semibold text-indigo-600 hover:text-indigo-700"
                >
                  Forgot Password?
                </button>
              </div>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {submitting ? 'Signing in...' : 'Sign In'}
            </button>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1">
              {availableMethods.totp && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveMethod('totp');
                    setOtp('');
                    setError('');
                    setInfoMsg('');
                  }}
                  className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                    activeMethod === 'totp'
                      ? 'bg-white text-indigo-700 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Google Authenticator
                </button>
              )}
              {availableMethods.emailOtp && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveMethod('email');
                    setOtp('');
                    setError('');
                  }}
                  className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                    activeMethod === 'email'
                      ? 'bg-white text-indigo-700 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Email OTP
                </button>
              )}
            </div>

            {activeMethod === 'email' && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex items-center justify-between gap-3">
                <span className="text-xs text-slate-600">
                  Receive a 6-digit one-time code via email.
                </span>
                <button
                  type="button"
                  disabled={sendingOtp}
                  onClick={handleSendEmailOtp}
                  className="shrink-0 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {sendingOtp ? 'Sending...' : 'Send OTP to Email'}
                </button>
              </div>
            )}

            <form onSubmit={handleVerify2FA} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  {activeMethod === 'email'
                    ? '6-Digit Email OTP'
                    : '6-Digit Authenticator Code / Backup Code'}
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                  placeholder={activeMethod === 'email' ? '123456' : '123456 or XXXX-XXXX'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tracking-wider focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {submitting ? 'Verifying...' : 'Verify & Sign In'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setTempToken('');
                  setOtp('');
                  setError('');
                  setInfoMsg('');
                }}
                className="w-full rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Back to Login
              </button>
            </form>
          </div>
        )}

        <p className="mt-6 text-center text-sm text-slate-600">
          New partner?{' '}
          <Link to="/register" className="font-semibold text-indigo-600 hover:text-indigo-700">
            Create an account
          </Link>
        </p>
        </div>
      </div>
      <AppFooter />
    </div>
  );
}
