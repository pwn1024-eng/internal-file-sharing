import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { useAuth } from './AuthContext';
import api, { errMsg } from './api';
import { useToast } from './ToastContext';
import Login from './pages/Login';
import Signup from './pages/Signup';
import Browser from './pages/Browser';
import Admin from './pages/Admin';

function Protected({ children, roles }) {
  const { user, loading } = useAuth();
  if (loading) return <p className="center">Loading…</p>;
  if (!user) return <Navigate to="/login" replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />;
  return children;
}

function Layout({ children }) {
  const { user, logout } = useAuth();
  const { error: showError } = useToast();
  const location = useLocation();
  const canAccessAdmin = user.role === 'admin' || user.role === 'reporting_manager';
  const [teamName, setTeamName] = useState('');
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') === 'dark' ? 'dark' : 'light');
  const isAdminPage = location.pathname === '/admin';

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('theme', theme);
  }, [theme]);

  useEffect(() => {
    if (!user.team_id) return;
    api.get('/teams')
      .then(({ data }) => {
        const team = data.find((item) => item.id === user.team_id);
        if (team) setTeamName(team.name);
      })
      .catch((error) => showError(errMsg(error)));
  }, [showError, user.team_id]);

  return (
    <div className="app-shell">
      <aside className="app-sidebar">
        <Link to="/" className="app-brand">
          <span className="app-brand-icon" aria-hidden="true">▰</span>
          <span>
            <strong>Internal File Share</strong>
            <small>Enterprise storage</small>
          </span>
        </Link>
        <span className="workspace-label">WORKSPACE</span>
        <nav className="sidebar-nav" aria-label="Main navigation">
          <Link to="/" className={!isAdminPage ? 'active' : ''} aria-current={!isAdminPage ? 'page' : undefined}>
            <span aria-hidden="true">▤</span> Files
          </Link>
          {canAccessAdmin && (
            <Link to="/admin" className={isAdminPage ? 'active' : ''} aria-current={isAdminPage ? 'page' : undefined}>
              <span aria-hidden="true">⚙</span>
              {user.role === 'admin' ? 'Administration' : 'Group management'}
            </Link>
          )}
        </nav>
        <div className="sidebar-spacer" />
        <div className="workspace-card">
          <span className="workspace-card-label">YOUR TEAM</span>
          <strong>{teamName || 'Team workspace'}</strong>
          <span className="workspace-role">{user.role.replace(/_/g, ' ')}</span>
        </div>
        <div className="sidebar-user">
          <span className="user-avatar" aria-hidden="true">{user.username.slice(0, 1).toUpperCase()}</span>
          <span className="sidebar-user-details">
            <strong>{user.username}</strong>
            <small>{teamName || user.role.replace(/_/g, ' ')}</small>
          </span>
          <button className="sidebar-logout" onClick={logout} aria-label="Log out" title="Log out">
            ↪
          </button>
        </div>
      </aside>
      <div className="app-main">
        <header className="app-topbar">
          <div className="topbar-context">
            <span>Internal network</span>
            <span className="breadcrumb-divider">/</span>
            <strong>{isAdminPage ? (user.role === 'admin' ? 'Administration' : 'Group management') : 'File browser'}</strong>
          </div>
          <div className="topbar-user">
            <span className="connection-indicator" aria-hidden="true" />
            <button
              type="button"
              className="theme-toggle"
              onClick={() => setTheme((current) => current === 'light' ? 'dark' : 'light')}
              aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
              title={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
            >
              {theme === 'light' ? '☾' : '☀'}
            </button>
            <span>{user.username}</span>
            <span className="role-tag">{user.role.replace(/_/g, ' ')}</span>
          </div>
        </header>
        <main className="container">{children}</main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/signup" element={<Signup />} />
      <Route
        path="/"
        element={
          <Protected>
            <Layout>
              <Browser />
            </Layout>
          </Protected>
        }
      />
      <Route
        path="/admin"
        element={
          <Protected roles={['admin', 'reporting_manager']}>
            <Layout>
              <Admin />
            </Layout>
          </Protected>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
