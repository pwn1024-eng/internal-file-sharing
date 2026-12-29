import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from './AuthContext';
import api, { errMsg } from './api';
import { useToast } from './ToastContext';
import Login from './pages/Login';
import Signup from './pages/Signup';
import Browser from './pages/Browser';
import Admin from './pages/Admin';
import ChatWidget from './components/ChatWidget';
import ChristmasOverlay from './components/ChristmasOverlay';

function Protected({ children, roles }) {
  const { user, loading } = useAuth();
  if (loading) return <p className="center">Loading…</p>;
  if (!user) return <Navigate to="/login" replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to={user.role === 'admin' ? '/admin' : '/'} replace />;
  return children;
}

function PublicOnly({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <p className="center">Loading…</p>;
  if (user) return <Navigate to="/" replace />;
  return children;
}

function Layout({ children }) {
  const { user, logout } = useAuth();
  const { error: showError, info: showInfo, success: showSuccess, chat: showChat } = useToast();
  const location = useLocation();
  const canAccessAdmin = ['admin', 'super_admin', 'reporting_manager'].includes(user.role);
  const canAccessFiles = true;
  const [teamName, setTeamName] = useState('');
  const themeOrder = ['light', 'dark', 'ocean', 'christmas'];
  const themeLabels = { light: 'light', dark: 'dark', ocean: 'ocean', christmas: 'Christmas' };
  const themeIcons = { light: '☾', dark: '☀', ocean: '◉', christmas: '🎄' };
  const [theme, setTheme] = useState(() => themeOrder.includes(localStorage.getItem('theme')) ? localStorage.getItem('theme') : 'light');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [notificationPermission, setNotificationPermission] = useState(() => (
    typeof window !== 'undefined' && window.isSecureContext && 'Notification' in window
      ? window.Notification.permission
      : 'unsupported'
  ));
  const notificationPromptKey = `shareNotificationPromptDismissed-${user.id}`;
  const notificationUnavailableMessage = typeof window !== 'undefined' && !window.isSecureContext
    ? 'This site is using HTTP. Browsers require HTTPS or localhost for system notifications. In-app alerts will still appear while the application is open.'
    : 'This browser does not support system notifications. In-app alerts will still appear while the application is open.';
  const [showNotificationPrompt, setShowNotificationPrompt] = useState(() => {
    if (typeof window === 'undefined') return false;
    const supported = window.isSecureContext && 'Notification' in window;
    const permission = supported ? window.Notification.permission : 'unsupported';
    return permission !== 'granted'
      && permission !== 'denied'
      && sessionStorage.getItem(notificationPromptKey) !== 'true';
  });
  const isAdminPage = location.pathname === '/admin';
  const notificationCursor = useRef(null);
  const chatNotificationCursor = useRef(null);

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

  useEffect(() => {
    let active = true;
    let timer;
    let pollErrorShown = false;

    const pollForShares = async () => {
      if (!active) return;
      try {
        const { data: notifications } = await api.get('/notifications/shares', {
          params: { after: notificationCursor.current },
        });
        if (!active) return;
        pollErrorShown = false;
        for (const notification of notifications) {
          notificationCursor.current = notification.id;
          sessionStorage.setItem(`shareNotificationCursor-${user.id}`, notification.id);
          const itemType = notification.item_type === 'folder' ? 'Folder' : 'File';
          const sharedBy = notification.shared_by || 'Another user';
          const message = `${itemType} “${notification.item_name}” shared by ${sharedBy}`;

          if (notificationPermission === 'granted') {
            try {
              const browserNotification = new window.Notification(`${itemType} shared with you`, {
                body: message,
              });
              browserNotification.onclick = () => {
                window.focus();
                browserNotification.close();
              };
            } catch (error) {
              showError(error.message || 'Unable to display a browser notification');
              showInfo(message);
            }
          } else {
            showInfo(message);
          }
        }
      } catch (error) {
        if (active && !pollErrorShown) {
          pollErrorShown = true;
          showError(errMsg(error));
        }
      }
    };

    const initializeNotifications = async () => {
      try {
        if (notificationCursor.current === null) {
          const savedCursorValue = sessionStorage.getItem(`shareNotificationCursor-${user.id}`);
          const savedCursor = Number(savedCursorValue);
          if (savedCursorValue !== null && Number.isSafeInteger(savedCursor) && savedCursor >= 0) {
            notificationCursor.current = savedCursor;
          } else {
            const { data } = await api.get('/notifications/shares/cursor');
            if (!active) return;
            notificationCursor.current = data.cursor;
            sessionStorage.setItem(`shareNotificationCursor-${user.id}`, data.cursor);
          }
        }
        await pollForShares();
        if (active) timer = window.setInterval(pollForShares, 15000);
      } catch (error) {
        if (active) showError(errMsg(error));
      }
    };

    initializeNotifications();
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [notificationPermission, showError, showInfo, user.id]);

  useEffect(() => {
    let active = true;
    let timer;
    let pollErrorShown = false;

    const pollForMessages = async () => {
      if (!active) return;
      try {
        const { data: messages } = await api.get('/chat/notifications', {
          params: { after: chatNotificationCursor.current },
        });
        if (!active) return;
        pollErrorShown = false;
        for (const message of messages) {
          chatNotificationCursor.current = message.id;
          sessionStorage.setItem(`chatNotificationCursor-${user.id}`, message.id);
          const body = message.body.length > 120 ? `${message.body.slice(0, 117)}…` : message.body;
          const title = `New message from ${message.sender}`;
          if (notificationPermission === 'granted') {
            try {
              const browserNotification = new window.Notification(title, { body });
              browserNotification.onclick = () => {
                window.focus();
                browserNotification.close();
              };
            } catch (error) {
              showError(error.message || 'Unable to display a browser notification');
              showChat(`${title}: ${body}`);
            }
          } else {
            showChat(`${title}: ${body}`);
          }
        }
      } catch (error) {
        if (active && !pollErrorShown) {
          pollErrorShown = true;
          showError(errMsg(error));
        }
      }
    };

    const initializeChatNotifications = async () => {
      try {
        if (chatNotificationCursor.current === null) {
          const savedCursorValue = sessionStorage.getItem(`chatNotificationCursor-${user.id}`);
          const savedCursor = Number(savedCursorValue);
          if (savedCursorValue !== null && Number.isSafeInteger(savedCursor) && savedCursor >= 0) {
            chatNotificationCursor.current = savedCursor;
          } else {
            const { data } = await api.get('/chat/notifications/cursor');
            if (!active) return;
            chatNotificationCursor.current = data.cursor;
            sessionStorage.setItem(`chatNotificationCursor-${user.id}`, data.cursor);
          }
        }
        await pollForMessages();
        if (active) timer = window.setInterval(pollForMessages, 10000);
      } catch (error) {
        if (active) showError(errMsg(error));
      }
    };

    initializeChatNotifications();
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [notificationPermission, showChat, showError, showInfo, user.id]);

  const enableBrowserNotifications = async () => {
    if (!window.isSecureContext || !('Notification' in window)) {
      setNotificationPermission('unsupported');
      showInfo('Browser notifications require HTTPS or localhost; in-app alerts remain available');
      return;
    }
    try {
      const permission = await window.Notification.requestPermission();
      setNotificationPermission(permission);
      if (permission === 'granted') {
        setShowNotificationPrompt(false);
        showSuccess('Browser notifications enabled');
      } else if (permission === 'denied') {
        setShowNotificationPrompt(false);
        showInfo('Allow notifications for this site in your browser settings to receive share alerts');
      } else {
        showInfo('Choose Allow in your browser prompt to enable share notifications');
      }
    } catch (error) {
      showError(error.message || 'Unable to request notification permission');
    }
  };

  const dismissNotificationPrompt = () => {
    sessionStorage.setItem(notificationPromptKey, 'true');
    setShowNotificationPrompt(false);
  };

  const handleLogout = () => {
    sessionStorage.removeItem(notificationPromptKey);
    logout();
  };

  return (
    <div className={`app-shell${sidebarOpen ? '' : ' sidebar-collapsed'}`}>
      <aside className="app-sidebar">
        <Link to="/" className="app-brand">
          <span className="app-brand-icon" aria-hidden="true">▰</span>
          <span>
            <strong>Filenexus</strong>
            <small>Secure workspace</small>
          </span>
        </Link>
        <span className="workspace-label">WORKSPACE</span>
        <nav className="sidebar-nav" aria-label="Main navigation">
          {canAccessFiles && <Link to="/" className={!isAdminPage ? 'active' : ''} aria-current={!isAdminPage ? 'page' : undefined}>
            <span aria-hidden="true">▤</span> Files
          </Link>}
          {canAccessAdmin && (
            <Link to="/admin" className={isAdminPage ? 'active' : ''} aria-current={isAdminPage ? 'page' : undefined}>
              <span aria-hidden="true">⚙</span>
              {['admin', 'super_admin'].includes(user.role) ? 'Administration' : 'Group management'}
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
          <button className="sidebar-logout" onClick={handleLogout} aria-label="Log out" title="Log out">
            ↪
          </button>
        </div>
      </aside>
      <div className="app-main">
        <header className="app-topbar">
          <button
            type="button"
            className="sidebar-toggle"
            onClick={() => setSidebarOpen((open) => !open)}
            aria-label={sidebarOpen ? 'Close sidebar' : 'Open sidebar'}
            aria-expanded={sidebarOpen}
            title={sidebarOpen ? 'Close sidebar' : 'Open sidebar'}
          >
            {sidebarOpen ? '‹' : '☰'}
          </button>
          <div className="topbar-context">
            <span>Internal network</span>
            <span className="breadcrumb-divider">/</span>
            <strong>{isAdminPage ? (['admin', 'super_admin'].includes(user.role) ? 'Administration' : 'Group management') : 'File browser'}</strong>
          </div>
          <div className="topbar-user">
            <span className="connection-indicator" aria-hidden="true" />
            {notificationPermission === 'default' && (
              <button
                type="button"
                className="notification-enable"
                onClick={enableBrowserNotifications}
              >
                Enable notifications
              </button>
            )}
            {notificationPermission === 'denied' && (
              <span className="notification-blocked" title="Allow notifications for this site in your browser settings">
                Notifications blocked
              </span>
            )}
            {notificationPermission === 'unsupported' && (
              <span className="notification-blocked" title="Browser notifications require HTTPS or localhost">
                Notifications require HTTPS
              </span>
            )}
            <button
              type="button"
              className="theme-toggle"
              onClick={() => setTheme((current) => themeOrder[(themeOrder.indexOf(current) + 1) % themeOrder.length])}
              aria-label={`Switch to ${themeLabels[themeOrder[(themeOrder.indexOf(theme) + 1) % themeOrder.length]]} theme`}
              title={`Switch to ${themeLabels[themeOrder[(themeOrder.indexOf(theme) + 1) % themeOrder.length]]} theme`}
            >
              {themeIcons[theme]}
            </button>
            <div className="topbar-account">
              <span className="user-avatar" aria-hidden="true">{user.username.slice(0, 1).toUpperCase()}</span>
              <span className="topbar-account-copy">
                <strong>{user.username}</strong>
                <small>{teamName || user.role.replace(/_/g, ' ')}</small>
              </span>
            </div>
            <span className="role-tag">{user.role.replace(/_/g, ' ')}</span>
            <button className="topbar-logout" onClick={handleLogout} aria-label="Log out" title="Log out">
              Log out
            </button>
          </div>
        </header>
        <main className="container">{children}</main>
        <footer className="app-footer">© 2026 Lentera Technologies. All rights reserved.</footer>
      </div>
      <ChatWidget />
      {showNotificationPrompt && (
        <div className="modal-backdrop">
          <section
            className="modal-box notification-prompt"
            role="dialog"
            aria-modal="true"
            aria-labelledby="notification-prompt-title"
          >
            <div className="modal-header">
              <h3 id="notification-prompt-title">Enable share notifications?</h3>
            </div>
            {notificationPermission === 'unsupported' ? (
              <p className="subtitle">{notificationUnavailableMessage}</p>
            ) : (
              <p className="subtitle">
                Allow browser notifications so you can be alerted when someone shares a file,
                folder, or sends you a chat message.
              </p>
            )}
            <div className="modal-actions">
              {notificationPermission === 'unsupported' ? (
                <button className="btn-secondary" onClick={dismissNotificationPrompt}>
                  Continue with in-app alerts
                </button>
              ) : (
                <>
                  <button className="btn-secondary" onClick={dismissNotificationPrompt}>
                    Not now
                  </button>
                  <button className="btn-success" onClick={enableBrowserNotifications}>
                    Enable notifications
                  </button>
                </>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <>
      <ChristmasOverlay />
      <Routes>
        <Route path="/login" element={<PublicOnly><Login /></PublicOnly>} />
        <Route path="/signup" element={<PublicOnly><Signup /></PublicOnly>} />
        <Route
          path="/"
          element={
            <Protected roles={['admin', 'super_admin', 'infra', 'reporting_manager', 'team_lead', 'senior', 'junior', 'intern']}>
              <Layout>
                <Browser />
              </Layout>
            </Protected>
          }
        />
        <Route
          path="/admin"
          element={
            <Protected roles={['admin', 'super_admin', 'reporting_manager']}>
              <Layout>
                <Admin />
              </Layout>
            </Protected>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}
