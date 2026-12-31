import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AutoRefreshProvider } from './context/AutoRefreshContext';
import ProtectedRoute from './components/ProtectedRoute';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import AdminDashboard from './pages/AdminDashboard';
import RetailerDashboard from './pages/RetailerDashboard';

function RootRedirect() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-500">
        Loading...
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to={user.role === 'ADMIN' ? '/admin' : '/user'} replace />;
}

function RetailerLegacyRedirect() {
  const location = useLocation();
  const suffix = location.pathname.replace(/^\/retailer(?=\/|$)/i, '');
  const target = `/user${suffix}${location.search || ''}${location.hash || ''}`;
  return <Navigate to={target || '/user'} replace />;
}

export default function App() {
  return (
    <AuthProvider>
      <AutoRefreshProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<RootRedirect />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route
              path="/admin/*"
              element={
                <ProtectedRoute allowedRole="ADMIN">
                  <AdminDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/user/*"
              element={
                <ProtectedRoute allowedRole="RETAILER">
                  <RetailerDashboard />
                </ProtectedRoute>
              }
            />
            <Route path="/retailer/*" element={<RetailerLegacyRedirect />} />
            <Route
              path="/partner/*"
              element={
                <ProtectedRoute allowedRole="RETAILER">
                  <RetailerDashboard />
                </ProtectedRoute>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AutoRefreshProvider>
    </AuthProvider>
  );
}
