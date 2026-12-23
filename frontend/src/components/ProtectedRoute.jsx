import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export default function ProtectedRoute({ children, allowedRole }) {
  const { user, loading, logout } = useAuth();
  const [hasToken, setHasToken] = useState(() => Boolean(localStorage.getItem('token')));

  useEffect(() => {
    function syncTokenState() {
      const tokenPresent = Boolean(localStorage.getItem('token'));
      setHasToken(tokenPresent);
      if (!tokenPresent) {
        logout({ callApi: false });
      }
    }

    window.addEventListener('pageshow', syncTokenState);
    window.addEventListener('popstate', syncTokenState);
    window.addEventListener('storage', syncTokenState);
    return () => {
      window.removeEventListener('pageshow', syncTokenState);
      window.removeEventListener('popstate', syncTokenState);
      window.removeEventListener('storage', syncTokenState);
    };
  }, [logout]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-500">
        Verifying session...
      </div>
    );
  }

  if (!user || !hasToken || !localStorage.getItem('token')) {
    return <Navigate to="/login" replace />;
  }

  if (allowedRole && user.role !== allowedRole) {
    const target = user.role === 'ADMIN' ? '/admin' : '/retailer';
    return <Navigate to={target} replace />;
  }

  return children;
}
