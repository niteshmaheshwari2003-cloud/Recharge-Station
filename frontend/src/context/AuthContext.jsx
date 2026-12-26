import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import client from '../api/client';
import { disconnectSocket } from '../socket';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      const saved = localStorage.getItem('user');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(() => Boolean(localStorage.getItem('token')));

  const persistAuth = useCallback((token, nextUser) => {
    localStorage.setItem('token', token);
    localStorage.setItem('user', JSON.stringify(nextUser));
    setUser(nextUser);
  }, []);

  const clearAuthStorage = useCallback(() => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    localStorage.removeItem('role');
    try {
      sessionStorage.clear();
    } catch {
      // Ignore sessionStorage errors
    }
    setUser(null);
    disconnectSocket();
  }, []);

  const logout = useCallback(
    (options = { callApi: true }) => {
      const shouldCallApi = options?.callApi !== false;
      const existingToken = localStorage.getItem('token');
      if (shouldCallApi && existingToken) {
        client.post('/auth/logout').catch(() => {});
      }
      clearAuthStorage();
    },
    [clearAuthStorage]
  );

  const logoutAllDevices = useCallback(async () => {
    try {
      await client.post('/auth/logout-all');
    } finally {
      clearAuthStorage();
    }
  }, [clearAuthStorage]);

  useEffect(() => {
    function handleUnauthorized() {
      clearAuthStorage();
    }
    window.addEventListener('auth:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('auth:unauthorized', handleUnauthorized);
  }, [clearAuthStorage]);

  const refreshUser = useCallback(async () => {
    const token = localStorage.getItem('token');
    if (!token) {
      setLoading(false);
      return null;
    }
    try {
      const { data } = await client.get('/auth/me');
      localStorage.setItem('user', JSON.stringify(data.user));
      setUser(data.user);
      return data.user;
    } catch {
      logout();
      return null;
    } finally {
      setLoading(false);
    }
  }, [logout]);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  const login = useCallback(
    async (email, password, coords = null) => {
      const payload = { email, password };
      if (coords && Number.isFinite(coords.latitude) && Number.isFinite(coords.longitude)) {
        payload.latitude = coords.latitude;
        payload.longitude = coords.longitude;
      }
      const { data } = await client.post('/auth/login', payload);
      if (data.status === '2FA_REQUIRED') {
        return {
          requires2FA: true,
          tempToken: data.tempToken,
          methods: data.methods || { totp: true, emailOtp: false },
        };
      }
      persistAuth(data.token, data.user);
      return { requires2FA: false, user: data.user };
    },
    [persistAuth]
  );

  const sendLoginEmailOtp = useCallback(async (tempToken) => {
    const { data } = await client.post('/auth/login/send-email-otp', { tempToken });
    return data;
  }, []);

  const verifyTwoFactor = useCallback(
    async (tempToken, otp, method = 'totp', coords = null) => {
      const payload = { tempToken, otp, method };
      if (coords && Number.isFinite(coords.latitude) && Number.isFinite(coords.longitude)) {
        payload.latitude = coords.latitude;
        payload.longitude = coords.longitude;
      }
      const { data } = await client.post('/auth/login/verify-2fa', payload);
      persistAuth(data.token, data.user);
      return data.user;
    },
    [persistAuth]
  );

  const register = useCallback(
    async (name, email, password) => {
      const { data } = await client.post('/auth/register', { name, email, password });
      persistAuth(data.token, data.user);
      return data.user;
    },
    [persistAuth]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        sendLoginEmailOtp,
        verifyTwoFactor,
        register,
        logout,
        logoutAllDevices,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
