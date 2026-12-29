import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { errMsg } from '../api';
import ChristmasOverlay from '../components/ChristmasOverlay';

export default function Login() {
  const { login } = useAuth();
  const nav = useNavigate();
  const [form, setForm] = useState({ username: '', password: '' });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [invalidFields, setInvalidFields] = useState({ username: false, password: false });
  const [showPassword, setShowPassword] = useState(false);
  const passwordRef = useRef(null);
  const [notice] = useState(() => {
    const reason = new URLSearchParams(window.location.search).get('reason');
    return reason && reason !== 'super-admin-session-replaced'
      ? reason
      : reason ? 'Your super admin session was ended because another super admin login was made from a different device.' : '';
  });

  const submit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setInvalidFields({ username: false, password: false });
    setError('');
    try {
      const data = await login(form.username.trim(), form.password);
      if (data.replacedSession) {
        window.alert(`Previous super admin session logged out from ${data.replacedSession.device} (${data.replacedSession.ip}).`);
      }
      nav('/', { replace: true });
    } catch (err) {
      setError(errMsg(err));
      setInvalidFields({ username: true, password: true });
      passwordRef.current?.focus();
    } finally {
      setSubmitting(false);
    }
  };

  const updateField = (field, value) => {
    setInvalidFields((current) => ({ ...current, [field]: false }));
    setError('');
    setForm((current) => ({ ...current, [field]: value }));
  };

  return (
    <main className="christmas-login-shell">
      <ChristmasOverlay />
      <div className="christmas-snow" aria-hidden="true">✦　❄　✧　❄　✦　❄　✧</div>
      <div className="christmas-lights" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /></div>
      <form className={`card auth christmas-auth ${error ? 'auth-invalid' : ''}`} onSubmit={submit}>
        <div className="christmas-badge" aria-hidden="true">🎄</div>
        <p className="christmas-eyebrow">Welcome to the winter workspace</p>
        <h2>Sign in</h2>
        <p className="christmas-subtitle">Your secure files are waiting under the lights.</p>
        {notice && <p className="info">{notice}</p>}
        {error && <p className="error christmas-error" role="alert">{error}</p>}
        <label className="auth-field">
          <span>Username or email</span>
          <input
            className={invalidFields.username ? 'input-invalid' : ''}
            placeholder="you@example.com"
            value={form.username}
            onChange={(e) => updateField('username', e.target.value)}
            aria-invalid={invalidFields.username}
            autoComplete="username"
            required
          />
        </label>
        <label className="auth-field">
          <span>Password</span>
          <span className="password-input-wrap">
            <input
              ref={passwordRef}
              className={invalidFields.password ? 'input-invalid' : ''}
              type={showPassword ? 'text' : 'password'}
              placeholder="Enter your password"
              value={form.password}
              onChange={(e) => updateField('password', e.target.value)}
              aria-invalid={invalidFields.password}
              autoComplete="current-password"
              required
            />
            <button
              type="button"
              className="password-toggle"
              onClick={() => setShowPassword((visible) => !visible)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              title={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? '🙈' : '👁️'}
            </button>
          </span>
        </label>
        <button className="christmas-login-button" type="submit" disabled={submitting}>
          {submitting ? <><span className="button-spinner" /> Signing in…</> : <>Unlock workspace <span aria-hidden="true">→</span></>}
        </button>
        <p className="christmas-signup">No account? <Link to="/signup">Sign up</Link></p>
      </form>
      <div className="christmas-tree" aria-hidden="true">🎁　🎄　🎁</div>
      <footer className="auth-footer">© 2026 Lentera Technologies. All rights reserved.</footer>
    </main>
  );
}
